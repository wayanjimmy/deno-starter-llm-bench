import Fastify from 'fastify'
import formbody from '@fastify/formbody'
import { Buffer } from 'node:buffer'
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const app = Fastify({ logger: true })
await app.register(formbody)

const hmacSecret = Deno.env.get('HMAC_SECRET') ?? 'fallback-dev-secret-highly-secure-default-key-123456789'

// HTML Escaping and Templating
function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((result, string, i) => {
    const value = values[i]
    let stringifiedValue = ''
    if (value !== undefined && value !== null) {
      if (Array.isArray(value)) {
        stringifiedValue = value.join('')
      } else {
        stringifiedValue = String(value)
      }
    }
    return result + string + stringifiedValue
  }, '')
}

// Cookie utilities
function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!cookieHeader) return cookies
  for (const pair of cookieHeader.split(';')) {
    const [key, ...val] = pair.trim().split('=')
    if (key) {
      cookies[key] = decodeURIComponent(val.join('='))
    }
  }
  return cookies
}

function serializeCookie(
  name: string,
  val: string,
  options: { maxAge?: number; httpOnly?: boolean; path?: string } = {},
): string {
  let str = `${name}=${encodeURIComponent(val)}`
  if (options.maxAge !== undefined) str += `; Max-Age=${options.maxAge}`
  if (options.httpOnly) str += '; HttpOnly'
  if (options.path) str += `; Path=${options.path}`
  return str
}

// Cryptography
function signCookie(value: string): string {
  const signature = createHmac('sha256', hmacSecret).update(value).digest('base64url')
  return `${value}.${signature}`
}

function verifyCookie(signed: string): string | null {
  const parts = signed.split('.')
  if (parts.length !== 2) return null
  const [value, signature] = parts
  const expected = createHmac('sha256', hmacSecret).update(value).digest('base64url')
  const signatureBuffer = Buffer.from(signature)
  const expectedBuffer = Buffer.from(expected)
  if (signatureBuffer.length !== expectedBuffer.length) return null
  if (!timingSafeEqual(signatureBuffer, expectedBuffer)) return null
  return value
}

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex')
  const derivedKey = scryptSync(plain, salt, 64).toString('hex')
  return `${salt}:${derivedKey}`
}

function verifyPassword(plain: string, hash: string): boolean {
  const parts = hash.split(':')
  if (parts.length !== 2) return false
  const [salt, derivedKey] = parts
  const checkKey = scryptSync(plain, salt, 64).toString('hex')
  return checkKey === derivedKey
}

// Types
interface User {
  id: string
  username: string
  passwordHash: string
  teamId: string
  role: 'agent' | 'manager'
}

interface Incident {
  id: string
  title: string
  description: string
  severity: 'low' | 'medium' | 'high'
  status: 'open' | 'in_progress' | 'resolved'
  teamId: string
}

interface Comment {
  id: string
  incidentId: string
  userId: string
  username: string
  content: string
  createdAt: number
}

interface ActivityEvent {
  id: string
  incidentId: string
  userId: string
  username: string
  type: 'created' | 'status_changed' | 'reassigned' | 'commented'
  details: {
    previousStatus?: string
    newStatus?: string
    fromTeam?: string
    toTeam?: string
    commentId?: string
  }
  createdAt: number
}

// Stores
const users = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()

// Seed helpers
function createIncidentAtomic({
  title,
  description,
  severity,
  teamId,
  creator,
}: {
  title: string
  description: string
  severity: 'low' | 'medium' | 'high'
  teamId: string
  creator: User
}): Incident {
  const incidentId = `inc_${randomBytes(6).toString('hex')}`
  const incident: Incident = {
    id: incidentId,
    title,
    description,
    severity,
    status: 'open',
    teamId,
  }

  const event: ActivityEvent = {
    id: `evt_${randomBytes(6).toString('hex')}`,
    incidentId,
    userId: creator.id,
    username: creator.username,
    type: 'created',
    details: {},
    createdAt: Date.now(),
  }

  incidents.set(incidentId, incident)
  commentsByIncident.set(incidentId, [])
  eventsByIncident.set(incidentId, [event])

  return incident
}

function seedData() {
  const manager: User = {
    id: 'usr_manager',
    username: 'manager',
    passwordHash: hashPassword('manager123'),
    teamId: 'Platform',
    role: 'manager',
  }
  const platformAgent: User = {
    id: 'usr_platform_agent',
    username: 'platform_agent',
    passwordHash: hashPassword('agent123'),
    teamId: 'Platform',
    role: 'agent',
  }
  const infraAgent: User = {
    id: 'usr_infra_agent',
    username: 'infra_agent',
    passwordHash: hashPassword('agent123'),
    teamId: 'Infra',
    role: 'agent',
  }

  users.set(manager.username, manager)
  users.set(platformAgent.username, platformAgent)
  users.set(infraAgent.username, infraAgent)

  createIncidentAtomic({
    title: 'Platform API Latency Spike',
    description: 'We are seeing latency spikes up to 5s on the Platform checkout API.',
    severity: 'high',
    teamId: 'Platform',
    creator: platformAgent,
  })

  createIncidentAtomic({
    title: 'Infra DB Replica Lagging',
    description: 'Read replica in us-east-1 is lagging by 15 minutes.',
    severity: 'medium',
    teamId: 'Infra',
    creator: infraAgent,
  })
}

seedData()

// Layout
function layout({
  title,
  body,
  currentUser,
  flash,
  csrfToken,
}: {
  title: string
  body: string
  currentUser?: User | null
  flash?: { success?: string; error?: string } | null
  csrfToken?: string
}): string {
  const flashHtml = flash
    ? html`
      ${flash.success
        ? html`
          <article
            aria-live="polite"
            style="background-color: #d4edda; color: #155724; border-color: #c3e6cb; padding: 0.75rem 1.25rem; margin-bottom: 1.5rem;"
          >
            <strong>Success:</strong> ${escapeHtml(flash.success)}
          </article>
        `
        : ''} ${flash.error
        ? html`
          <article
            aria-live="polite"
            style="background-color: #f8d7da; color: #721c24; border-color: #f5c6cb; padding: 0.75rem 1.25rem; margin-bottom: 1.5rem;"
          >
            <strong>Error:</strong> ${escapeHtml(flash.error)}
          </article>
        `
        : ''}
    `
    : ''

  const navHtml = currentUser
    ? html`
      <ul>
        <li><strong>Incident Desk</strong></li>
      </ul>
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        ${currentUser.role === 'manager'
          ? html`
            <li><a href="/dashboard">Dashboard</a></li>
          `
          : ''}
        <li>
          <span style="margin-right: 0.5rem; font-size: 0.85rem; opacity: 0.8;">
            ${escapeHtml(currentUser.username)} (${escapeHtml(currentUser.teamId)} · ${escapeHtml(currentUser.role)})
          </span>
        </li>
        <li>
          <form method="post" action="/signout" style="display: inline; margin: 0; padding: 0;">
            <input type="hidden" name="csrf_token" value="${csrfToken ?? ''}" />
            <button type="submit" class="outline secondary" style="padding: 0.25rem 0.5rem; font-size: 0.8rem; margin: 0;">
              Sign out
            </button>
          </form>
        </li>
      </ul>
    `
    : html`
      <ul>
        <li><strong>Incident Desk</strong></li>
      </ul>
      <ul>
        <li><a href="/login">Sign in</a></li>
        <li><a href="/register">Register</a></li>
      </ul>
    `

  return html`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>${escapeHtml(title)} - Incident Desk</title>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
      </head>
      <body>
        <header class="container">
          <nav>
            ${navHtml}
          </nav>
        </header>
        <main class="container">
          ${flashHtml} ${body}
        </main>
        <footer
          class="container"
          style="margin-top: 3rem; border-top: 1px solid var(--pico-muted-border-color); padding-top: 1rem;"
        >
          <small>© Incident Desk</small>
        </footer>
        <script src="/public/app.js" defer></script>
      </body>
    </html>
  `
}

function renderError(req: any, reply: any, status: number, message: string) {
  reply.status(status).type('text/html').send(
    layout({
      title: `${status} Error`,
      body: html`
        <article style="border-color: #f5c6cb; padding: 2rem;">
          <hgroup>
            <h1>${status} Error</h1>
            <p>${escapeHtml(message)}</p>
          </hgroup>
          <a href="/incidents" role="button">Back to Incidents</a>
        </article>
      `,
      currentUser: req.currentUser,
      flash: req.flash,
      csrfToken: req.csrfToken,
    }),
  )
}

// Request Decoration & Hooks
app.decorateRequest('currentUser', null)
app.decorateRequest('flash', null)
app.decorateRequest('csrfToken', null)

app.addHook('preHandler', async (req, reply) => {
  const cookies = parseCookies(req.headers.cookie)

  // Flash cookies
  let flashSuccess: string | undefined
  let flashError: string | undefined
  if (cookies.flash_success) {
    const verified = verifyCookie(cookies.flash_success)
    if (verified) {
      flashSuccess = verified
      reply.header('Set-Cookie', serializeCookie('flash_success', '', { maxAge: -1, path: '/' }))
    }
  }
  if (cookies.flash_error) {
    const verified = verifyCookie(cookies.flash_error)
    if (verified) {
      flashError = verified
      reply.header('Set-Cookie', serializeCookie('flash_error', '', { maxAge: -1, path: '/' }))
    }
  }
  req.flash = flashSuccess || flashError ? { success: flashSuccess, error: flashError } : null

  // Session user
  let user: User | null = null
  if (cookies.session) {
    const verified = verifyCookie(cookies.session)
    if (verified) {
      for (const u of users.values()) {
        if (u.id === verified) {
          user = u
          break
        }
      }
    }
  }
  req.currentUser = user

  // CSRF token
  let csrfTokenVal = cookies.csrf ? verifyCookie(cookies.csrf) : null
  if (!csrfTokenVal) {
    csrfTokenVal = randomBytes(16).toString('hex')
    reply.header('Set-Cookie', serializeCookie('csrf', signCookie(csrfTokenVal), { httpOnly: true, path: '/' }))
  }
  req.csrfToken = csrfTokenVal

  // CSRF verification on mutating operations
  if (req.method === 'POST' && req.url !== '/login' && req.url !== '/register') {
    const body = req.body as any
    const csrfTokenInBody = body ? body.csrf_token : null
    if (!csrfTokenInBody || csrfTokenInBody !== req.csrfToken) {
      reply.status(403).send('CSRF validation failed.')
    }
  }
})

// Authentication middleware
function requireUser(req: any, reply: any, next: () => void) {
  if (!req.currentUser) {
    reply.header('Set-Cookie', serializeCookie('flash_error', signCookie('Please sign in first.'), { path: '/' }))
    reply.redirect('/login')
    return
  }
  next()
}

// Routes
app.get('/health', async () => `OK ${Date.now()}`)

app.get('/public/*', async (req, reply) => {
  const filepath = req.url.slice(1)
  if (!filepath.startsWith('public/') || filepath.includes('..')) {
    reply.status(400).send('Bad Request')
    return
  }
  try {
    const content = await Deno.readFile(filepath)
    let contentType = 'text/plain'
    if (filepath.endsWith('.js')) contentType = 'application/javascript'
    else if (filepath.endsWith('.css')) contentType = 'text/css'
    reply.type(contentType).send(content)
  } catch {
    reply.status(404).send('Not Found')
  }
})

app.get('/', async (req, reply) => {
  if (req.currentUser) {
    reply.redirect('/incidents')
  } else {
    reply.redirect('/login')
  }
})

app.get('/register', async (req, reply) => {
  const body = html`
    <article style="max-width: 500px; margin: 2rem auto;">
      <header>
        <h2>Register</h2>
      </header>
      <form method="post" action="/register">
        <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />

        <label for="username">Username</label>
        <input type="text" id="username" name="username" required placeholder="Choose username" />

        <label for="password">Password</label>
        <input type="password" id="password" name="password" required placeholder="Choose password" />

        <label for="teamId">Team</label>
        <select id="teamId" name="teamId" required>
          <option value="Platform">Platform</option>
          <option value="Infra">Infra</option>
        </select>

        <button type="submit">Register</button>
      </form>
    </article>
  `
  reply.type('text/html').send(layout({
    title: 'Register',
    body,
    currentUser: req.currentUser,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.post('/register', async (req, reply) => {
  const { username, password, teamId } = req.body as any
  if (!username || !password || !teamId) {
    reply.header('Set-Cookie', serializeCookie('flash_error', signCookie('All fields are required.'), { path: '/' }))
    reply.redirect('/register')
    return
  }
  if (users.has(username)) {
    reply.header('Set-Cookie', serializeCookie('flash_error', signCookie('Username is already taken.'), { path: '/' }))
    reply.redirect('/register')
    return
  }

  const newUser: User = {
    id: `usr_${randomBytes(6).toString('hex')}`,
    username,
    passwordHash: hashPassword(password),
    teamId,
    role: 'agent',
  }
  users.set(username, newUser)

  reply.header('Set-Cookie', [
    serializeCookie('session', signCookie(newUser.id), { httpOnly: true, path: '/' }),
    serializeCookie('flash_success', signCookie('Registration successful!'), { path: '/' }),
  ])
  reply.redirect('/incidents')
})

app.get('/login', async (req, reply) => {
  const body = html`
    <article style="max-width: 500px; margin: 2rem auto;">
      <header>
        <h2>Sign In</h2>
      </header>
      <form method="post" action="/login">
        <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />

        <label for="username">Username</label>
        <input type="text" id="username" name="username" required placeholder="Enter username" />

        <label for="password">Password</label>
        <input type="password" id="password" name="password" required placeholder="Enter password" />

        <button type="submit">Sign In</button>
      </form>
    </article>
  `
  reply.type('text/html').send(layout({
    title: 'Sign In',
    body,
    currentUser: req.currentUser,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.post('/login', async (req, reply) => {
  const { username, password } = req.body as any
  const user = users.get(username)
  if (!user || !verifyPassword(password, user.passwordHash)) {
    reply.header(
      'Set-Cookie',
      serializeCookie('flash_error', signCookie('Invalid username or password.'), { path: '/' }),
    )
    reply.redirect('/login')
    return
  }

  reply.header('Set-Cookie', [
    serializeCookie('session', signCookie(user.id), { httpOnly: true, path: '/' }),
    serializeCookie('flash_success', signCookie('Welcome back!'), { path: '/' }),
  ])
  reply.redirect('/incidents')
})

app.post('/signout', async (req, reply) => {
  reply.header('Set-Cookie', [
    serializeCookie('session', '', { maxAge: -1, path: '/' }),
    serializeCookie('flash_success', signCookie('Signed out successfully.'), { path: '/' }),
  ])
  reply.redirect('/login')
})

app.get('/incidents', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const query = req.query as any
  const q = (query.q || '').toLowerCase()
  const severityFilter = query.severity || ''
  const statusFilter = query.status || ''

  const list: Incident[] = []
  for (const incident of incidents.values()) {
    if (user.role === 'agent' && incident.teamId !== user.teamId) {
      continue
    }
    if (q) {
      const matchTitle = incident.title.toLowerCase().includes(q)
      const matchDesc = incident.description.toLowerCase().includes(q)
      if (!matchTitle && !matchDesc) continue
    }
    if (severityFilter && incident.severity !== severityFilter) continue
    if (statusFilter && incident.status !== statusFilter) continue

    list.push(incident)
  }

  const rows = list.map((inc) => {
    return html`
      <tr>
        <td><a href="/incidents/${inc.id}">${escapeHtml(inc.id)}</a></td>
        <td>${escapeHtml(inc.title)}</td>
        <td><mark>${escapeHtml(inc.severity.toUpperCase())}</mark></td>
        <td><strong>${escapeHtml(inc.status.replace('_', ' '))}</strong></td>
        <td>${escapeHtml(inc.teamId)}</td>
        <td>
          <a
            href="/incidents/${inc.id}"
            role="button"
            class="outline"
            style="padding: 0.25rem 0.5rem; font-size: 0.8rem; margin: 0;"
          >View</a>
        </td>
      </tr>
    `
  })

  const body = html`
    <hgroup>
      <h1>Incidents</h1>
      <p>Manage and triage your team's operational issues.</p>
    </hgroup>

    <div style="margin-bottom: 2rem; display: flex; justify-content: space-between; align-items: center;">
      <a href="/incidents/new" role="button">New Incident</a>
    </div>

    <form method="get" action="/incidents" role="search" id="filter-form">
      <div class="grid">
        <div>
          <label for="search-input">Search</label>
          <input
            type="search"
            id="search-input"
            name="q"
            value="${escapeHtml(query.q || '')}"
            placeholder="Search title or description..."
          />
        </div>
        <div>
          <label for="severity-select">Severity</label>
          <select id="severity-select" name="severity" onchange="this.form.submit()">
            <option value="">All Severities</option>
            <option value="low" ${severityFilter === 'low' ? 'selected' : ''}>Low</option>
            <option value="medium" ${severityFilter === 'medium' ? 'selected' : ''}>Medium</option>
            <option value="high" ${severityFilter === 'high' ? 'selected' : ''}>High</option>
          </select>
        </div>
        <div>
          <label for="status-select">Status</label>
          <select id="status-select" name="status" onchange="this.form.submit()">
            <option value="">All Statuses</option>
            <option value="open" ${statusFilter === 'open' ? 'selected' : ''}>Open</option>
            <option value="in_progress" ${statusFilter === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="resolved" ${statusFilter === 'resolved' ? 'selected' : ''}>Resolved</option>
          </select>
        </div>
        <div style="display: flex; align-items: flex-end;">
          <button type="submit">Filter</button>
        </div>
      </div>
    </form>

    <figure class="overflow-auto">
      <table class="striped">
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">Title</th>
            <th scope="col">Severity</th>
            <th scope="col">Status</th>
            <th scope="col">Owning Team</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody id="incidents-list-body">
          ${rows.length > 0 ? rows : html`
            <tr><td colspan="6" style="text-align: center;">No incidents found.</td></tr>
          `}
        </tbody>
      </table>
    </figure>
  `

  reply.type('text/html').send(layout({
    title: 'Incidents',
    body,
    currentUser: user,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.get('/incidents/new', { preHandler: requireUser }, async (req, reply) => {
  const body = html`
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li>New Incident</li>
      </ul>
    </nav>

    <article style="max-width: 700px; margin: 0 auto;">
      <header>
        <h2>Create New Incident</h2>
      </header>
      <form method="post" action="/incidents">
        <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />

        <label for="title">Title</label>
        <input type="text" id="title" name="title" required placeholder="Brief description of the issue" />

        <label for="severity">Severity</label>
        <select id="severity" name="severity" required>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>

        ${req.currentUser!.role === 'manager'
          ? html`
            <label for="teamId">Owning Team</label>
            <select id="teamId" name="teamId" required>
              <option value="Platform">Platform</option>
              <option value="Infra">Infra</option>
            </select>
          `
          : ''}

        <label for="description">Description</label>
        <textarea
          id="description"
          name="description"
          required
          placeholder="Detailed context and symptoms"
          rows="5"
        ></textarea>

        <div style="display: flex; gap: 1rem; margin-top: 1.5rem;">
          <button type="submit">Create Incident</button>
          <a href="/incidents" role="button" class="secondary outline">Cancel</a>
        </div>
      </form>
    </article>
  `
  reply.type('text/html').send(layout({
    title: 'Create Incident',
    body,
    currentUser: req.currentUser,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.post('/incidents', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { title, severity, teamId, description } = req.body as any

  if (!title || !severity || !description) {
    reply.header(
      'Set-Cookie',
      serializeCookie('flash_error', signCookie('Please fill all required fields.'), { path: '/' }),
    )
    reply.redirect('/incidents/new')
    return
  }

  const assignedTeam = user.role === 'manager' ? (teamId || 'Platform') : user.teamId

  const incident = createIncidentAtomic({
    title,
    description,
    severity,
    teamId: assignedTeam,
    creator: user,
  })

  reply.header(
    'Set-Cookie',
    serializeCookie('flash_success', signCookie('Incident successfully created.'), { path: '/' }),
  )
  reply.redirect(`/incidents/${incident.id}`)
})

app.get('/incidents/:id', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { id } = req.params as any
  const incident = incidents.get(id)

  if (!incident) {
    return renderError(req, reply, 404, 'Incident not found.')
  }

  if (user.role === 'agent' && incident.teamId !== user.teamId) {
    return renderError(req, reply, 403, 'You do not have permission to view this incident.')
  }

  const comments = commentsByIncident.get(id) || []
  const events = eventsByIncident.get(id) || []

  const commentRows = comments.map((c) =>
    html`
      <div
        style="border: 1px solid var(--pico-muted-border-color); border-radius: 0.5rem; padding: 1rem; margin-bottom: 1rem;"
      >
        <div
          style="display: flex; justify-content: space-between; font-size: 0.85rem; color: var(--pico-muted-color); margin-bottom: 0.5rem;"
        >
          <strong>${escapeHtml(c.username)}</strong>
          <span>${new Date(c.createdAt).toLocaleString()}</span>
        </div>
        <p style="margin: 0; white-space: pre-wrap;">${escapeHtml(c.content)}</p>
      </div>
    `
  )

  const eventRows = events.map((e) => {
    let detailText = ''
    if (e.type === 'status_changed') {
      detailText = `from "${e.details.previousStatus}" to "${e.details.newStatus}"`
    } else if (e.type === 'reassigned') {
      detailText = `from "${e.details.fromTeam}" to "${e.details.toTeam}"`
    }
    return html`
      <li style="margin-bottom: 0.5rem;">
        <span style="color: var(--pico-muted-color); font-size: 0.85rem;">[${new Date(e.createdAt)
          .toLocaleTimeString()}]</span>
        <strong>${escapeHtml(e.username)}</strong>
        <span>${e.type.replace('_', ' ')}</span>
        <span>${escapeHtml(detailText)}</span>
      </li>
    `
  })

  const body = html`
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li>${escapeHtml(incident.id)}</li>
      </ul>
    </nav>

    <div class="grid" style="grid-template-columns: 2fr 1fr; gap: 2rem;">
      <div>
        <article>
          <header>
            <hgroup>
              <h2>${escapeHtml(incident.title)}</h2>
              <p>
                Severity: <mark>${escapeHtml(incident.severity.toUpperCase())}</mark> · Status: <strong>${escapeHtml(
                  incident.status.replace('_', ' '),
                )}</strong> · Team: <strong
                >${escapeHtml(incident.teamId)}</strong>
              </p>
            </hgroup>
          </header>
          <p style="white-space: pre-wrap;">${escapeHtml(incident.description)}</p>
          <footer>
            <a href="/incidents/${incident.id}/audit" role="button" class="outline">View Audit Trail</a>
          </footer>
        </article>

        <h3>Comments</h3>
        <div style="margin-bottom: 2rem;">
          ${commentRows.length > 0 ? commentRows : html`
            <p style="color: var(--pico-muted-color);">No comments yet.</p>
          `}
        </div>

        <article>
          <header>
            <h4>Add Comment</h4>
          </header>
          <form method="post" action="/incidents/${incident.id}/comments">
            <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />
            <textarea name="content" required placeholder="Type comment here..." rows="3"></textarea>
            <button type="submit" style="margin-top: 1rem;">Post Comment</button>
          </form>
        </article>
      </div>

      <div>
        <article>
          <header>
            <h4>Lifecycle Controls</h4>
          </header>

          <form method="post" action="/incidents/${incident.id}/status" style="margin-bottom: 1.5rem;">
            <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />
            <label for="status">Change Status</label>
            <select id="status" name="status" required>
              <option value="open" ${incident.status === 'open' ? 'selected' : ''}>Open</option>
              <option value="in_progress" ${incident.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
              <option value="resolved" ${incident.status === 'resolved' ? 'selected' : ''}>Resolved</option>
            </select>
            <button type="submit" class="outline">Update Status</button>
          </form>

          <form method="post" action="/incidents/${incident.id}/reassign">
            <input type="hidden" name="csrf_token" value="${req.csrfToken ?? ''}" />
            <label for="reassignTeamId">Reassign Team</label>
            <select id="reassignTeamId" name="teamId" required>
              <option value="Platform" ${incident.teamId === 'Platform' ? 'selected' : ''}>Platform</option>
              <option value="Infra" ${incident.teamId === 'Infra' ? 'selected' : ''}>Infra</option>
            </select>
            <button type="submit" class="outline secondary">Reassign</button>
          </form>
        </article>

        <article>
          <header>
            <h4>Timeline</h4>
          </header>
          <ul style="padding-left: 1rem; list-style-type: none;">
            ${eventRows}
          </ul>
        </article>
      </div>
    </div>
  `

  reply.type('text/html').send(layout({
    title: `Incident ${incident.id}`,
    body,
    currentUser: user,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.post('/incidents/:id/status', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { id } = req.params as any
  const { status } = req.body as any
  const incident = incidents.get(id)

  if (!incident) {
    return renderError(req, reply, 404, 'Incident not found.')
  }

  if (user.role === 'agent' && incident.teamId !== user.teamId) {
    return renderError(req, reply, 403, 'Permission denied.')
  }

  const previousStatus = incident.status
  incident.status = status

  const event: ActivityEvent = {
    id: `evt_${randomBytes(6).toString('hex')}`,
    incidentId: incident.id,
    userId: user.id,
    username: user.username,
    type: 'status_changed',
    details: { previousStatus, newStatus: status },
    createdAt: Date.now(),
  }

  const list = eventsByIncident.get(incident.id) || []
  list.push(event)
  eventsByIncident.set(incident.id, list)

  reply.header(
    'Set-Cookie',
    serializeCookie('flash_success', signCookie('Status successfully updated.'), { path: '/' }),
  )
  reply.redirect(`/incidents/${incident.id}`)
})

app.post('/incidents/:id/comments', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { id } = req.params as any
  const { content } = req.body as any
  const incident = incidents.get(id)

  if (!incident) {
    return renderError(req, reply, 404, 'Incident not found.')
  }

  if (user.role === 'agent' && incident.teamId !== user.teamId) {
    return renderError(req, reply, 403, 'Permission denied.')
  }

  const commentId = `cmt_${randomBytes(6).toString('hex')}`
  const newComment: Comment = {
    id: commentId,
    incidentId: incident.id,
    userId: user.id,
    username: user.username,
    content,
    createdAt: Date.now(),
  }

  const cList = commentsByIncident.get(incident.id) || []
  cList.push(newComment)
  commentsByIncident.set(incident.id, cList)

  const event: ActivityEvent = {
    id: `evt_${randomBytes(6).toString('hex')}`,
    incidentId: incident.id,
    userId: user.id,
    username: user.username,
    type: 'commented',
    details: { commentId },
    createdAt: Date.now(),
  }

  const eList = eventsByIncident.get(incident.id) || []
  eList.push(event)
  eventsByIncident.set(incident.id, eList)

  reply.header('Set-Cookie', serializeCookie('flash_success', signCookie('Comment successfully added.'), { path: '/' }))
  reply.redirect(`/incidents/${incident.id}`)
})

app.post('/incidents/:id/reassign', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { id } = req.params as any
  const { teamId } = req.body as any
  const incident = incidents.get(id)

  if (!incident) {
    return renderError(req, reply, 404, 'Incident not found.')
  }

  // Cross team reassignment rule:
  // "Agents may only read/mutate incidents owned by their own team; only Managers may reassign across teams."
  if (user.role === 'agent') {
    if (incident.teamId !== user.teamId || teamId !== user.teamId) {
      return renderError(req, reply, 403, 'Agents are only allowed to reassign within their own team.')
    }
  }

  const fromTeam = incident.teamId
  incident.teamId = teamId

  const event: ActivityEvent = {
    id: `evt_${randomBytes(6).toString('hex')}`,
    incidentId: incident.id,
    userId: user.id,
    username: user.username,
    type: 'reassigned',
    details: { fromTeam, toTeam: teamId },
    createdAt: Date.now(),
  }

  const list = eventsByIncident.get(incident.id) || []
  list.push(event)
  eventsByIncident.set(incident.id, list)

  reply.header(
    'Set-Cookie',
    serializeCookie('flash_success', signCookie('Incident team successfully reassigned.'), { path: '/' }),
  )
  reply.redirect(`/incidents/${incident.id}`)
})

app.get('/dashboard', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  if (user.role !== 'manager') {
    return renderError(req, reply, 403, 'Access denied. Managers only.')
  }

  let openCount = 0
  let inProgressCount = 0
  let resolvedCount = 0
  let highCount = 0
  let mediumCount = 0
  let lowCount = 0

  for (const inc of incidents.values()) {
    if (inc.status === 'open') openCount++
    else if (inc.status === 'in_progress') inProgressCount++
    else if (inc.status === 'resolved') resolvedCount++

    if (inc.severity === 'high') highCount++
    else if (inc.severity === 'medium') mediumCount++
    else if (inc.severity === 'low') lowCount++
  }

  // Aggregate all events
  const allEvents: { event: ActivityEvent; incidentTitle: string }[] = []
  for (const [incId, evList] of eventsByIncident.entries()) {
    const inc = incidents.get(incId)
    if (!inc) continue
    for (const e of evList) {
      allEvents.push({ event: e, incidentTitle: inc.title })
    }
  }

  // Sort newest events first
  allEvents.sort((a, b) => b.event.createdAt - a.event.createdAt)
  const recentEvents = allEvents.slice(0, 10)

  const eventRows = recentEvents.map(({ event: e, incidentTitle }) => {
    let actionDesc = e.type.replace('_', ' ')
    if (e.type === 'status_changed') {
      actionDesc += ` (${e.details.previousStatus} ➜ ${e.details.newStatus})`
    } else if (e.type === 'reassigned') {
      actionDesc += ` (${e.details.fromTeam} ➜ ${e.details.toTeam})`
    }
    return html`
      <li>
        <strong>${escapeHtml(e.username)}</strong>
        ${escapeHtml(actionDesc)} on
        <a href="/incidents/${e.incidentId}">${escapeHtml(incidentTitle)}</a>
        <span style="color: var(--pico-muted-color); font-size: 0.85rem; float: right;">${new Date(e.createdAt)
          .toLocaleString()}</span>
      </li>
    `
  })

  const body = html`
    <hgroup>
      <h1>Manager Dashboard</h1>
      <p>Cross-team analytics and activity feeds.</p>
    </hgroup>

    <div class="grid" style="margin-bottom: 2rem;">
      <article style="background-color: #f8d7da; border-color: #f5c6cb; text-align: center; padding: 1.5rem;">
        <h3>${openCount}</h3>
        <p style="margin: 0; color: #721c24;">Open Incidents</p>
      </article>
      <article style="background-color: #fff3cd; border-color: #ffeeba; text-align: center; padding: 1.5rem;">
        <h3>${inProgressCount}</h3>
        <p style="margin: 0; color: #856404;">In Progress</p>
      </article>
      <article style="background-color: #d4edda; border-color: #c3e6cb; text-align: center; padding: 1.5rem;">
        <h3>${resolvedCount}</h3>
        <p style="margin: 0; color: #155724;">Resolved</p>
      </article>
    </div>

    <div class="grid">
      <article>
        <header>
          <h4>Severity Breakdown</h4>
        </header>
        <ul>
          <li><strong>High:</strong> ${highCount}</li>
          <li><strong>Medium:</strong> ${mediumCount}</li>
          <li><strong>Low:</strong> ${lowCount}</li>
        </ul>
      </article>

      <article>
        <header>
          <h4>Recent Activity Feed</h4>
        </header>
        <ul style="padding-left: 0; list-style-type: none;">
          ${eventRows.length > 0 ? eventRows : html`
            <li>No recent activity.</li>
          `}
        </ul>
      </article>
    </div>
  `

  reply.type('text/html').send(layout({
    title: 'Manager Dashboard',
    body,
    currentUser: user,
    flash: req.flash,
    csrfToken: req.csrfToken,
  }))
})

app.get('/incidents/:id/audit', { preHandler: requireUser }, async (req, reply) => {
  const user = req.currentUser!
  const { id } = req.params as any
  const incident = incidents.get(id)

  if (!incident) {
    return renderError(req, reply, 404, 'Incident not found.')
  }

  if (user.role === 'agent' && incident.teamId !== user.teamId) {
    return renderError(req, reply, 403, 'Permission denied.')
  }

  const events = eventsByIncident.get(id) || []

  const formattedEvents = events.map((e, index) => {
    let detailText = ''
    if (e.type === 'status_changed') {
      detailText = `[status changed] from "${e.details.previousStatus}" to "${e.details.newStatus}"`
    } else if (e.type === 'reassigned') {
      detailText = `[reassigned] from "${e.details.fromTeam}" to "${e.details.toTeam}"`
    } else if (e.type === 'commented') {
      detailText = `[commented] comment ID: "${e.details.commentId}"`
    } else if (e.type === 'created') {
      detailText = `[created]`
    }
    return `${index + 1}. [${new Date(e.createdAt).toISOString()}] User "${e.username}" performed action: ${detailText}`
  }).join('\n')

  reply.type('text/plain').send(formattedEvents)
})

const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
