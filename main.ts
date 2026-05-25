import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import formbody from '@fastify/formbody'
import cookie from '@fastify/cookie'
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { Buffer } from 'node:buffer'

const app = Fastify({ logger: true })
await app.register(formbody)
await app.register(cookie)

const PORT = Number(Deno.env.get('PORT') ?? 3000)
const HMAC_SECRET = Deno.env.get('HMAC_SECRET') ?? 'dev-secret-key'

// ── Helpers ──────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((acc, str, i) => {
    const val = i < values.length ? escapeHtml(String(values[i])) : ''
    return acc + str + val
  }, '')
}

// ── Cookie signing ───────────────────────────────────────

function signCookie(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const hmac = createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url')
  return `${hmac}.${encoded}`
}

function verifyCookie(signed: string): Record<string, unknown> | null {
  const dot = signed.indexOf('.')
  if (dot === -1) return null
  const hmac = signed.slice(0, dot)
  const encoded = signed.slice(dot + 1)
  const expected = createHmac('sha256', HMAC_SECRET).update(encoded).digest('base64url')
  if (hmac.length !== expected.length) return null
  try {
    const a = Buffer.from(hmac, 'base64url')
    const b = Buffer.from(expected, 'base64url')
    if (a.length !== b.length) return null
    return timingSafeEqual(a, b) ? JSON.parse(Buffer.from(encoded, 'base64url').toString()) : null
  } catch {
    return null
  }
}

// ── Password hashing ─────────────────────────────────────

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(plain, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(plain: string, stored: string): boolean {
  const sep = stored.indexOf(':')
  if (sep === -1) return false
  const salt = stored.slice(0, sep)
  const hash = stored.slice(sep + 1)
  const computed = scryptSync(plain, salt, 64).toString('hex')
  if (computed.length !== hash.length) return false
  return timingSafeEqual(Buffer.from(computed), Buffer.from(hash))
}

// ── CSRF ─────────────────────────────────────────────────

function generateCsrf(): string {
  return signCookie({ r: randomBytes(16).toString('hex'), exp: Date.now() + 3600000 })
}

function validateCsrf(token: string): boolean {
  const payload = verifyCookie(token)
  return payload !== null && typeof payload.exp === 'number' && payload.exp > Date.now()
}

// ── Types ────────────────────────────────────────────────

type Severity = 'low' | 'medium' | 'high'
type Status = 'open' | 'in_progress' | 'resolved'
type Role = 'Agent' | 'Manager'

interface User {
  id: string
  username: string
  passwordHash: string
  displayName: string
  teamId: string | null
  role: Role
}

interface Team {
  id: string
  name: string
}

interface Incident {
  id: string
  title: string
  description: string
  severity: Severity
  status: Status
  teamId: string
  authorId: string
  createdAt: number
  updatedAt: number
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
  data: Record<string, unknown>
  actorId: string
  createdAt: number
}

// ── Stores ───────────────────────────────────────────────

const teams = new Map<string, Team>()
const users = new Map<string, User>()
const usersByUsername = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()
let nextIncidentNum = 3

// ── Flash messages ───────────────────────────────────────

function setFlash(reply: FastifyReply, type: string, message: string) {
  const cookie = signCookie({ type, message, exp: Date.now() + 60000 })
  reply.header('Set-Cookie', `flash=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60`)
}

function getFlash(request: FastifyRequest): { type: string; message: string } | null {
  const raw = request.cookies?.flash
  if (!raw) return null
  const payload = verifyCookie(raw)
  if (!payload || typeof payload.type !== 'string' || typeof payload.message !== 'string') return null
  if (typeof payload.exp === 'number' && payload.exp < Date.now()) return null
  return { type: payload.type, message: payload.message }
}

function clearFlash(reply: FastifyReply) {
  reply.header('Set-Cookie', 'flash=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
}

// ── Layout ───────────────────────────────────────────────

function layout(
  title: string,
  body: string,
  flash?: { type: string; message: string } | null,
  userId?: string | null,
  user?: User | null,
): string {
  const flashHtml = flash
    ? `<article aria-live="polite" class="${flash.type === 'error' ? 'flash-error' : 'flash-success'}"><strong>${
      flash.type === 'error' ? 'Error:' : 'Success:'
    }</strong> ${escapeHtml(flash.message)}</article>`
    : ''

  const navRight = userId && user
    ? `<li><span>${escapeHtml(user.displayName)} (${escapeHtml(user.role)})</span></li>
       <li><form method="post" action="/signout" style="display:inline"><button type="submit" class="secondary outline">Sign out</button></form></li>`
    : `<li><a href="/login" role="button" class="secondary outline">Sign in</a></li>`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
</head>
<body>
  <header class="container">
    <nav>
      <ul>
        <li><strong><a href="/incidents" style="text-decoration:none;color:inherit">Incident Desk</a></strong></li>
      </ul>
      <ul>
        ${userId ? `<li><a href="/incidents">Incidents</a></li>` : ''}
        ${userId && user?.role === 'Manager' ? `<li><a href="/dashboard">Dashboard</a></li>` : ''}
        ${navRight}
      </ul>
    </nav>
  </header>
  <main class="container">
    ${flashHtml}
    ${body}
  </main>
  <script src="/public/app.js" defer></script>
</body>
</html>`
}

// ── Session ──────────────────────────────────────────────

function getSessionUserId(request: FastifyRequest): string | null {
  const raw = request.cookies?.session
  if (!raw) return null
  const payload = verifyCookie(raw)
  if (!payload || typeof payload.userId !== 'string') return null
  return payload.userId
}

function setSessionCookie(reply: FastifyReply, userId: string) {
  const cookie = signCookie({ userId })
  reply.header('Set-Cookie', `session=${cookie}; Path=/; HttpOnly; SameSite=Lax`)
}

function clearSessionCookie(reply: FastifyReply) {
  reply.header('Set-Cookie', 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
}

// ── Seed data ────────────────────────────────────────────

function seed() {
  teams.set('Platform', { id: 'Platform', name: 'Platform' })
  teams.set('Infra', { id: 'Infra', name: 'Infra' })

  const mHash = hashPassword('manager123')
  const aHash = hashPassword('agent123')

  usersByUsername.set('manager', {
    id: 'user_manager',
    username: 'manager',
    passwordHash: mHash,
    displayName: 'Manager',
    teamId: null,
    role: 'Manager',
  })
  usersByUsername.set('platform_agent', {
    id: 'user_platform',
    username: 'platform_agent',
    passwordHash: aHash,
    displayName: 'Platform Agent',
    teamId: 'Platform',
    role: 'Agent',
  })
  usersByUsername.set('infra_agent', {
    id: 'user_infra',
    username: 'infra_agent',
    passwordHash: aHash,
    displayName: 'Infra Agent',
    teamId: 'Infra',
    role: 'Agent',
  })
  for (const u of usersByUsername.values()) users.set(u.id, u)

  // Seed incidents
  const now = Date.now()
  const inc1: Incident = {
    id: 'inc_1',
    title: 'Platform API Latency Spike',
    description: 'API latency spiked above threshold for checkout service.',
    severity: 'high',
    status: 'open',
    teamId: 'Platform',
    authorId: 'user_manager',
    createdAt: now - 60000,
    updatedAt: now - 60000,
  }
  const inc2: Incident = {
    id: 'inc_2',
    title: 'Infra DB Replica Lagging',
    description: 'Database replica lag exceeds 30 seconds on primary instance.',
    severity: 'medium',
    status: 'open',
    teamId: 'Infra',
    authorId: 'user_manager',
    createdAt: now - 30000,
    updatedAt: now - 30000,
  }
  incidents.set(inc1.id, inc1)
  incidents.set(inc2.id, inc2)

  eventsByIncident.set(inc1.id, [{
    id: 'evt_1',
    incidentId: inc1.id,
    type: 'created',
    data: { title: inc1.title, severity: inc1.severity },
    actorId: 'user_manager',
    createdAt: inc1.createdAt,
  }])
  eventsByIncident.set(inc2.id, [{
    id: 'evt_2',
    incidentId: inc2.id,
    type: 'created',
    data: { title: inc2.title, severity: inc2.severity },
    actorId: 'user_manager',
    createdAt: inc2.createdAt,
  }])

  commentsByIncident.set(inc1.id, [])
  commentsByIncident.set(inc2.id, [])
}

seed()

// ── Middleware ───────────────────────────────────────────

async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const userId = getSessionUserId(request)
  if (!userId || !users.has(userId)) {
    const flash = getFlash(request)
    if (!flash) setFlash(reply, 'error', 'Please sign in first.')
    return reply.redirect('/login')
  }
}

function getUser(request: FastifyRequest): User | null {
  const userId = getSessionUserId(request)
  if (!userId) return null
  return users.get(userId) ?? null
}

async function requireManager(request: FastifyRequest, reply: FastifyReply) {
  const user = getUser(request)
  if (!user || user.role !== 'Manager') {
    return reply.status(403).type('text/html').send(
      layout('Forbidden', forbiddenBody(), null, getSessionUserId(request), user),
    )
  }
}

function forbiddenBody(): string {
  return `<article>
    <h1>403 — Forbidden</h1>
    <p>You do not have permission to access this resource.</p>
    <a href="/incidents" role="button">Back to incidents</a>
  </article>`
}

function notFoundBody(): string {
  return `<article>
    <h1>404 — Not Found</h1>
    <p>The page you requested does not exist.</p>
    <a href="/incidents" role="button">Back to incidents</a>
  </article>`
}

function getTeamOfIncident(incidentId: string): string | null {
  const inc = incidents.get(incidentId)
  return inc ? inc.teamId : null
}

function hasAccessToIncident(user: User, incidentId: string): boolean {
  if (user.role === 'Manager') return true
  const teamId = getTeamOfIncident(incidentId)
  return teamId !== null && user.teamId === teamId
}

async function requireIncidentAccess(request: FastifyRequest, reply: FastifyReply) {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  if (!id || !incidents.has(id) || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
}

function addEvent(incidentId: string, type: string, data: Record<string, unknown>, actorId: string) {
  const events = eventsByIncident.get(incidentId) ?? []
  const evt: ActivityEvent = {
    id: `evt_${incidentId}_${events.length}`,
    incidentId,
    type,
    data,
    actorId,
    createdAt: Date.now(),
  }
  events.push(evt)
  eventsByIncident.set(incidentId, events)
}

// ── Routes ────────────────────────────────────────────────

// Health
app.get('/health', async () => `OK ${Date.now()}`)

// Home
app.get('/', async (request, reply) => {
  const userId = getSessionUserId(request)
  if (userId && users.has(userId)) return reply.redirect('/incidents')
  return reply.redirect('/login')
})

// Static assets
const MIME: Record<string, string> = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

app.get('/public/*', async (request, reply) => {
  const path = (request.params as Record<string, string>)['*']
  const fullPath = join(Deno.cwd(), 'public', path)
  if (!fullPath.startsWith(join(Deno.cwd(), 'public'))) return reply.status(403).send()
  if (!existsSync(fullPath)) {
    return reply.status(404).type('text/html').send(
      layout('Not Found', notFoundBody(), null, getSessionUserId(request), getUser(request)),
    )
  }
  const ext = extname(fullPath)
  const contentType = MIME[ext] ?? 'application/octet-stream'
  const content = readFileSync(fullPath)
  reply.type(contentType).send(content)
})

// Auth routes
app.get('/login', async (request, reply) => {
  const userId = getSessionUserId(request)
  if (userId && users.has(userId)) return reply.redirect('/incidents')
  const flash = getFlash(request)
  if (flash) clearFlash(reply)
  const csrfToken = generateCsrf()
  const body = `<article>
    <h1>Sign In</h1>
    <form method="post" action="/login">
      <input type="hidden" name="csrf_token" value="${csrfToken}" />
      <label for="username">Username</label>
      <input id="username" name="username" required placeholder="manager" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required placeholder="&#9679;&#9679;&#9679;&#9679;&#9679;" />
      <button type="submit">Sign in</button>
    </form>
    <p>Don't have an account? <a href="/register">Register</a></p>
  </article>`
  reply.type('text/html').send(layout('Sign In', body, flash))
})

app.post('/login', async (request, reply) => {
  const { username, password, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect('/login')
  }
  if (!username || !password) {
    setFlash(reply, 'error', 'Username and password are required.')
    return reply.redirect('/login')
  }
  const user = usersByUsername.get(username)
  if (!user || !verifyPassword(password, user.passwordHash)) {
    setFlash(reply, 'error', 'Invalid username or password.')
    return reply.redirect('/login')
  }
  setSessionCookie(reply, user.id)
  return reply.redirect('/incidents')
})

app.post('/signout', async (request, reply) => {
  clearSessionCookie(reply)
  return reply.redirect('/login')
})

app.get('/register', async (request, reply) => {
  const userId = getSessionUserId(request)
  if (userId && users.has(userId)) return reply.redirect('/incidents')
  const flash = getFlash(request)
  if (flash) clearFlash(reply)
  const csrfToken = generateCsrf()
  const teamOptions = [...teams.values()].map((t) =>
    `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`
  ).join('\n')
  const body = `<article>
    <h1>Register</h1>
    <form method="post" action="/register">
      <input type="hidden" name="csrf_token" value="${csrfToken}" />
      <label for="username">Username</label>
      <input id="username" name="username" required placeholder="your_username" />
      <label for="displayName">Display Name</label>
      <input id="displayName" name="displayName" required placeholder="Your Name" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required />
      <label for="teamId">Team</label>
      <select id="teamId" name="teamId" required>
        <option value="" disabled selected>Select your team…</option>
        ${teamOptions}
      </select>
      <button type="submit">Register</button>
    </form>
    <p>Already have an account? <a href="/login">Sign in</a></p>
  </article>`
  reply.type('text/html').send(layout('Register', body, flash))
})

app.post('/register', async (request, reply) => {
  const { username, displayName, password, teamId, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect('/register')
  }
  if (!username || !password || !displayName || !teamId) {
    setFlash(reply, 'error', 'All fields are required.')
    return reply.redirect('/register')
  }
  if (!teams.has(teamId)) {
    setFlash(reply, 'error', 'Invalid team.')
    return reply.redirect('/register')
  }
  if (usersByUsername.has(username)) {
    setFlash(reply, 'error', 'Username already taken.')
    return reply.redirect('/register')
  }
  const id = `user_${username}`
  const user: User = {
    id,
    username,
    passwordHash: hashPassword(password),
    displayName,
    teamId,
    role: 'Agent',
  }
  users.set(id, user)
  usersByUsername.set(username, user)
  setSessionCookie(reply, id)
  setFlash(reply, 'success', 'Registration successful.')
  return reply.redirect('/incidents')
})

// Incident routes

app.get('/incidents', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const flash = getFlash(request)
  if (flash) clearFlash(reply)

  const query = request.query as Record<string, string>
  const q = (query.q || '').toLowerCase()
  const statusFilter = query.status || ''
  const severityFilter = query.severity || ''

  const list = [...incidents.values()].filter((inc) => {
    if (user.role === 'Agent' && inc.teamId !== user.teamId) return false
    if (statusFilter && inc.status !== statusFilter) return false
    if (severityFilter && inc.severity !== severityFilter) return false
    if (q && !inc.title.toLowerCase().includes(q) && !inc.description.toLowerCase().includes(q)) return false
    return true
  }).sort((a, b) => b.createdAt - a.createdAt)

  const csrfToken = generateCsrf()
  const searchValue = escapeHtml(query.q || '')

  const rows = list.map((inc) => {
    const team = teams.get(inc.teamId)
    return `<tr>
      <td><a href="/incidents/${escapeHtml(inc.id)}">${escapeHtml(inc.title)}</a></td>
      <td>${escapeHtml(inc.severity)}</td>
      <td>${escapeHtml(inc.status)}</td>
      <td>${team ? escapeHtml(team.name) : escapeHtml(inc.teamId)}</td>
    </tr>`
  }).join('\n')

  const statusOptions = ['open', 'in_progress', 'resolved'].map((s) =>
    `<option value="${s}"${s === statusFilter ? ' selected' : ''}>${escapeHtml(s.replace('_', ' '))}</option>`
  ).join('\n')
  const severityOptions = ['low', 'medium', 'high'].map((s) =>
    `<option value="${s}"${s === severityFilter ? ' selected' : ''}>${escapeHtml(s)}</option>`
  ).join('\n')

  const body = `<hgroup>
    <h1>Incidents</h1>
    <p>${
    user.role === 'Manager'
      ? 'Viewing all teams'
      : `Viewing ${escapeHtml(teams.get(user.teamId!)?.name ?? user.teamId!)} incidents`
  }</p>
  </hgroup>

  <form method="get" action="/incidents" role="search">
    <input type="hidden" name="csrf_token" value="${csrfToken}" />
    <input id="search-input" type="search" name="q" placeholder="Search incidents…" value="${searchValue}" aria-label="Search incidents" />
    <button type="submit">Search</button>
  </form>

  <details>
    <summary role="button" class="secondary outline">Filters</summary>
    <form method="get" action="/incidents">
      <input type="hidden" name="csrf_token" value="${csrfToken}" />
      <input type="hidden" name="q" value="${searchValue}" />
      <div class="grid">
        <label for="status">Status
          <select id="status" name="status">
            <option value="">All statuses</option>
            ${statusOptions}
          </select>
        </label>
        <label for="severity">Severity
          <select id="severity" name="severity">
            <option value="">All severities</option>
            ${severityOptions}
          </select>
        </label>
        <div style="align-self:flex-end">
          <button type="submit" class="secondary">Apply</button>
        </div>
      </div>
    </form>
  </details>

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
        ${rows || '<tr><td colspan="4">No incidents found.</td></tr>'}
      </tbody>
    </table>
  </figure>

  <a href="/incidents/new" role="button">Create Incident</a>`

  reply.type('text/html').send(layout('Incidents', body, flash, user.id, user))
})

app.get('/incidents/new', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const csrfToken = generateCsrf()

  const teamOptions = user.role === 'Manager'
    ? [...teams.values()].map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('\n')
    : ''

  const body = `<article>
    <h1>Create Incident</h1>
    <form method="post" action="/incidents">
      <input type="hidden" name="csrf_token" value="${csrfToken}" />
      <label for="title">Title</label>
      <input id="title" name="title" required placeholder="Brief incident title" />
      <label for="severity">Severity</label>
      <select id="severity" name="severity" required>
        <option value="" disabled selected>Select severity…</option>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      ${
    user.role === 'Manager'
      ? `<label for="teamId">Team</label>
      <select id="teamId" name="teamId" required>
        <option value="" disabled selected>Select team…</option>
        ${teamOptions}
      </select>`
      : ''
  }
      <label for="description">Description</label>
      <textarea id="description" name="description" rows="5" placeholder="Symptoms, affected services, customer impact…"></textarea>
      <button type="submit">Create Incident</button>
    </form>
    <a href="/incidents" role="button" class="secondary outline">Cancel</a>
  </article>`

  reply.type('text/html').send(layout('Create Incident', body, null, user.id, user))
})

app.post('/incidents', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { title, description, severity, teamId, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect('/incidents/new')
  }
  if (!title || !severity) {
    setFlash(reply, 'error', 'Title and severity are required.')
    return reply.redirect('/incidents/new')
  }
  if (!['low', 'medium', 'high'].includes(severity)) {
    setFlash(reply, 'error', 'Invalid severity.')
    return reply.redirect('/incidents/new')
  }

  const assignedTeamId = user.role === 'Manager' ? (teamId || user.teamId) : user.teamId
  if (!assignedTeamId || !teams.has(assignedTeamId)) {
    setFlash(reply, 'error', 'Invalid team.')
    return reply.redirect('/incidents/new')
  }

  const id = `inc_${nextIncidentNum++}`
  const now = Date.now()
  const inc: Incident = {
    id,
    title,
    description: description || '',
    severity: severity as Severity,
    status: 'open',
    teamId: assignedTeamId,
    authorId: user.id,
    createdAt: now,
    updatedAt: now,
  }
  incidents.set(id, inc)
  commentsByIncident.set(id, [])

  // Atomic: incident + created event created together
  addEvent(id, 'created', { title, severity }, user.id)

  setFlash(reply, 'success', 'Incident created.')
  return reply.redirect(`/incidents/${id}`)
})

app.get('/incidents/:id', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  const inc = incidents.get(id)
  if (!inc || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const flash = getFlash(request)
  if (flash) clearFlash(reply)
  const csrfToken = generateCsrf()

  const team = teams.get(inc.teamId)
  const author = users.get(inc.authorId)

  const statusOptions = ['open', 'in_progress', 'resolved'].map((s) =>
    `<option value="${s}"${s === inc.status ? ' selected' : ''}>${escapeHtml(s.replace('_', ' '))}</option>`
  ).join('\n')

  const teamOptions = [...teams.values()].map((t) =>
    `<option value="${escapeHtml(t.id)}"${t.id === inc.teamId ? ' selected' : ''}>${escapeHtml(t.name)}</option>`
  ).join('\n')

  const comments = commentsByIncident.get(id) ?? []
  const commentsHtml = comments.map((c) => {
    const commentAuthor = users.get(c.authorId)
    return `<article>
      <header><strong>${commentAuthor ? escapeHtml(commentAuthor.displayName) : 'Unknown'}</strong> <small>${
      new Date(c.createdAt).toLocaleString()
    }</small></header>
      <p>${escapeHtml(c.content)}</p>
    </article>`
  }).join('\n')

  const events = eventsByIncident.get(id) ?? []
  const timelineHtml = events.map((e) => {
    const eventAuthor = users.get(e.actorId)
    let desc = ''
    switch (e.type) {
      case 'created':
        desc = `Created by ${eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'}`
        break
      case 'status_changed':
        desc = `Status changed from ${escapeHtml(String(e.data.from || 'unknown'))} to ${
          escapeHtml(String(e.data.to || 'unknown'))
        } by ${eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'}`
        break
      case 'commented':
        desc = `Comment added by ${eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'}`
        break
      case 'reassigned':
        desc = `Reassigned from ${escapeHtml(String(e.data.fromTeam || 'unknown'))} to ${
          escapeHtml(String(e.data.toTeam || 'unknown'))
        } by ${eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'}`
        break
      default:
        desc = `${escapeHtml(e.type)} by ${eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'}`
    }
    return `<li><small>${new Date(e.createdAt).toLocaleString()}</small> — ${desc}</li>`
  }).join('\n')

  const body = `<nav aria-label="breadcrumb">
    <ul>
      <li><a href="/incidents">Incidents</a></li>
      <li><a href="/incidents/${escapeHtml(id)}" aria-current="page">${escapeHtml(inc.title)}</a></li>
    </ul>
  </nav>

  <article>
    <header>
      <hgroup>
        <h1>${escapeHtml(inc.title)}</h1>
        <p>${escapeHtml(inc.severity)} · ${escapeHtml(inc.status.replace('_', ' '))} · ${
    team ? escapeHtml(team.name) : escapeHtml(inc.teamId)
  }</p>
      </hgroup>
    </header>
    <p>${escapeHtml(inc.description)}</p>
    <footer>
      <small>Opened by ${author ? escapeHtml(author.displayName) : 'Unknown'} on ${
    new Date(inc.createdAt).toLocaleString()
  }</small>
      <br />
      <a href="/incidents/${escapeHtml(id)}/audit" role="button" class="secondary outline">Audit trail</a>
    </footer>
  </article>

  <h2>Update Status</h2>
  <form method="post" action="/incidents/${escapeHtml(id)}/status">
    <input type="hidden" name="csrf_token" value="${csrfToken}" />
    <label for="status">Status</label>
    <select id="status" name="status">
      ${statusOptions}
    </select>
    <button type="submit">Update Status</button>
  </form>

  ${
    user.role === 'Manager'
      ? `<h2>Reassign Team</h2>
  <form method="post" action="/incidents/${escapeHtml(id)}/reassign">
    <input type="hidden" name="csrf_token" value="${csrfToken}" />
    <label for="teamId">Team</label>
    <select id="teamId" name="teamId">
      ${teamOptions}
    </select>
    <button type="submit">Reassign</button>
  </form>`
      : ''
  }

  <h2>Comments</h2>
  ${commentsHtml || '<p>No comments yet.</p>'}

  <article>
    <h3>Add Comment</h3>
    <form method="post" action="/incidents/${escapeHtml(id)}/comments">
      <input type="hidden" name="csrf_token" value="${csrfToken}" />
      <label for="content">Comment</label>
      <textarea id="content" name="content" rows="3" required></textarea>
      <button type="submit">Add Comment</button>
    </form>
  </article>

  <h2>Timeline</h2>
  <ul>
    ${timelineHtml || '<li>No activity recorded.</li>'}
  </ul>`

  reply.type('text/html').send(layout(`Incident: ${inc.title}`, body, flash, user.id, user))
})

app.post('/incidents/:id/status', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  const inc = incidents.get(id)
  if (!inc || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const { status, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect(`/incidents/${id}`)
  }
  if (!status || !['open', 'in_progress', 'resolved'].includes(status)) {
    setFlash(reply, 'error', 'Invalid status.')
    return reply.redirect(`/incidents/${id}`)
  }
  const previous = inc.status
  inc.status = status as Status
  inc.updatedAt = Date.now()
  addEvent(id, 'status_changed', { from: previous, to: status }, user.id)
  setFlash(reply, 'success', 'Status updated.')
  return reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/comments', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  const inc = incidents.get(id)
  if (!inc || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const { content, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect(`/incidents/${id}`)
  }
  if (!content) {
    setFlash(reply, 'error', 'Comment cannot be empty.')
    return reply.redirect(`/incidents/${id}`)
  }
  const comments = commentsByIncident.get(id) ?? []
  const comment: Comment = {
    id: `cmt_${id}_${comments.length}`,
    incidentId: id,
    authorId: user.id,
    content,
    createdAt: Date.now(),
  }
  comments.push(comment)
  commentsByIncident.set(id, comments)
  addEvent(id, 'commented', {}, user.id)
  setFlash(reply, 'success', 'Comment added.')
  return reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/reassign', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  const inc = incidents.get(id)
  if (!inc || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const { teamId, csrf_token } = request.body as Record<string, string>
  if (!csrf_token || !validateCsrf(csrf_token)) {
    setFlash(reply, 'error', 'Invalid form submission.')
    return reply.redirect(`/incidents/${id}`)
  }
  if (!teamId || !teams.has(teamId)) {
    setFlash(reply, 'error', 'Invalid team.')
    return reply.redirect(`/incidents/${id}`)
  }
  // Cross-team reassign requires Manager
  if (inc.teamId !== teamId && user.role !== 'Manager') {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const fromTeam = inc.teamId
  inc.teamId = teamId
  inc.updatedAt = Date.now()
  addEvent(id, 'reassigned', { fromTeam, toTeam: teamId }, user.id)
  setFlash(reply, 'success', 'Incident reassigned.')
  return reply.redirect(`/incidents/${id}`)
})

app.get('/incidents/:id/audit', async (request, reply) => {
  const user = getUser(request)
  if (!user) return reply.redirect('/login')
  const { id } = request.params as { id: string }
  const inc = incidents.get(id)
  if (!inc || !hasAccessToIncident(user, id)) {
    return reply.status(403).type('text/html').send(layout('Forbidden', forbiddenBody(), null, user.id, user))
  }
  const events = eventsByIncident.get(id) ?? []

  const items = events.map((e) => {
    const eventAuthor = users.get(e.actorId)
    const authorName = eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'
    const ts = new Date(e.createdAt).toLocaleString()
    switch (e.type) {
      case 'created':
        return `<li><strong>[created]</strong> ${ts} — ${authorName}: ${escapeHtml(String(e.data.title))} (${
          escapeHtml(String(e.data.severity))
        })</li>`
      case 'status_changed':
        return `<li><strong>[status changed]</strong> ${ts} — ${authorName}: ${escapeHtml(String(e.data.from))} → ${
          escapeHtml(String(e.data.to))
        }</li>`
      case 'commented':
        return `<li><strong>[commented]</strong> ${ts} — ${authorName}</li>`
      case 'reassigned':
        return `<li><strong>[reassigned]</strong> ${ts} — ${authorName}: ${escapeHtml(String(e.data.fromTeam))} → ${
          escapeHtml(String(e.data.toTeam))
        }</li>`
      default:
        return `<li><strong>[${escapeHtml(e.type)}]</strong> ${ts} — ${authorName}</li>`
    }
  }).join('\n')

  const body = `<nav aria-label="breadcrumb">
    <ul>
      <li><a href="/incidents">Incidents</a></li>
      <li><a href="/incidents/${escapeHtml(id)}">${escapeHtml(inc.title)}</a></li>
      <li><a href="/incidents/${escapeHtml(id)}/audit" aria-current="page">Audit trail</a></li>
    </ul>
  </nav>

  <h1>Audit Trail</h1>
  <p>${escapeHtml(inc.title)}</p>
  <ol>
    ${items}
  </ol>
  <a href="/incidents/${escapeHtml(id)}" role="button" class="secondary outline">Back to incident</a>`

  reply.type('text/html').send(layout(`Audit: ${inc.title}`, body, null, user.id, user))
})

// Manager Dashboard
app.get('/dashboard', { preHandler: [requireUser, requireManager] }, async (request, reply) => {
  const user = getUser(request)!
  const flash = getFlash(request)
  if (flash) clearFlash(reply)

  const allIncidents = [...incidents.values()]

  const openCount = allIncidents.filter((i) => i.status === 'open').length
  const inProgressCount = allIncidents.filter((i) => i.status === 'in_progress').length
  const resolvedCount = allIncidents.filter((i) => i.status === 'resolved').length
  const highCount = allIncidents.filter((i) => i.severity === 'high').length
  const mediumCount = allIncidents.filter((i) => i.severity === 'medium').length
  const lowCount = allIncidents.filter((i) => i.severity === 'low').length

  // Recent activity: latest 20 events across all incidents
  const allEvents: { event: ActivityEvent; incident: Incident }[] = []
  for (const inc of allIncidents) {
    const evts = eventsByIncident.get(inc.id) ?? []
    for (const e of evts) allEvents.push({ event: e, incident: inc })
  }
  allEvents.sort((a, b) => b.event.createdAt - a.event.createdAt)
  const recentEvents = allEvents.slice(0, 20)

  const activityHtml = recentEvents.map(({ event: e, incident: inc }) => {
    const eventAuthor = users.get(e.actorId)
    const authorName = eventAuthor ? escapeHtml(eventAuthor.displayName) : 'Unknown'
    let desc = ''
    switch (e.type) {
      case 'created':
        desc = `created ${escapeHtml(inc.title)}`
        break
      case 'status_changed':
        desc = `changed status of ${escapeHtml(inc.title)}: ${escapeHtml(String(e.data.from))} → ${
          escapeHtml(String(e.data.to))
        }`
        break
      case 'commented':
        desc = `commented on ${escapeHtml(inc.title)}`
        break
      case 'reassigned':
        desc = `reassigned ${escapeHtml(inc.title)}: ${escapeHtml(String(e.data.fromTeam))} → ${
          escapeHtml(String(e.data.toTeam))
        }`
        break
      default:
        desc = `${escapeHtml(e.type)} on ${escapeHtml(inc.title)}`
    }
    return `<li><small>${new Date(e.createdAt).toLocaleString()}</small> — <strong>${authorName}</strong> ${desc}</li>`
  }).join('\n')

  const body = `<hgroup>
    <h1>Dashboard</h1>
    <p>Cross-team aggregate overview</p>
  </hgroup>

  <div class="grid">
    <article>
      <header><strong>Open Incidents</strong></header>
      <h2>${openCount}</h2>
    </article>
    <article>
      <header><strong>In Progress</strong></header>
      <h2>${inProgressCount}</h2>
    </article>
    <article>
      <header><strong>Resolved</strong></header>
      <h2>${resolvedCount}</h2>
    </article>
  </div>

  <div class="grid">
    <article>
      <header><strong>High Severity</strong></header>
      <h2>${highCount}</h2>
    </article>
    <article>
      <header><strong>Medium Severity</strong></header>
      <h2>${mediumCount}</h2>
    </article>
    <article>
      <header><strong>Low Severity</strong></header>
      <h2>${lowCount}</h2>
    </article>
  </div>

  <article>
    <header><strong>Recent Activity</strong></header>
    <ul>
      ${activityHtml || '<li>No activity yet.</li>'}
    </ul>
  </article>`

  reply.type('text/html').send(layout('Dashboard', body, flash, user.id, user))
})

// 404
app.setNotFoundHandler(async (request, reply) => {
  const userId = getSessionUserId(request)
  const user = userId ? users.get(userId) ?? null : null
  reply.status(404).type('text/html').send(layout('Not Found', notFoundBody(), null, userId, user))
})

// ── Start ────────────────────────────────────────────────

await app.listen({ port: PORT, host: '0.0.0.0' })
