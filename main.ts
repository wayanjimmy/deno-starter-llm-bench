import Fastify from 'fastify'
import { createHmac, randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Severity = 'low' | 'medium' | 'high'
type Status = 'open' | 'in_progress' | 'resolved'
type Role = 'Agent' | 'Manager'

interface Team {
  id: string
  name: string
}

interface User {
  id: string
  username: string
  passwordHash: string
  teamId: string
  role: Role
}

interface Incident {
  id: string
  title: string
  description: string
  severity: Severity
  status: Status
  teamId: string
  createdBy: string
  createdAt: number
}

interface Comment {
  id: string
  incidentId: string
  authorId: string
  content: string
  createdAt: number
}

interface ActivityEvent {
  id: string
  incidentId: string
  type: string
  authorId: string
  detail: string
  createdAt: number
}

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  let result = strings[0]
  for (let i = 0; i < values.length; i++) {
    const val = values[i]
    if (typeof val === 'string') {
      result += val
    } else if (val === undefined || val === null) {
      result += ''
    } else {
      result += String(val)
    }
    result += strings[i + 1]
  }
  return result
}

// ---------------------------------------------------------------------------
// Password hashing
// ---------------------------------------------------------------------------

async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = (await scryptAsync(plain, salt, 64)) as Buffer
  return `${salt}:${derived.toString('hex')}`
}

async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':')
  const derived = (await scryptAsync(plain, salt, 64)) as Buffer
  return derived.toString('hex') === hash
}

// ---------------------------------------------------------------------------
// HMAC session cookies
// ---------------------------------------------------------------------------

const HMAC_SECRET = Deno.env.get('HMAC_SECRET') || 'dev-secret-change-in-production'

function signCookie(value: string): string {
  const sig = createHmac('sha256', HMAC_SECRET).update(value).digest('hex')
  return `${value}.${sig}`
}

function verifyCookie(signed: string): string | null {
  const lastDot = signed.lastIndexOf('.')
  if (lastDot === -1) return null
  const value = signed.slice(0, lastDot)
  const sig = signed.slice(lastDot + 1)
  const expected = createHmac('sha256', HMAC_SECRET).update(value).digest('hex')
  if (sig !== expected) return null
  return value
}

function parseCookies(header: string | undefined): Map<string, string> {
  const map = new Map<string, string>()
  if (!header) return map
  for (const part of header.split(';')) {
    const [key, ...rest] = part.split('=')
    if (key) map.set(key.trim(), rest.join('=').trim())
  }
  return map
}

function getSessionUserId(req: { headers: { cookie?: string } }): string | null {
  const cookies = parseCookies(req.headers.cookie)
  const sessionSigned = cookies.get('session')
  if (!sessionSigned) return null
  return verifyCookie(sessionSigned)
}

// ---------------------------------------------------------------------------
// CSRF tokens
// ---------------------------------------------------------------------------

function generateCsrfToken(userId: string): string {
  const payload = `${userId}:${Date.now()}`
  return signCookie(payload)
}

function verifyCsrfToken(token: string, userId: string): boolean {
  if (!token) return false
  const payload = verifyCookie(token)
  if (!payload) return false
  const [uid] = payload.split(':')
  return uid === userId
}

// ---------------------------------------------------------------------------
// Flash messages
// ---------------------------------------------------------------------------

function encodeFlash(type: string, message: string): string {
  return signCookie(`${type}:${message}`)
}

function decodeFlash(signed: string): { type: string; message: string } | null {
  const payload = verifyCookie(signed)
  if (!payload) return null
  const idx = payload.indexOf(':')
  if (idx === -1) return null
  return { type: payload.slice(0, idx), message: payload.slice(idx + 1) }
}

function parseFlash(req: { headers: { cookie?: string } }): { type: string; message: string } | null {
  const cookies = parseCookies(req.headers.cookie)
  const flashSigned = cookies.get('flash')
  if (!flashSigned) return null
  return decodeFlash(flashSigned)
}

// ---------------------------------------------------------------------------
// In-memory stores
// ---------------------------------------------------------------------------

const teams: Map<string, Team> = new Map()
const users: Map<string, User> = new Map()
const incidents: Map<string, Incident> = new Map()
const commentsByIncident: Map<string, Comment[]> = new Map()
const eventsByIncident: Map<string, ActivityEvent[]> = new Map()

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

async function seedData() {
  teams.set('Platform', { id: 'Platform', name: 'Platform' })
  teams.set('Infra', { id: 'Infra', name: 'Infra' })

  const managerHash = await hashPassword('manager123')
  const agentHash = await hashPassword('agent123')

  users.set('manager', {
    id: 'manager',
    username: 'manager',
    passwordHash: managerHash,
    teamId: 'Platform',
    role: 'Manager',
  })
  users.set('platform_agent', {
    id: 'platform_agent',
    username: 'platform_agent',
    passwordHash: agentHash,
    teamId: 'Platform',
    role: 'Agent',
  })
  users.set('infra_agent', {
    id: 'infra_agent',
    username: 'infra_agent',
    passwordHash: agentHash,
    teamId: 'Infra',
    role: 'Agent',
  })

  const platformIncident: Incident = {
    id: 'inc_platform_1',
    title: 'Platform API Latency Spike',
    description: 'Elevated latency on the platform API affecting all services.',
    severity: 'high',
    status: 'open',
    teamId: 'Platform',
    createdBy: 'platform_agent',
    createdAt: Date.now() - 100000,
  }
  const infraIncident: Incident = {
    id: 'inc_infra_1',
    title: 'Infra DB Replica Lagging',
    description: 'Database replica is falling behind the primary by 30 seconds.',
    severity: 'medium',
    status: 'open',
    teamId: 'Infra',
    createdBy: 'infra_agent',
    createdAt: Date.now() - 50000,
  }
  incidents.set(platformIncident.id, platformIncident)
  incidents.set(infraIncident.id, infraIncident)

  eventsByIncident.set(platformIncident.id, [
    {
      id: 'evt_1',
      incidentId: platformIncident.id,
      type: 'created',
      authorId: 'platform_agent',
      detail: 'Incident created',
      createdAt: platformIncident.createdAt,
    },
  ])
  eventsByIncident.set(infraIncident.id, [
    {
      id: 'evt_2',
      incidentId: infraIncident.id,
      type: 'created',
      authorId: 'infra_agent',
      detail: 'Incident created',
      createdAt: infraIncident.createdAt,
    },
  ])
  commentsByIncident.set(platformIncident.id, [])
  commentsByIncident.set(infraIncident.id, [])
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function layout(opts: {
  title: string
  body: string
  user?: User | null
  flash?: { type: string; message: string } | null
}): string {
  const flashHtml = opts.flash
    ? html`
      <article aria-live="polite" style="margin-bottom: 1rem;">
        <strong>${opts.flash.type === 'success' ? 'Success:' : 'Error:'}</strong>
        ${escapeHtml(opts.flash.message)}
      </article>
    `
    : ''

  const usernameDisplay = opts.user
    ? html`
      <li>
        <small>${escapeHtml(opts.user.username)} (${escapeHtml(opts.user.role)})</small>
      </li>
    `
    : ''

  return html`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>${escapeHtml(opts.title)}</title>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
      </head>
      <body>
        <header class="container">
          <nav>
            <ul>
              <li><strong>Incident Desk</strong></li>
            </ul>
            <ul>
              ${usernameDisplay}
              <li><a href="/incidents">Incidents</a></li>
              <li><a href="/dashboard">Dashboard</a></li>
              <li><a href="/incidents/new" role="button">New incident</a></li>
              <li>
                <form method="post" action="/signout" style="display:inline">
                  <button type="submit" class="secondary outline">Sign out</button>
                </form>
              </li>
            </ul>
          </nav>
        </header>
        <main class="container">
          ${flashHtml} ${opts.body}
        </main>
        <script src="/public/app.js" defer></script>
      </body>
    </html>
  `
}

function layoutNoNav(opts: { title: string; body: string; flash?: { type: string; message: string } | null }): string {
  const flashHtml = opts.flash
    ? html`
      <article aria-live="polite" style="margin-bottom: 1rem;">
        <strong>${opts.flash.type === 'success' ? 'Success:' : 'Error:'}</strong>
        ${escapeHtml(opts.flash.message)}
      </article>
    `
    : ''

  return html`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>${escapeHtml(opts.title)}</title>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
      </head>
      <body>
        <main class="container">
          ${flashHtml} ${opts.body}
        </main>
      </body>
    </html>
  `
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateId(): string {
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function canAgentAccessIncident(user: User, incident: Incident): boolean {
  if (user.role === 'Manager') return true
  return user.teamId === incident.teamId
}

function flash(type: string, message: string): string {
  return `flash=${encodeFlash(type, message)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=5`
}

function userIncidents(user: User): Incident[] {
  if (user.role === 'Manager') return [...incidents.values()]
  return [...incidents.values()].filter((i) => i.teamId === user.teamId)
}

// ---------------------------------------------------------------------------
// MIME types
// ---------------------------------------------------------------------------

function getMimeType(path: string): string {
  if (path.endsWith('.js')) return 'application/javascript'
  if (path.endsWith('.css')) return 'text/css'
  if (path.endsWith('.html')) return 'text/html'
  if (path.endsWith('.json')) return 'application/json'
  if (path.endsWith('.png')) return 'image/png'
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg'
  if (path.endsWith('.svg')) return 'image/svg+xml'
  if (path.endsWith('.ico')) return 'image/x-icon'
  return 'application/octet-stream'
}

// ---------------------------------------------------------------------------
// Fastify app
// ---------------------------------------------------------------------------

const app = Fastify({ logger: true })

app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
  try {
    const parsed = new URLSearchParams(body as string)
    const obj: Record<string, string> = {}
    parsed.forEach((v, k) => (obj[k] = v))
    done(null, obj)
  } catch (err) {
    done(err as Error)
  }
})

// Health
app.get('/health', async () => `OK ${Date.now()}`)

// Static files - serve public directory
app.get('/public/*', async (req, reply) => {
  const params = req.params as { '*': string }
  const filePath = params['*']
  try {
    const content = await Deno.readTextFile(`./public/${filePath}`)
    reply.type(getMimeType(filePath)).send(content)
  } catch {
    reply.code(404).send('Not found')
  }
})

// Home -> redirect to incidents
app.get('/', async (_req, reply) => {
  reply.redirect('/incidents')
})

// Login page
app.get('/login', async (req, reply) => {
  const flashMsg = parseFlash(req)
  reply.type('text/html').send(
    layoutNoNav({
      title: 'Sign In — Incident Desk',
      flash: flashMsg,
      body: html`
        <h1>Sign In</h1>
        <form method="post" action="/login">
          <label for="username">Username</label>
          <input id="username" name="username" required autocomplete="username" />
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required autocomplete="current-password" />
          <button type="submit">Sign In</button>
        </form>
        <p>Don't have an account? <a href="/register">Register</a></p>
      `,
    }),
  )
})

// Login POST
app.post('/login', async (req, reply) => {
  const { username, password } = req.body as { username: string; password: string }
  const user = users.get(username)
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    reply.header('Set-Cookie', flash('error', 'Invalid username or password')).code(302).redirect('/login')
    return
  }
  const sessionValue = signCookie(user.id)
  reply
    .header('Set-Cookie', `session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`)
    .code(302)
    .redirect('/incidents')
})

// Register page
app.get('/register', async (req, reply) => {
  const flashMsg = parseFlash(req)
  const teamOptions = [...teams.values()].map(
    (t) =>
      html`
        <option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>
      `,
  )
  reply.type('text/html').send(
    layoutNoNav({
      title: 'Register — Incident Desk',
      flash: flashMsg,
      body: html`
        <h1>Register</h1>
        <form method="post" action="/register">
          <label for="username">Username</label>
          <input id="username" name="username" required autocomplete="username" />
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required autocomplete="new-password" />
          <label for="teamId">Team</label>
          <select id="teamId" name="teamId" required>
            <option value="" selected disabled>Select team…</option>
            ${teamOptions}
          </select>
          <button type="submit">Register</button>
        </form>
        <p>Already have an account? <a href="/login">Sign in</a></p>
      `,
    }),
  )
})

// Register POST
app.post('/register', async (req, reply) => {
  const { username, password, teamId } = req.body as { username: string; password: string; teamId: string }
  if (users.has(username) || !teams.has(teamId)) {
    reply.header('Set-Cookie', flash('error', 'Username already taken or invalid team'))
      .code(302)
      .redirect('/register')
    return
  }
  const id = username
  const passwordHash = await hashPassword(password)
  users.set(id, { id, username, passwordHash, teamId, role: 'Agent' })
  const sessionValue = signCookie(id)
  reply
    .header('Set-Cookie', `session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`)
    .code(302)
    .redirect('/incidents')
})

// Signout
app.post('/signout', async (_req, reply) => {
  reply
    .header('Set-Cookie', 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
    .code(302)
    .redirect('/login')
})

// Incidents list
app.get('/incidents', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }
  const flashMsg = parseFlash(req)
  const q = (req.query as Record<string, string>).q || ''
  let filtered = userIncidents(user)
  if (q) {
    const lq = q.toLowerCase()
    filtered = filtered.filter((i) => i.title.toLowerCase().includes(lq) || i.description.toLowerCase().includes(lq))
  }
  filtered.sort((a, b) => b.createdAt - a.createdAt)

  const rows = filtered
    .map((i) => {
      const team = teams.get(i.teamId)
      const statusLabel = i.status.replace('_', ' ')
      return html`
        <tr>
          <td><a href="/incidents/${escapeHtml(i.id)}">${escapeHtml(i.title)}</a></td>
          <td>${escapeHtml(i.severity)}</td>
          <td>${escapeHtml(statusLabel)}</td>
          <td>${escapeHtml(team?.name ?? i.teamId)}</td>
        </tr>
      `
    })
    .join('')

  const searchForm = html`
    <form method="get" action="/incidents" role="search" style="margin-bottom: 1rem;">
      <input
        id="search-input"
        type="search"
        name="q"
        value="${escapeHtml(q)}"
        placeholder="Search incidents"
        aria-label="Search incidents"
      />
      <button type="submit">Search</button>
    </form>
  `

  reply.type('text/html').send(
    layout({
      title: 'Incidents — Incident Desk',
      flash: flashMsg,
      user,
      body: html`
        <hgroup>
          <h1>Incidents</h1>
          <p>${user.role === 'Manager' ? 'All teams' : escapeHtml(user.teamId)}</p>
        </hgroup>
        ${searchForm}
        <figure class="overflow-auto">
          <table class="striped">
            <thead>
              <tr>
                <th scope="col">Incident</th>
                <th scope="col">Severity</th>
                <th scope="col">Status</th>
                <th scope="col">Team</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length > 0 ? rows : html`
                <tr>
                  <td colspan="4">No incidents found.</td>
                </tr>
              `}
            </tbody>
          </table>
        </figure>
      `,
    }),
  )
})

// New incident form
app.get('/incidents/new', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }
  const flashMsg = parseFlash(req)
  const csrfToken = generateCsrfToken(userId)

  const teamOptions = user.role === 'Manager'
    ? [...teams.values()].map(
      (t) =>
        html`
          <option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>
        `,
    )
    : html`
      <option value="${escapeHtml(user.teamId)}" selected>${escapeHtml(user.teamId)}</option>
    `

  reply.type('text/html').send(
    layout({
      title: 'New Incident — Incident Desk',
      flash: flashMsg,
      user,
      body: html`
        <h1>New Incident</h1>
        <form method="post" action="/incidents">
          <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
          <label for="title">Title</label>
          <input id="title" name="title" required placeholder="Brief description of the issue" />
          <label for="severity">Severity</label>
          <select id="severity" name="severity" required>
            <option value="" selected disabled>Select severity…</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
          ${user.role === 'Manager'
            ? html`
              <label for="teamId">Team</label>
              <select id="teamId" name="teamId" required>
                ${teamOptions}
              </select>
            `
            : html`
              <input type="hidden" name="teamId" value="${escapeHtml(user.teamId)}" />
            `}
          <label for="description">Description</label>
          <textarea id="description" name="description" rows="5"></textarea>
          <button type="submit">Create Incident</button>
        </form>
      `,
    }),
  )
})

// Create incident POST
app.post('/incidents', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { csrf_token, title, severity, teamId, description } = req.body as Record<string, string>
  if (!verifyCsrfToken(csrf_token, userId)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>Invalid CSRF token.</p>' }))
    return
  }

  if (!title || !severity || !teamId) {
    reply
      .header('Set-Cookie', flash('error', 'Title, severity, and team are required'))
      .code(302)
      .redirect('/incidents/new')
    return
  }

  if (user.role !== 'Manager' && user.teamId !== teamId) {
    reply
      .code(403)
      .type('text/html')
      .send(
        layoutNoNav({
          title: 'Forbidden',
          body: '<h1>403 Forbidden</h1><p>You cannot create incidents for other teams.</p>',
        }),
      )
    return
  }

  const id = `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  const incident: Incident = {
    id,
    title,
    description: description || '',
    severity: severity as Severity,
    status: 'open',
    teamId,
    createdBy: userId,
    createdAt: Date.now(),
  }
  incidents.set(id, incident)
  commentsByIncident.set(id, [])
  eventsByIncident.set(id, [
    {
      id: generateId(),
      incidentId: id,
      type: 'created',
      authorId: userId,
      detail: 'Incident created',
      createdAt: Date.now(),
    },
  ])

  reply.header('Set-Cookie', flash('success', 'Incident created')).code(302).redirect(`/incidents/${id}`)
})

// Incident detail
app.get('/incidents/:id', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { id } = req.params as { id: string }
  const incident = incidents.get(id)
  if (!incident) {
    reply
      .code(404)
      .type('text/html')
      .send(layoutNoNav({ title: 'Not Found', body: '<h1>404 Not Found</h1><p>Incident not found.</p>' }))
    return
  }
  if (!canAgentAccessIncident(user, incident)) {
    reply
      .code(403)
      .type('text/html')
      .send(
        layoutNoNav({
          title: 'Forbidden',
          body: '<h1>403 Forbidden</h1><p>You do not have permission to view this incident.</p>',
        }),
      )
    return
  }

  const flashMsg = parseFlash(req)
  const csrfToken = generateCsrfToken(userId)
  const team = teams.get(incident.teamId)
  const comments = commentsByIncident.get(id) || []
  const events = eventsByIncident.get(id) || []
  const statusLabel = incident.status.replace('_', ' ')

  const allTeams = [...teams.values()]
  const teamOptions = allTeams.map(
    (t) =>
      html`
        <option value="${escapeHtml(t.id)}" ${t.id === incident.teamId ? 'selected' : ''}>${escapeHtml(t.name)}</option>
      `,
  )

  const statusOptions = ['open', 'in_progress', 'resolved'].map(
    (s) =>
      html`
        <option value="${s}" ${s === incident.status ? 'selected' : ''}>${escapeHtml(s.replace('_', ' '))}</option>
      `,
  )

  const commentsHtml = comments.length > 0
    ? comments
      .map((c) => {
        const author = users.get(c.authorId)
        return html`
          <article>
            <p>
              <strong>${escapeHtml(author?.username ?? c.authorId)}</strong> ·
              <small>${new Date(c.createdAt).toISOString()}</small>
            </p>
            <p>${escapeHtml(c.content)}</p>
          </article>
        `
      })
      .join('')
    : '<p>No comments yet.</p>'

  const timelineHtml = events.length > 0
    ? events
      .map((e) => {
        const author = users.get(e.authorId)
        return html`
          <li>
            <strong>[${escapeHtml(e.type)}]</strong> by ${escapeHtml(author?.username ?? e.authorId)} ·
            <small>${new Date(e.createdAt).toISOString()}</small>
          </li>
        `
      })
      .join('')
    : '<li>No events yet.</li>'

  const canReassign = user.role === 'Manager' || user.teamId === incident.teamId

  reply.type('text/html').send(
    layout({
      title: `${escapeHtml(incident.title)} — Incident Desk`,
      flash: flashMsg,
      user,
      body: html`
        <nav aria-label="breadcrumb">
          <ul>
            <li><a href="/incidents">Incidents</a></li>
            <li>
              <a href="/incidents/${escapeHtml(incident.id)}" aria-current="page">${escapeHtml(incident.title)}</a>
            </li>
          </ul>
        </nav>
        <hgroup>
          <h1>${escapeHtml(incident.title)}</h1>
          <p>
            ${escapeHtml(incident.severity.toUpperCase())} · ${escapeHtml(statusLabel)} · ${escapeHtml(
              team?.name ?? incident.teamId,
            )}
          </p>
        </hgroup>
        <p>${escapeHtml(incident.description)}</p>

        <div class="grid">
          <div>
            <form method="post" action="/incidents/${escapeHtml(incident.id)}/status">
              <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
              <label for="status">Change status</label>
              <select id="status" name="status" required>
                ${statusOptions}
              </select>
              <button type="submit">Update Status</button>
            </form>
          </div>
          ${canReassign
            ? html`
              <div>
                <form method="post" action="/incidents/${escapeHtml(incident.id)}/reassign">
                  <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
                  <label for="teamId">Reassign to team</label>
                  <select id="teamId" name="teamId" required>
                    ${teamOptions}
                  </select>
                  <button type="submit">Reassign</button>
                </form>
              </div>
            `
            : ''}
        </div>

        <h2>Comments</h2>
        ${commentsHtml}
        <form method="post" action="/incidents/${escapeHtml(incident.id)}/comments">
          <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
          <label for="content">Add a comment</label>
          <textarea id="content" name="content" rows="3" required></textarea>
          <button type="submit">Post Comment</button>
        </form>

        <h2>Timeline</h2>
        <details open>
          <summary>Activity history</summary>
          <ol>${timelineHtml}</ol>
        </details>

        <p><a href="/incidents/${escapeHtml(incident.id)}/audit">View full audit trail</a></p>
      `,
    }),
  )
})

// Status update
app.post('/incidents/:id/status', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { id } = req.params as { id: string }
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layoutNoNav({ title: 'Not Found', body: '<h1>404</h1>' }))
    return
  }
  if (!canAgentAccessIncident(user, incident)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>You do not have permission.</p>' }))
    return
  }

  const { csrf_token, status } = req.body as Record<string, string>
  if (!verifyCsrfToken(csrf_token, userId)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>Invalid CSRF token.</p>' }))
    return
  }

  const prev = incident.status
  incident.status = status as Status
  const events = eventsByIncident.get(id) || []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'status changed',
    authorId: userId,
    detail: `Status changed from ${prev} to ${status}`,
    createdAt: Date.now(),
  })
  eventsByIncident.set(id, events)

  reply.header('Set-Cookie', flash('success', 'Status updated')).code(302).redirect(`/incidents/${id}`)
})

// Comment POST
app.post('/incidents/:id/comments', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { id } = req.params as { id: string }
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layoutNoNav({ title: 'Not Found', body: '<h1>404</h1>' }))
    return
  }
  if (!canAgentAccessIncident(user, incident)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>You do not have permission.</p>' }))
    return
  }

  const { csrf_token, content } = req.body as Record<string, string>
  if (!verifyCsrfToken(csrf_token, userId)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>Invalid CSRF token.</p>' }))
    return
  }

  if (!content?.trim()) {
    reply.header('Set-Cookie', flash('error', 'Comment cannot be empty')).code(302).redirect(`/incidents/${id}`)
    return
  }

  const comment: Comment = {
    id: generateId(),
    incidentId: id,
    authorId: userId,
    content: content.trim(),
    createdAt: Date.now(),
  }
  const comments = commentsByIncident.get(id) || []
  comments.push(comment)
  commentsByIncident.set(id, comments)

  const events = eventsByIncident.get(id) || []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'commented',
    authorId: userId,
    detail: 'Comment added',
    createdAt: Date.now(),
  })
  eventsByIncident.set(id, events)

  reply.header('Set-Cookie', flash('success', 'Comment posted')).code(302).redirect(`/incidents/${id}`)
})

// Reassign POST
app.post('/incidents/:id/reassign', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { id } = req.params as { id: string }
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layoutNoNav({ title: 'Not Found', body: '<h1>404</h1>' }))
    return
  }

  if (user.role !== 'Manager' && user.teamId !== incident.teamId) {
    reply
      .code(403)
      .type('text/html')
      .send(
        layoutNoNav({
          title: 'Forbidden',
          body: '<h1>403 Forbidden</h1><p>You do not have permission to reassign this incident.</p>',
        }),
      )
    return
  }

  const { csrf_token, teamId } = req.body as Record<string, string>
  if (!verifyCsrfToken(csrf_token, userId)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>Invalid CSRF token.</p>' }))
    return
  }

  if (user.role !== 'Manager' && user.teamId !== teamId) {
    reply
      .code(403)
      .type('text/html')
      .send(
        layoutNoNav({
          title: 'Forbidden',
          body: '<h1>403 Forbidden</h1><p>Agents cannot reassign across teams.</p>',
        }),
      )
    return
  }

  if (!teams.has(teamId)) {
    reply.header('Set-Cookie', flash('error', 'Invalid team')).code(302).redirect(`/incidents/${id}`)
    return
  }

  const fromTeam = incident.teamId
  incident.teamId = teamId
  const events = eventsByIncident.get(id) || []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'reassigned',
    authorId: userId,
    detail: `Reassigned from ${fromTeam} to ${teamId}`,
    createdAt: Date.now(),
  })
  eventsByIncident.set(id, events)

  reply.header('Set-Cookie', flash('success', 'Incident reassigned')).code(302).redirect(`/incidents/${id}`)
})

// Audit view
app.get('/incidents/:id/audit', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  const { id } = req.params as { id: string }
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layoutNoNav({ title: 'Not Found', body: '<h1>404</h1>' }))
    return
  }
  if (!canAgentAccessIncident(user, incident)) {
    reply
      .code(403)
      .type('text/html')
      .send(layoutNoNav({ title: 'Forbidden', body: '<h1>403 Forbidden</h1><p>You do not have permission.</p>' }))
    return
  }

  const events = eventsByIncident.get(id) || []
  const lines = events.map((e) => {
    const author = users.get(e.authorId)
    return `[${e.type}] ${author?.username ?? e.authorId} — ${e.detail} (${new Date(e.createdAt).toISOString()})`
  })

  reply.type('text/html').send(
    layout({
      title: `Audit — ${escapeHtml(incident.title)}`,
      user,
      body: html`
        <nav aria-label="breadcrumb">
          <ul>
            <li><a href="/incidents">Incidents</a></li>
            <li><a href="/incidents/${escapeHtml(incident.id)}">${escapeHtml(incident.title)}</a></li>
            <li>
              <a href="/incidents/${escapeHtml(incident.id)}/audit" aria-current="page">Audit</a>
            </li>
          </ul>
        </nav>
        <h1>Audit Trail — ${escapeHtml(incident.title)}</h1>
        <pre><code>${escapeHtml(lines.join('\n'))}</code></pre>
      `,
    }),
  )
})

// Manager dashboard
app.get('/dashboard', async (req, reply) => {
  const userId = getSessionUserId(req)
  if (!userId) {
    reply.code(302).redirect('/login')
    return
  }
  const user = users.get(userId)
  if (!user) {
    reply.code(302).redirect('/login')
    return
  }

  if (user.role !== 'Manager') {
    reply
      .code(403)
      .type('text/html')
      .send(
        layoutNoNav({
          title: 'Forbidden',
          body: '<h1>403 Forbidden</h1><p>Only managers can access the dashboard.</p>',
        }),
      )
    return
  }

  const allIncidents = [...incidents.values()]
  const openCount = allIncidents.filter((i) => i.status === 'open').length
  const inProgressCount = allIncidents.filter((i) => i.status === 'in_progress').length
  const resolvedCount = allIncidents.filter((i) => i.status === 'resolved').length

  const recentEvents = [...eventsByIncident.values()]
    .flat()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20)

  const activityHtml = recentEvents
    .map((e) => {
      const inc = incidents.get(e.incidentId)
      const author = users.get(e.authorId)
      return html`
        <li>
          <strong>[${escapeHtml(e.type)}]</strong>
          on <a href="/incidents/${escapeHtml(e.incidentId)}">${escapeHtml(inc?.title ?? e.incidentId)}</a>
          by ${escapeHtml(author?.username ?? e.authorId)}
          <small>(${new Date(e.createdAt).toISOString()})</small>
        </li>
      `
    })
    .join('')

  reply.type('text/html').send(
    layout({
      title: 'Dashboard — Incident Desk',
      user,
      body: html`
        <h1>Manager Dashboard</h1>
        <div class="grid">
          <article>
            <header>
              <h2>Open Incidents</h2>
            </header>
            <p style="font-size: 2rem; text-align: center;">${openCount}</p>
          </article>
          <article>
            <header>
              <h2>In Progress</h2>
            </header>
            <p style="font-size: 2rem; text-align: center;">${inProgressCount}</p>
          </article>
          <article>
            <header>
              <h2>Resolved</h2>
            </header>
            <p style="font-size: 2rem; text-align: center;">${resolvedCount}</p>
          </article>
        </div>
        <h2>Recent Activity</h2>
        <ol>
          ${activityHtml || '<li>No recent activity.</li>'}
        </ol>
      `,
    }),
  )
})

// 404 handler
app.setNotFoundHandler(async (_req, reply) => {
  reply
    .code(404)
    .type('text/html')
    .send(
      layoutNoNav({
        title: 'Not Found',
        body: '<h1>404 Not Found</h1><p>The page you requested was not found.</p>',
      }),
    )
})

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

await seedData()

const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
