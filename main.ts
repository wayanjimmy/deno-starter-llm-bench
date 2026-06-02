import Fastify from 'fastify'
import formbody from '@fastify/formbody'
import cookie from '@fastify/cookie'

const app = Fastify({ logger: true })
await app.register(formbody)
await app.register(cookie)

const HMAC_SECRET = Deno.env.get('HMAC_SECRET') ?? 'dev-secret-key-change-in-production'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function html(strings: TemplateStringsArray, ...values: string[]): string {
  return strings.reduce((result, str, i) => result + str + (values[i] ?? ''), '')
}

type Severity = 'low' | 'medium' | 'high'
type Status = 'open' | 'in_progress' | 'resolved'
type Role = 'Agent' | 'Manager'
type EventType = 'created' | 'status_changed' | 'commented' | 'reassigned'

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
  type: EventType
  actorId: string
  metadata: Record<string, string>
  createdAt: number
}

interface FlashMessage {
  type: 'success' | 'error'
  message: string
}

const teams = new Map<string, Team>()
const users = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()

const severities: Severity[] = ['low', 'medium', 'high']
const statuses: Status[] = ['open', 'in_progress', 'resolved']

let incidentCounter = 0
let commentCounter = 0
let eventCounter = 0

function genIncidentId(): string {
  return `inc_${++incidentCounter}`
}

function genCommentId(): string {
  return `com_${++commentCounter}`
}

function genEventId(): string {
  return `evt_${++eventCounter}`
}

async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(plain),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256,
  )
  const saltHex = Array.from(salt).map((b) => b.toString(16).padStart(2, '0')).join('')
  const hashHex = Array.from(new Uint8Array(derived)).map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${saltHex}.${hashHex}`
}

async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  const [saltHex, expectedHex] = hash.split('.')
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((b) => parseInt(b, 16)))
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(plain),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256,
  )
  const actualHex = Array.from(new Uint8Array(derived)).map((b) => b.toString(16).padStart(2, '0')).join('')
  return actualHex === expectedHex
}

async function signData(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(HMAC_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  const sigHex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${data}.${sigHex}`
}

async function verifySignature(signed: string): Promise<string | null> {
  const lastDot = signed.lastIndexOf('.')
  if (lastDot === -1) return null
  const data = signed.slice(0, lastDot)
  const expected = await signData(data)
  if (expected === signed) return data
  return null
}

function generateToken(): string {
  return crypto.randomUUID()
}

async function getFlash(req: { cookies: Record<string, string> }): Promise<FlashMessage | null> {
  const cookie = req.cookies['flash']
  if (!cookie) return null
  const data = await verifySignature(cookie)
  if (!data) return null
  try {
    return JSON.parse(decodeURIComponent(data))
  } catch {
    return null
  }
}

async function setFlash(
  reply: { setCookie: (name: string, value: string, opts: Record<string, unknown>) => void },
  flash: FlashMessage,
) {
  const data = encodeURIComponent(JSON.stringify(flash))
  const signed = await signData(data)
  reply.setCookie('flash', signed, { path: '/', httpOnly: true, maxAge: 10 })
}

async function getUserFromRequest(req: { cookies: Record<string, string> }): Promise<User | null> {
  const session = req.cookies['session']
  if (!session) return null
  const userId = await verifySignature(session)
  if (!userId) return null
  return users.get(userId) ?? null
}

function layout(opts: {
  title: string
  body: string
  user?: User | null
  flash?: FlashMessage | null
  currentPath?: string
}): string {
  const flashHtml = opts.flash
    ? html`
      <div role="alert" style="padding: 1rem; margin-bottom: 1rem; border-radius: 4px; background: ${opts.flash.type ===
          'success'
        ? '#d1fae5'
        : '#fee2e2'};">
        <strong>${opts.flash.type === 'success' ? 'Success' : 'Error'}:</strong> ${escapeHtml(opts.flash.message)}
      </div>
    `
    : ''

  const navItems = opts.user
    ? html`
      <ul>
        <li><a href="/incidents" ${opts.currentPath === '/incidents' ? 'aria-current="page"' : ''}>Incidents</a></li>
        <li><a href="/incidents/new" role="button">New Incident</a></li>
        ${opts.user.role === 'Manager'
          ? `<li><a href="/dashboard" ${
            opts.currentPath === '/dashboard' ? 'aria-current="page"' : ''
          }>Dashboard</a></li>`
          : ''}
      </ul>
      <ul>
        <li>${escapeHtml(opts.user.username)} (${escapeHtml(opts.user.role)})</li>
        <li>
          <form method="post" action="/signout" style="margin: 0;">
            <button type="submit" class="secondary outline">Sign out</button>
          </form>
        </li>
      </ul>
    `
    : html`
      <ul>
        <li><a href="/login">Sign in</a></li>
        <li><a href="/register">Register</a></li>
      </ul>
    `

  return html`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="color-scheme" content="light dark">
        <title>${escapeHtml(opts.title)} — Incident Desk</title>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">
      </head>
      <body>
        <header class="container">
          <nav>
            <ul>
              <li><strong>Incident Desk</strong></li>
            </ul>
            ${navItems}
          </nav>
        </header>
        <main class="container">
          ${flashHtml} ${opts.body}
        </main>
        <footer class="container">
          <small>&copy; Incident Desk</small>
        </footer>
        <script src="/public/app.js" defer></script>
      </body>
    </html>
  `
}

function renderError(status: number, message: string, user?: User | null): string {
  return layout({
    title: `Error ${status}`,
    user,
    currentPath: '',
    body: html`
      <article>
        <hgroup>
          <h1>Error ${status}</h1>
          <p>${escapeHtml(message)}</p>
        </hgroup>
        <a href="/incidents">Back to incidents</a>
      </article>
    `,
  })
}

function createIncidentAndEvent(
  title: string,
  description: string,
  severity: Severity,
  teamId: string,
  actorId: string,
): Incident {
  const id = genIncidentId()
  const now = Date.now()
  const incident: Incident = { id, title, description, severity, status: 'open', teamId, createdAt: now }
  incidents.set(id, incident)
  commentsByIncident.set(id, [])
  const event: ActivityEvent = {
    id: genEventId(),
    incidentId: id,
    type: 'created',
    actorId,
    metadata: {},
    createdAt: now,
  }
  eventsByIncident.set(id, [event])
  return incident
}

async function seedData() {
  teams.set('platform', { id: 'platform', name: 'Platform' })
  teams.set('infra', { id: 'infra', name: 'Infra' })

  const managerHash = await hashPassword('manager123')
  const agentHash = await hashPassword('agent123')

  users.set('manager', {
    id: 'manager',
    username: 'manager',
    passwordHash: managerHash,
    teamId: 'platform',
    role: 'Manager',
  })
  users.set('platform_agent', {
    id: 'platform_agent',
    username: 'platform_agent',
    passwordHash: agentHash,
    teamId: 'platform',
    role: 'Agent',
  })
  users.set('infra_agent', {
    id: 'infra_agent',
    username: 'infra_agent',
    passwordHash: agentHash,
    teamId: 'infra',
    role: 'Agent',
  })
}

app.get('/health', async () => `OK ${Date.now()}`)

app.get('/', async (req, reply) => {
  const user = await getUserFromRequest(req as unknown as { cookies: Record<string, string> })
  if (user) {
    reply.redirect('/incidents')
  } else {
    reply.redirect('/login')
  }
})

app.get('/public/*', async (req, reply) => {
  const path = (req.params as Record<string, string>)['*']
  try {
    const file = await Deno.readFile(`public/${path}`)
    const ext = path.split('.').pop()
    const types: Record<string, string> = {
      js: 'application/javascript',
      css: 'text/css',
      png: 'image/png',
      jpg: 'image/jpeg',
      svg: 'image/svg+xml',
    }
    reply.type(types[ext ?? ''] ?? 'application/octet-stream').send(file)
  } catch {
    reply.code(404).send('Not found')
  }
})

app.get('/login', async (req, reply) => {
  const user = await getUserFromRequest(req as unknown as { cookies: Record<string, string> })
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '/', maxAge: 0 })
  const csrfToken = generateToken()
  reply.setCookie('csrf', await signData(csrfToken), { path: '/', httpOnly: true })
  reply.type('text/html').send(layout({
    title: 'Sign In',
    user: null,
    flash,
    currentPath: '/login',
    body: html`
      <article>
        <hgroup>
          <h1>Sign In</h1>
          <p>Access your incident desk</p>
        </hgroup>
        <form method="post" action="/login">
          <input type="hidden" name="csrf_token" value="${csrfToken}">
          <label for="username">Username</label>
          <input id="username" name="username" required autocomplete="username">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required autocomplete="current-password">
          <button type="submit">Sign In</button>
        </form>
        <p>Don't have an account? <a href="/register">Register</a></p>
      </article>
    `,
  }))
})

interface FormRequest {
  cookies: Record<string, string>
  body: Record<string, string>
}

async function validateCSRF(req: FormRequest): Promise<boolean> {
  const token = req.body['csrf_token']
  const cookie = req.cookies['csrf']
  if (!token || !cookie) return false
  const signedFromCookie = await verifySignature(cookie)
  return signedFromCookie === token
}

app.post('/login', async (req, reply) => {
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden'))
    return
  }
  const { username, password } = formReq.body
  const user = users.get(username)
  if (!user || !await verifyPassword(password ?? '', user.passwordHash)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'Invalid username or password.',
    })
    reply.redirect('/login')
    return
  }
  const signedSession = await signData(user.id)
  reply.setCookie('session', signedSession, { path: '/', httpOnly: true, maxAge: 86400 })
  reply.redirect('/incidents')
})

app.get('/register', async (req, reply) => {
  const user = await getUserFromRequest(req as unknown as { cookies: Record<string, string> })
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '/', maxAge: 0 })
  const csrfToken = generateToken()
  reply.setCookie('csrf', await signData(csrfToken), { path: '/', httpOnly: true })
  const teamOptions = Array.from(teams.values()).map((t) =>
    html`
      <option value="${t.id}">${escapeHtml(t.name)}</option>
    `
  ).join('')
  reply.type('text/html').send(layout({
    title: 'Register',
    user: null,
    flash,
    currentPath: '/register',
    body: html`
      <article>
        <hgroup>
          <h1>Register</h1>
          <p>Create a new account</p>
        </hgroup>
        <form method="post" action="/register">
          <input type="hidden" name="csrf_token" value="${csrfToken}">
          <label for="username">Username</label>
          <input id="username" name="username" required autocomplete="username">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" required autocomplete="new-password">
          <label for="teamId">Team</label>
          <select id="teamId" name="teamId" required>
            <option value="" disabled selected>Select team…</option>
            ${teamOptions}
          </select>
          <button type="submit">Register</button>
        </form>
        <p>Already have an account? <a href="/login">Sign in</a></p>
      </article>
    `,
  }))
})

app.post('/register', async (req, reply) => {
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden'))
    return
  }
  const { username, password, teamId } = formReq.body
  if (!username || !password || !teamId || !teams.has(teamId)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'All fields are required.',
    })
    reply.redirect('/register')
    return
  }
  if (users.has(username)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'Username already taken.',
    })
    reply.redirect('/register')
    return
  }
  const passwordHash = await hashPassword(password)
  const user: User = { id: username, username, passwordHash, teamId, role: 'Agent' }
  users.set(username, user)
  const signedSession = await signData(user.id)
  reply.setCookie('session', signedSession, { path: '/', httpOnly: true, maxAge: 86400 })
  await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
    type: 'success',
    message: 'Account created.',
  })
  reply.redirect('/incidents')
})

app.post('/signout', async (req, reply) => {
  reply.setCookie('session', '', { path: '/', maxAge: 0 })
  reply.redirect('/login')
})

async function requireUser(
  req: unknown,
  reply: {
    redirect: (url: string) => void
    code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
  },
): Promise<User | null> {
  const user = await getUserFromRequest(req as { cookies: Record<string, string> })
  if (!user) {
    reply.redirect('/login')
    return null
  }
  return user
}

function canViewIncident(user: User, incident: Incident): boolean {
  if (user.role === 'Manager') return true
  return user.teamId === incident.teamId
}

function canMutateIncident(user: User, incident: Incident): boolean {
  if (user.role === 'Manager') return true
  return user.teamId === incident.teamId
}

function severityLabel(severity: Severity): string {
  const labels: Record<Severity, string> = { low: 'Low', medium: 'Medium', high: 'High' }
  return labels[severity]
}

function statusLabel(status: Status): string {
  const labels: Record<Status, string> = { open: 'Open', in_progress: 'In Progress', resolved: 'Resolved' }
  return labels[status]
}

app.get('/incidents', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '/', maxAge: 0 })
  const query = ((req as unknown as { query: Record<string, string> }).query?.q ?? '').trim()
  const severityFilter = ((req as unknown as { query: Record<string, string> }).query?.severity ?? '') as Severity
  const statusFilter = ((req as unknown as { query: Record<string, string> }).query?.status ?? '') as Status
  const csrfToken = generateToken()
  reply.setCookie('csrf', await signData(csrfToken), { path: '/', httpOnly: true })

  const visibleIncidents = Array.from(incidents.values()).filter((inc) => canViewIncident(user, inc))
  const filtered = visibleIncidents.filter((inc) => {
    if (query && !inc.title.toLowerCase().includes(query.toLowerCase())) return false
    if (severityFilter && inc.severity !== severityFilter) return false
    if (statusFilter && inc.status !== statusFilter) return false
    return true
  })

  const severityOptions = severities.map((s) =>
    html`
      <option value="${s}" ${severityFilter === s ? 'selected' : ''}>${severityLabel(s)}</option>
    `
  ).join('')
  const statusOptions = statuses.map((s) =>
    html`
      <option value="${s}" ${statusFilter === s ? 'selected' : ''}>${statusLabel(s)}</option>
    `
  ).join('')

  const rows = filtered.sort((a, b) => b.createdAt - a.createdAt).map((inc) => {
    const team = teams.get(inc.teamId)
    return html`
      <tr>
        <td><a href="/incidents/${inc.id}">${escapeHtml(inc.title)}</a></td>
        <td>${severityLabel(inc.severity)}</td>
        <td>${statusLabel(inc.status)}</td>
        <td>${escapeHtml(team?.name ?? inc.teamId)}</td>
      </tr>
    `
  }).join('')

  reply.type('text/html').send(layout({
    title: 'Incidents',
    user,
    flash,
    currentPath: '/incidents',
    body: html`
      <hgroup>
        <h1>Incidents</h1>
        <p>${filtered.length} incident${filtered.length !== 1 ? 's' : ''}</p>
      </hgroup>
      <form method="get" action="/incidents" role="search">
        <div role="group">
          <input
            type="search"
            id="search-input"
            name="q"
            value="${escapeHtml(query)}"
            placeholder="Search incidents…"
            aria-label="Search incidents"
          >
          <button type="submit">Search</button>
        </div>
        <div role="group" style="margin-top: 0.5rem;">
          <select name="severity">
            <option value="">All severities</option>
            ${severityOptions}
          </select>
          <select name="status">
            <option value="">All statuses</option>
            ${statusOptions}
          </select>
          <button type="submit" class="secondary">Filter</button>
        </div>
      </form>
      <figure class="overflow-auto">
        <table class="striped">
          <thead>
            <tr>
              <th scope="col">Title</th>
              <th scope="col">Severity</th>
              <th scope="col">Status</th>
              <th scope="col">Team</th>
            </tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="4">No incidents found.</td></tr>'}
          </tbody>
        </table>
      </figure>
      <a href="/incidents/new" role="button">New Incident</a>
    `,
  }))
})

app.get('/incidents/new', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '/', maxAge: 0 })
  const csrfToken = generateToken()
  reply.setCookie('csrf', await signData(csrfToken), { path: '/', httpOnly: true })

  const teamOptions = Array.from(teams.values()).map((t) =>
    html`
      <option value="${t.id}" ${user.role === 'Agent' && user.teamId === t.id ? 'selected' : ''}>${escapeHtml(
        t.name,
      )}</option>
    `
  ).join('')
  const severityOptions = severities.map((s) =>
    html`
      <option value="${s}">${severityLabel(s)}</option>
    `
  ).join('')

  reply.type('text/html').send(layout({
    title: 'New Incident',
    user,
    flash,
    currentPath: '/incidents',
    body: html`
      <hgroup>
        <h1>New Incident</h1>
        <p>Report a new operational incident</p>
      </hgroup>
      <article>
        <form method="post" action="/incidents">
          <input type="hidden" name="csrf_token" value="${csrfToken}">
          <label for="title">Title</label>
          <input id="title" name="title" required placeholder="Brief incident title">
          <label for="severity">Severity</label>
          <select id="severity" name="severity" required>
            <option value="" disabled selected>Select severity…</option>
            ${severityOptions}
          </select>
          <label for="teamId">Team</label>
          <select id="teamId" name="teamId" required>
            <option value="" disabled>Select team…</option>
            ${teamOptions}
          </select>
          <label for="description">Description</label>
          <textarea id="description" name="description" rows="5" placeholder="Describe the incident…"></textarea>
          <button type="submit">Create Incident</button>
          <a href="/incidents" role="button" class="secondary outline">Cancel</a>
        </form>
      </article>
    `,
  }))
})

app.post('/incidents', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden — invalid CSRF token', user))
    return
  }
  const { title, description, severity, teamId } = formReq.body
  if (!title || !severity || !severities.includes(severity as Severity) || !teamId || !teams.has(teamId)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'All required fields must be filled.',
    })
    reply.redirect('/incidents/new')
    return
  }
  if (user.role === 'Agent' && user.teamId !== teamId) {
    reply.code(403).type('text/html').send(
      renderError(403, 'You do not have permission to create incidents for this team.', user),
    )
    return
  }
  const incident = createIncidentAndEvent(title, description ?? '', severity as Severity, teamId, user.id)
  await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
    type: 'success',
    message: 'Incident created.',
  })
  reply.redirect(`/incidents/${incident.id}`)
})

app.get('/incidents/:id', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const { id } = req.params as Record<string, string>
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(renderError(404, 'Incident not found', user))
    return
  }
  if (!canViewIncident(user, incident)) {
    reply.code(403).type('text/html').send(renderError(403, 'You do not have permission to view this incident.', user))
    return
  }
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '/', maxAge: 0 })
  const csrfToken = generateToken()
  reply.setCookie('csrf', await signData(csrfToken), { path: '/', httpOnly: true })

  const team = teams.get(incident.teamId)
  const comments = commentsByIncident.get(id) ?? []
  const events = eventsByIncident.get(id) ?? []

  const commentsHtml = comments.map((c) => {
    const author = users.get(c.authorId)
    return html`
      <article>
        <header>
          <strong>${escapeHtml(author?.username ?? c.authorId)}</strong>
          <small> ${new Date(c.createdAt).toISOString()}</small>
        </header>
        <p>${escapeHtml(c.content)}</p>
      </article>
    `
  }).join('') || '<p>No comments yet.</p>'

  const statusOptions = statuses.map((s) =>
    html`
      <option value="${s}" ${incident.status === s ? 'selected' : ''}>${statusLabel(s)}</option>
    `
  ).join('')

  const teamOptions = Array.from(teams.values()).map((t) =>
    html`
      <option value="${t.id}" ${incident.teamId === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>
    `
  ).join('')

  const timelineHtml = events.map((e) => {
    const actor = users.get(e.actorId)
    const actorName = actor?.username ?? e.actorId
    switch (e.type) {
      case 'created':
        return html`
          <li><strong>[created]</strong> ${escapeHtml(actorName)} created the incident — ${new Date(e.createdAt)
            .toISOString()}</li>
        `
      case 'status_changed':
        return html`
          <li><strong>[status changed]</strong> ${escapeHtml(actorName)} changed status from ${escapeHtml(
            e.metadata['from'] ?? '',
          )} to ${escapeHtml(e.metadata['to'] ?? '')} — ${new Date(e.createdAt).toISOString()}</li>
        `
      case 'commented':
        return html`
          <li><strong>[commented]</strong> ${escapeHtml(actorName)} added a comment — ${new Date(e.createdAt)
            .toISOString()}</li>
        `
      case 'reassigned':
        return html`
          <li><strong>[reassigned]</strong> ${escapeHtml(actorName)} reassigned from ${escapeHtml(
            e.metadata['from'] ?? '',
          )} to ${escapeHtml(e.metadata['to'] ?? '')} — ${new Date(e.createdAt).toISOString()}</li>
        `
      default:
        return html`
          <li><strong>[${escapeHtml(e.type)}]</strong> ${new Date(e.createdAt).toISOString()}</li>
        `
    }
  }).join('')

  const canMutate = canMutateIncident(user, incident)

  reply.type('text/html').send(layout({
    title: incident.title,
    user,
    flash,
    currentPath: '/incidents',
    body: html`
      <nav aria-label="breadcrumb">
        <ul>
          <li><a href="/incidents">Incidents</a></li>
          <li><a href="/incidents/${escapeHtml(incident.id)}" aria-current="page">${escapeHtml(incident.title)}</a></li>
        </ul>
      </nav>
      <article>
        <header>
          <hgroup>
            <h1>${escapeHtml(incident.title)}</h1>
            <p>${severityLabel(incident.severity)} &middot; ${statusLabel(incident.status)} &middot; ${escapeHtml(
              team?.name ?? incident.teamId,
            )}</p>
          </hgroup>
        </header>
        <p>${escapeHtml(incident.description)}</p>
        <small>Created ${new Date(incident.createdAt).toISOString()}</small>
      </article>

      ${canMutate
        ? html`
          <details open>
            <summary>Update Status</summary>
            <form method="post" action="/incidents/${escapeHtml(incident.id)}/status">
              <input type="hidden" name="csrf_token" value="${csrfToken}">
              <div role="group">
                <select name="status" required>
                  ${statusOptions}
                </select>
                <button type="submit">Update Status</button>
              </div>
            </form>
          </details>

          <details open>
            <summary>Reassign Team</summary>
            <form method="post" action="/incidents/${escapeHtml(incident.id)}/reassign">
              <input type="hidden" name="csrf_token" value="${csrfToken}">
              <div role="group">
                <select name="teamId" required>
                  ${teamOptions}
                </select>
                <button type="submit">Reassign</button>
              </div>
            </form>
          </details>
        `
        : ''}

      <h2>Comments</h2>
      ${commentsHtml} ${canMutate
        ? html`
          <article>
            <h3>Add Comment</h3>
            <form method="post" action="/incidents/${escapeHtml(incident.id)}/comments">
              <input type="hidden" name="csrf_token" value="${csrfToken}">
              <label for="content">Comment</label>
              <textarea id="content" name="content" rows="3" required></textarea>
              <button type="submit">Add Comment</button>
            </form>
          </article>
        `
        : ''}

      <h2>Timeline</h2>
      <ol>
        ${timelineHtml}
      </ol>
      <p><a href="/incidents/${escapeHtml(incident.id)}/audit">View full audit trail</a></p>
    `,
  }))
})

app.post('/incidents/:id/status', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const { id } = req.params as Record<string, string>
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(renderError(404, 'Incident not found', user))
    return
  }
  if (!canMutateIncident(user, incident)) {
    reply.code(403).type('text/html').send(
      renderError(403, 'You do not have permission to modify this incident.', user),
    )
    return
  }
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden — invalid CSRF token', user))
    return
  }
  const { status } = formReq.body
  if (!status || !statuses.includes(status as Status)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'Invalid status.',
    })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const previousStatus = incident.status
  incident.status = status as Status
  const event: ActivityEvent = {
    id: genEventId(),
    incidentId: id,
    type: 'status_changed',
    actorId: user.id,
    metadata: { from: previousStatus, to: status },
    createdAt: Date.now(),
  }
  eventsByIncident.get(id)!.push(event)
  await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
    type: 'success',
    message: `Status updated to ${statusLabel(status as Status)}.`,
  })
  reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/comments', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const { id } = req.params as Record<string, string>
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(renderError(404, 'Incident not found', user))
    return
  }
  if (!canMutateIncident(user, incident)) {
    reply.code(403).type('text/html').send(
      renderError(403, 'You do not have permission to comment on this incident.', user),
    )
    return
  }
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden — invalid CSRF token', user))
    return
  }
  const { content } = formReq.body
  if (!content?.trim()) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'Comment cannot be empty.',
    })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const comment: Comment = {
    id: genCommentId(),
    incidentId: id,
    authorId: user.id,
    content,
    createdAt: Date.now(),
  }
  commentsByIncident.get(id)!.push(comment)
  const event: ActivityEvent = {
    id: genEventId(),
    incidentId: id,
    type: 'commented',
    actorId: user.id,
    metadata: {},
    createdAt: Date.now(),
  }
  eventsByIncident.get(id)!.push(event)
  await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
    type: 'success',
    message: 'Comment added.',
  })
  reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/reassign', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const { id } = req.params as Record<string, string>
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(renderError(404, 'Incident not found', user))
    return
  }
  if (!canViewIncident(user, incident)) {
    reply.code(403).type('text/html').send(renderError(403, 'You do not have permission to view this incident.', user))
    return
  }
  const formReq = req as unknown as FormRequest
  if (!await validateCSRF(formReq)) {
    reply.code(403).type('text/html').send(renderError(403, 'Forbidden — invalid CSRF token', user))
    return
  }
  const { teamId } = formReq.body
  if (!teamId || !teams.has(teamId)) {
    await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
      type: 'error',
      message: 'Invalid team.',
    })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const isCrossTeam = incident.teamId !== teamId
  if (isCrossTeam && user.role !== 'Manager') {
    reply.code(403).type('text/html').send(renderError(403, 'Only managers can reassign incidents across teams.', user))
    return
  }
  const previousTeamId = incident.teamId
  incident.teamId = teamId
  const prevTeam = teams.get(previousTeamId)
  const newTeam = teams.get(teamId)
  const event: ActivityEvent = {
    id: genEventId(),
    incidentId: id,
    type: 'reassigned',
    actorId: user.id,
    metadata: { from: prevTeam?.name ?? previousTeamId, to: newTeam?.name ?? teamId },
    createdAt: Date.now(),
  }
  eventsByIncident.get(id)!.push(event)
  await setFlash(reply as unknown as { setCookie: (n: string, v: string, o: Record<string, unknown>) => void }, {
    type: 'success',
    message: `Incident reassigned to ${newTeam?.name ?? teamId}.`,
  })
  reply.redirect(`/incidents/${id}`)
})

app.get('/incidents/:id/audit', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  const { id } = req.params as Record<string, string>
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(renderError(404, 'Incident not found', user))
    return
  }
  if (!canViewIncident(user, incident)) {
    reply.code(403).type('text/html').send(renderError(403, 'You do not have permission to view this incident.', user))
    return
  }
  const events = eventsByIncident.get(id) ?? []
  const lines = events.map((e) => {
    const actor = users.get(e.actorId)
    const actorName = actor?.username ?? e.actorId
    switch (e.type) {
      case 'created':
        return `[created] ${actorName} created the incident at ${new Date(e.createdAt).toISOString()}`
      case 'status_changed':
        return `[status changed] ${actorName} changed status from ${e.metadata['from']} to ${e.metadata['to']} at ${
          new Date(e.createdAt).toISOString()
        }`
      case 'commented':
        return `[commented] ${actorName} added a comment at ${new Date(e.createdAt).toISOString()}`
      case 'reassigned':
        return `[reassigned] ${actorName} reassigned from ${e.metadata['from']} to ${e.metadata['to']} at ${
          new Date(e.createdAt).toISOString()
        }`
      default:
        return `[${e.type}] at ${new Date(e.createdAt).toISOString()}`
    }
  })

  reply.type('text/html').send(layout({
    title: `Audit Trail — ${incident.title}`,
    user,
    currentPath: '/incidents',
    body: html`
      <nav aria-label="breadcrumb">
        <ul>
          <li><a href="/incidents">Incidents</a></li>
          <li><a href="/incidents/${escapeHtml(incident.id)}">${escapeHtml(incident.title)}</a></li>
          <li><a href="/incidents/${escapeHtml(incident.id)}/audit" aria-current="page">Audit Trail</a></li>
        </ul>
      </nav>
      <h1>Audit Trail</h1>
      <p>Full chronological history of <strong>${escapeHtml(incident.title)}</strong></p>
      <pre>${lines.map((l) => escapeHtml(l)).join('\n')}</pre>
    `,
  }))
})

app.get('/dashboard', async (req, reply) => {
  const user = await requireUser(
    req,
    reply as unknown as {
      redirect: (url: string) => void
      code: (n: number) => { type: (t: string) => { send: (b: string) => void } }
    },
  )
  if (!user) return
  if (user.role !== 'Manager') {
    reply.code(403).type('text/html').send(renderError(403, 'Only managers can access the dashboard.', user))
    return
  }
  const flash = await getFlash(req as unknown as { cookies: Record<string, string> })
  reply.setCookie('flash', '', { path: '', maxAge: 0 })

  const allIncidents = Array.from(incidents.values())
  const openCount = allIncidents.filter((i) => i.status === 'open').length
  const inProgressCount = allIncidents.filter((i) => i.status === 'in_progress').length
  const resolvedCount = allIncidents.filter((i) => i.status === 'resolved').length
  const lowCount = allIncidents.filter((i) => i.severity === 'low').length
  const medCount = allIncidents.filter((i) => i.severity === 'medium').length
  const highCount = allIncidents.filter((i) => i.severity === 'high').length

  const allEvents: ActivityEvent[] = []
  for (const [, evts] of eventsByIncident) {
    for (const e of evts) allEvents.push(e)
  }
  allEvents.sort((a, b) => b.createdAt - a.createdAt)
  const recentEvents = allEvents.slice(0, 20)

  const activityHtml = recentEvents.map((e) => {
    const actor = users.get(e.actorId)
    const incident = incidents.get(e.incidentId)
    const actorName = actor?.username ?? e.actorId
    const incidentLink = incident
      ? html`
        <a href="/incidents/${incident.id}">${escapeHtml(incident.title)}</a>
      `
      : 'unknown'
    let description = ''
    switch (e.type) {
      case 'created':
        description = `${escapeHtml(actorName)} created ${incidentLink}`
        break
      case 'status_changed':
        description = `${escapeHtml(actorName)} status changed from ${escapeHtml(e.metadata['from'] ?? '')} to ${
          escapeHtml(e.metadata['to'] ?? '')
        } on ${incidentLink}`
        break
      case 'commented':
        description = `${escapeHtml(actorName)} added a comment on ${incidentLink}`
        break
      case 'reassigned':
        description = `${escapeHtml(actorName)} reassigned ${incidentLink} from ${
          escapeHtml(e.metadata['from'] ?? '')
        } to ${escapeHtml(e.metadata['to'] ?? '')}`
        break
    }
    return html`
      <li>${description} — <small>${new Date(e.createdAt).toISOString()}</small></li>
    `
  }).join('')

  reply.type('text/html').send(layout({
    title: 'Dashboard',
    user,
    flash,
    currentPath: '/dashboard',
    body: html`
      <h1>Manager Dashboard</h1>
      <div class="grid">
        <article>
          <h3>Open Incidents</h3>
          <p><strong>${openCount}</strong></p>
        </article>
        <article>
          <h3>In Progress</h3>
          <p><strong>${inProgressCount}</strong></p>
        </article>
        <article>
          <h3>Resolved</h3>
          <p><strong>${resolvedCount}</strong></p>
        </article>
      </div>
      <h2>Severity Breakdown</h2>
      <div class="grid">
        <article>
          <h3>Low</h3>
          <p><strong>${lowCount}</strong></p>
        </article>
        <article>
          <h3>Medium</h3>
          <p><strong>${medCount}</strong></p>
        </article>
        <article>
          <h3>High</h3>
          <p><strong>${highCount}</strong></p>
        </article>
      </div>
      <h2>Recent Activity</h2>
      <ol>
        ${activityHtml || '<li>No recent activity</li>'}
      </ol>
    `,
  }))
})

await seedData()

const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
