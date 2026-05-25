import Fastify from 'fastify'
import formbody from '@fastify/formbody'
import cookieModule from '@fastify/cookie'
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { type FastifyReply, type FastifyRequest } from 'fastify'

// ─── Helpers ────────────────────────────────────────────────────────────────────

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  let result = strings[0] ?? ''
  for (let i = 0; i < values.length; i++) {
    result += escapeHtml(String(values[i] ?? ''))
    result += strings[i + 1] ?? ''
  }
  return result
}

// ─── Password hashing (scrypt) ─────────────────────────────────────────────────

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex')
  const key = scryptSync(plain, salt, 64).toString('hex')
  return `${salt}:${key}`
}

function verifyPassword(plain: string, hash: string): boolean {
  const [salt, keyHex] = hash.split(':')
  const derived = scryptSync(plain, salt!, 64)
  return timingSafeEqual(derived, Buffer.from(keyHex!, 'hex'))
}

// ─── HMAC-signed cookies ────────────────────────────────────────────────────────

const hmacSecret = Deno.env.get('HMAC_SECRET') ?? 'fallback-secret-for-dev'

function signCookie(payload: string): string {
  const sig = createHmac('sha256', hmacSecret).update(payload).digest('hex')
  return `${payload}.${sig}`
}

function verifyCookie(signed: string): string | null {
  const idx = signed.lastIndexOf('.')
  if (idx === -1) return null
  const payload = signed.slice(0, idx)
  const sig = signed.slice(idx + 1)
  const expected = createHmac('sha256', hmacSecret).update(payload).digest('hex')
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  return payload
}

// ─── Layout ─────────────────────────────────────────────────────────────────────

function layout(page: {
  title: string
  body: string
  flashes?: FlashMessage[]
  navItems?: string
  csrfToken?: string
}): string {
  const flashes = page.flashes ?? []
  const flashHtml = flashes
    .map(
      (f) =>
        `<article data-flash="${f.type}" aria-live="${f.type === 'error' ? 'assertive' : 'polite'}"><strong>${
          f.type === 'error' ? 'Error' : 'Success'
        }:</strong> ${escapeHtml(f.message)}</article>`,
    )
    .join('\n')

  const navItems = page.navItems ?? ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(page.title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">
</head>
<body>
<header class="container">
  <nav>
    <ul>
      <li><strong>Incident Desk</strong></li>
    </ul>
    <ul>${navItems}</ul>
  </nav>
</header>
<main class="container">
  ${flashHtml}
  ${page.body}
</main>
<script src="/public/app.js" defer></script>
</body>
</html>`
}

function navFor(user: User | undefined, currentPage: string, csrfToken?: string): string {
  const items: string[] = []
  if (!user) {
    items.push(`<a href="/login"${currentPage === '/login' ? ' aria-current="page"' : ''}>Sign in</a>`)
    items.push(`<a href="/register"${currentPage === '/register' ? ' aria-current="page"' : ''}>Register</a>`)
  } else {
    items.push(`<a href="/incidents"${currentPage === '/incidents' ? ' aria-current="page"' : ''}>Incidents</a>`)
    if (user.role === 'Manager') {
      items.push(`<a href="/dashboard"${currentPage === '/dashboard' ? ' aria-current="page"' : ''}>Dashboard</a>`)
    }
    items.push(`<span>${escapeHtml(user.name)}</span>`)
    items.push(
      `<form method="post" action="/signout" style="display:inline"><input type="hidden" name="csrf_token" value="${
        csrfToken ?? ''
      }"><button type="submit">Sign out</button></form>`,
    )
  }
  return items.join('')
}

// ─── Flash messages ─────────────────────────────────────────────────────────────

interface FlashMessage {
  type: 'success' | 'error'
  message: string
}

function setFlash(reply: FastifyReply, flash: FlashMessage) {
  const value = JSON.stringify(flash)
  const signed = signCookie(value)
  reply.setCookie('flash', signed, { httpOnly: true, path: '/', maxAge: 10, sameSite: 'lax' })
}

function getFlash(reply: FastifyReply): FlashMessage | undefined {
  const raw = reply.request.cookies.flash
  if (!raw) return undefined
  const json = verifyCookie(raw)
  if (!json) return undefined
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  } finally {
    reply.clearCookie('flash', { path: '/' })
  }
}

// ─── CSRF tokens ────────────────────────────────────────────────────────────────

function generateCsrf(): string {
  return signCookie(randomBytes(32).toString('hex'))
}

function validateCsrf(body: Record<string, string | string[] | undefined>): boolean {
  const token = typeof body.csrf_token === 'string' ? body.csrf_token : undefined
  return typeof token === 'string' && verifyCookie(token) !== null
}

// ─── Types ──────────────────────────────────────────────────────────────────────

type Role = 'Agent' | 'Manager'

interface Team {
  id: string
  name: string
}

interface User {
  id: string
  name: string
  passwordHash: string
  teamId: string
  role: Role
}

const SEVERITIES = ['low', 'medium', 'high'] as const
type Severity = (typeof SEVERITIES)[number]

const STATUSES = ['open', 'in_progress', 'resolved'] as const
type Status = (typeof STATUSES)[number]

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
  type: 'created' | 'status_changed' | 'commented' | 'reassigned'
  userId: string
  detail: string
  createdAt: number
}

// ─── In-memory stores ───────────────────────────────────────────────────────────

const teams = new Map<string, Team>()
const users = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()

// ─── Seed data ──────────────────────────────────────────────────────────────────

function seed() {
  teams.set('Platform', { id: 'Platform', name: 'Platform' })
  teams.set('Infra', { id: 'Infra', name: 'Infra' })

  users.set('manager', {
    id: 'manager',
    name: 'manager',
    passwordHash: hashPassword('manager123'),
    teamId: 'Platform',
    role: 'Manager',
  })

  users.set('platform_agent', {
    id: 'platform_agent',
    name: 'platform_agent',
    passwordHash: hashPassword('agent123'),
    teamId: 'Platform',
    role: 'Agent',
  })

  users.set('infra_agent', {
    id: 'infra_agent',
    name: 'infra_agent',
    passwordHash: hashPassword('agent123'),
    teamId: 'Infra',
    role: 'Agent',
  })

  const platformIncident: Incident = {
    id: 'inc_platform_001',
    title: 'Platform API Latency Spike',
    description: 'API response times exceeding SLA thresholds on the Platform service.',
    severity: 'high',
    status: 'open',
    teamId: 'Platform',
    createdAt: Date.now() - 3600000,
  }
  incidents.set(platformIncident.id, platformIncident)
  eventsByIncident.set(platformIncident.id, [
    {
      id: 'evt_001',
      incidentId: platformIncident.id,
      type: 'created',
      userId: 'manager',
      detail: `Incident "${platformIncident.title}" created`,
      createdAt: platformIncident.createdAt,
    },
  ])
  commentsByIncident.set(platformIncident.id, [])

  const infraIncident: Incident = {
    id: 'inc_infra_001',
    title: 'Infra DB Replica Lagging',
    description: 'Database replica is falling behind primary writes.',
    severity: 'medium',
    status: 'in_progress',
    teamId: 'Infra',
    createdAt: Date.now() - 7200000,
  }
  incidents.set(infraIncident.id, infraIncident)
  eventsByIncident.set(infraIncident.id, [
    {
      id: 'evt_002',
      incidentId: infraIncident.id,
      type: 'created',
      userId: 'manager',
      detail: `Incident "${infraIncident.title}" created`,
      createdAt: infraIncident.createdAt,
    },
  ])
  commentsByIncident.set(infraIncident.id, [])
}

// ─── Auth helpers ───────────────────────────────────────────────────────────────

function getUser(request: FastifyRequest): User | undefined {
  const raw = request.cookies?.session
  if (!raw) return undefined
  const userId = verifyCookie(raw)
  if (!userId) return undefined
  return users.get(userId)
}

function requireUser(reply: FastifyReply, user: User | undefined, fallback: string): boolean {
  if (!user) {
    reply.redirect(fallback)
    return false
  }
  return true
}

function requireAgent(user: User, reply: FastifyReply, incident: Incident): boolean {
  if (user.role === 'Manager') return true
  if (user.teamId !== incident.teamId) {
    const csrf = generateCsrf()
    reply.code(403).type('text/html').send(
      layout({
        title: 'Forbidden',
        body:
          `<article><header><h2>403 Forbidden</h2></header><p>You do not have permission to access this incident.</p><footer><a href="/incidents" role="button">Back to incidents</a></footer></article>`,
        navItems: navFor(user, '', csrf),
      }),
    )
    return false
  }
  return true
}

function requireManager(reply: FastifyReply, user: User | undefined): boolean {
  if (!user || user.role !== 'Manager') {
    const csrf = generateCsrf()
    reply.code(403).type('text/html').send(
      layout({
        title: 'Forbidden',
        body:
          `<article><header><h2>403 Forbidden</h2></header><p>Managers only.</p><footer><a href="/incidents" role="button">Back to incidents</a></footer></article>`,
        navItems: navFor(user, '', csrf),
      }),
    )
    return false
  }
  return true
}

// ─── Body helper ────────────────────────────────────────────────────────────────

function getBody(request: FastifyRequest): Record<string, string> {
  const raw = request.body as unknown
  if (typeof raw === 'string') {
    const result: Record<string, string> = {}
    for (const pair of raw.split('&')) {
      const eq = pair.indexOf('=')
      if (eq === -1) continue
      const key = decodeURIComponent(pair.slice(0, eq))
      const value = decodeURIComponent(pair.slice(eq + 1))
      result[key] = value
    }
    return result
  }
  if (raw && typeof raw === 'object') {
    const result: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) {
      result[k] = Array.isArray(v) ? v.join('') : String(v ?? '')
    }
    return result
  }
  return {}
}

// ─── ID generation ──────────────────────────────────────────────────────────────

let idCounter = 0
function genId(prefix: string): string {
  idCounter++
  return `${prefix}_${idCounter}_${Date.now()}`
}

// ─── Event rendering helper ─────────────────────────────────────────────────────

function renderEvent(e: ActivityEvent, includeTitle?: (incidentId: string) => string): string {
  let label = e.type.replaceAll('_', ' ')
  let text = e.detail
  if (includeTitle) {
    const title = includeTitle(e.incidentId)
    if (title) text = `${title} — ${e.detail}`
  }
  return `<li><strong>[${escapeHtml(label)}]</strong> ${escapeHtml(text)} — <em>${
    escapeHtml(
      e.userId,
    )
  }</em> <small>${new Date(e.createdAt).toISOString()}</small></li>`
}

// ─── Server ─────────────────────────────────────────────────────────────────────

const app = Fastify({ logger: false })

app.register(formbody)
app.register(cookieModule, { secret: hmacSecret })

app.get('/health', async () => `OK ${Date.now()}`)

// ─── Static assets ──────────────────────────────────────────────────────────────

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

app.get('/public/*', async (request, reply) => {
  const filePath = (request.params as Record<string, string>)['*']
  const fullPath = `${import.meta.dirname}/public/${filePath}`
  try {
    const content = await Deno.readTextFile(fullPath)
    const ext = fullPath.slice(fullPath.lastIndexOf('.'))
    const mime = MIME_TYPES[ext] ?? 'text/plain'
    reply.type(mime).send(content)
  } catch {
    reply.code(404).send('Not found')
  }
})

// ─── Auth routes ────────────────────────────────────────────────────────────────

app.get('/login', async (request, reply) => {
  const user = getUser(request)
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const flash = getFlash(reply)
  const csrf = generateCsrf()
  reply.type('text/html').send(
    layout({
      title: 'Sign in',
      body: `<article><header><h2>Sign in</h2></header><form method="post" action="/login">
        <label for="username">Username</label>
        <input id="username" name="username" required autocomplete="username">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" required autocomplete="current-password">
        <input type="hidden" name="csrf_token" value="${csrf}">
        <button type="submit">Sign in</button>
      </form></article>`,
      flashes: flash ? [flash] : [],
      navItems: navFor(undefined, '/login'),
    }),
  )
})

app.post('/login', async (request, reply) => {
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  const user = users.get(body.username)
  if (!user || !verifyPassword(body.password, user.passwordHash)) {
    setFlash(reply, { type: 'error', message: 'Invalid username or password' })
    reply.redirect('/login')
    return
  }
  reply.setCookie('session', signCookie(user.id), { httpOnly: true, path: '/', maxAge: 86400, sameSite: 'lax' })
  reply.redirect('/incidents')
})

app.get('/register', async (request, reply) => {
  const user = getUser(request)
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const flash = getFlash(reply)
  const csrf = generateCsrf()
  const teamOptions = Array.from(teams.values())
    .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
    .join('')
  reply.type('text/html').send(
    layout({
      title: 'Register',
      body: `<article><header><h2>Register</h2></header><form method="post" action="/register">
        <label for="name">Name</label>
        <input id="name" name="name" required>
        <label for="username">Username</label>
        <input id="username" name="username" required>
        <label for="password">Password</label>
        <input id="password" name="password" type="password" required>
        <label for="teamId">Team</label>
        <select id="teamId" name="teamId" required>
          <option value="" disabled selected>Select team…</option>
          ${teamOptions}
        </select>
        <input type="hidden" name="csrf_token" value="${csrf}">
        <button type="submit">Register</button>
      </form></article>`,
      flashes: flash ? [flash] : [],
    }),
  )
})

app.post('/register', async (request, reply) => {
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  if (!body.name || !body.username || !body.password || !body.teamId) {
    setFlash(reply, { type: 'error', message: 'All fields are required' })
    reply.redirect('/register')
    return
  }
  if (users.has(body.username)) {
    setFlash(reply, { type: 'error', message: 'Username already exists' })
    reply.redirect('/register')
    return
  }
  const team = teams.get(body.teamId)
  if (!team) {
    setFlash(reply, { type: 'error', message: 'Invalid team' })
    reply.redirect('/register')
    return
  }
  users.set(body.username, {
    id: body.username,
    name: body.name,
    passwordHash: hashPassword(body.password),
    teamId: body.teamId,
    role: 'Agent',
  })
  setFlash(reply, { type: 'success', message: 'Registration successful, please sign in' })
  reply.redirect('/login')
})

app.post('/signout', async (request, reply) => {
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  reply.clearCookie('session', { path: '/' })
  reply.redirect('/login')
})

// ─── Incident list ──────────────────────────────────────────────────────────────

app.get('/incidents', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const flash = getFlash(reply)
  const csrf = generateCsrf()
  const query = (request.query as Record<string, string | undefined>) || {}
  const q = query.q ?? ''
  const filterSeverity = query.severity ?? ''
  const filterStatus = query.status ?? ''

  let all = Array.from(incidents.values())
  if (user.role === 'Agent') {
    all = all.filter((i) => i.teamId === user.teamId)
  }
  if (filterSeverity) all = all.filter((i) => i.severity === filterSeverity)
  if (filterStatus) all = all.filter((i) => i.status === filterStatus)
  if (q) {
    const lower = q.toLowerCase()
    all = all.filter((i) => i.title.toLowerCase().includes(lower) || i.description.toLowerCase().includes(lower))
  }

  const rows = all
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(
      (i) => `
      <tr>
        <td><a href="/incidents/${escapeHtml(i.id)}">${escapeHtml(i.title)}</a></td>
        <td>${escapeHtml(i.severity)}</td>
        <td>${escapeHtml(i.status)}</td>
        <td>${escapeHtml(i.teamId)}</td>
      </tr>`,
    )
    .join('')

  const severityOptions = ['']
    .concat([...SEVERITIES])
    .map((s) => s ? `<option value="${s}">${s}</option>` : `<option value="">All severities</option>`)
    .join('')
  const statusOptions = ['']
    .concat([...STATUSES])
    .map((s) =>
      s ? `<option value="${s}">${s.replaceAll('_', ' ')}</option>` : `<option value="">All statuses</option>`
    )
    .join('')

  const body = `
    <hgroup><h1>Incidents</h1></hgroup>
    <form method="get" action="/incidents" role="search">
      <div role="group">
        <input id="search-input" type="search" name="q" placeholder="Search incidents" value="${
    escapeHtml(
      q,
    )
  }" aria-label="Search incidents">
        <select name="severity">${severityOptions}</select>
        <select name="status">${statusOptions}</select>
        <button type="submit">Filter</button>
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
        <tbody>${rows || '<tr><td colspan="4">No incidents found</td></tr>'}</tbody>
      </table>
    </figure>
    <a href="/incidents/new" role="button">New incident</a>`

  reply.type('text/html').send(
    layout({
      title: 'Incidents',
      body,
      flashes: flash ? [flash] : [],
      navItems: navFor(user, '/incidents', csrf),
    }),
  )
})

// ─── New incident form ──────────────────────────────────────────────────────────

app.get('/incidents/new', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const csrf = generateCsrf()
  const teamOptions = Array.from(teams.values())
    .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
    .join('')

  reply.type('text/html').send(
    layout({
      title: 'New Incident',
      body: `<article><header><h2>New Incident</h2></header><form method="post" action="/incidents">
        <label for="title">Title</label>
        <input id="title" name="title" required placeholder="API latency spike">
        <label for="severity">Severity</label>
        <select id="severity" name="severity" required>
          <option value="" disabled selected>Select severity…</option>
          <option value="low">low</option>
          <option value="medium">medium</option>
          <option value="high">high</option>
        </select>
        ${
        user.role === 'Manager'
          ? `<label for="teamId">Team</label>
        <select id="teamId" name="teamId" required>
          <option value="" disabled selected>Select team…</option>
          ${teamOptions}
        </select>`
          : `<input type="hidden" name="teamId" value="${escapeHtml(user.teamId)}">`
      }
        <label for="description">Description</label>
        <textarea id="description" name="description" rows="5"></textarea>
        <input type="hidden" name="csrf_token" value="${csrf}">
        <button type="submit">Create Incident</button>
      </form></article>`,
      navItems: navFor(user, '', csrf),
    }),
  )
})

// ─── Create incident ────────────────────────────────────────────────────────────

app.post('/incidents', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  if (!body.title || !body.severity || !body.description || !body.teamId) {
    reply.code(400).type('text/html').send(layout({
      title: 'Bad Request',
      body: `<article><header><h2>400 Bad Request</h2></header><p>All fields required.</p></article>`,
    }))
    return
  }
  const team = teams.get(body.teamId)
  if (!team) {
    reply.code(400).type('text/html').send(layout({ title: 'Bad Request', body: '<p>Invalid team</p>' }))
    return
  }
  const now = Date.now()
  const incident: Incident = {
    id: genId('inc'),
    title: body.title,
    description: body.description,
    severity: body.severity as Severity,
    status: 'open',
    teamId: body.teamId,
    createdAt: now,
  }
  incidents.set(incident.id, incident)
  eventsByIncident.set(incident.id, [
    {
      id: genId('evt'),
      incidentId: incident.id,
      type: 'created',
      userId: user.id,
      detail: `Incident "${incident.title}" created`,
      createdAt: now,
    },
  ])
  commentsByIncident.set(incident.id, [])
  reply.redirect(`/incidents/${incident.id}`)
})

// ─── Incident detail ────────────────────────────────────────────────────────────

app.get('/incidents/:id', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const incident = incidents.get((request.params as Record<string, string>).id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({
      title: 'Not Found',
      body: `<article><header><h2>404 Not Found</h2></header><p>Incident not found.</p></article>`,
      navItems: navFor(user, '', generateCsrf()),
    }))
    return
  }
  if (!requireAgent(user, reply, incident)) return
  const flash = getFlash(reply)
  const csrf = generateCsrf()

  const events = (eventsByIncident.get(incident.id) ?? []).sort((a, b) => a.createdAt - b.createdAt)
  const comments = (commentsByIncident.get(incident.id) ?? []).sort((a, b) => a.createdAt - b.createdAt)

  const eventsHtml = events
    .map(
      (e) =>
        `<li><strong>[${escapeHtml(e.type.replaceAll('_', ' '))}]</strong> ${escapeHtml(e.detail)} — <em>${
          escapeHtml(
            e.userId,
          )
        }</em> <small>${new Date(e.createdAt).toISOString()}</small></li>`,
    )
    .join('')

  const commentsHtml = comments
    .map(
      (c) =>
        `<article><header><strong>${escapeHtml(c.authorId)}</strong> <small>${
          new Date(
            c.createdAt,
          ).toISOString()
        }</small></header><p>${escapeHtml(c.content)}</p></article>`,
    )
    .join('')

  const body = `
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li><a href="/incidents/${escapeHtml(incident.id)}" aria-current="page">${escapeHtml(incident.title)}</a></li>
      </ul>
    </nav>
    <article>
      <header>
        <hgroup>
          <h2>${escapeHtml(incident.title)}</h2>
          <p>${escapeHtml(incident.severity)} · ${escapeHtml(incident.status.replaceAll('_', ' '))} · ${
    escapeHtml(
      incident.teamId,
    )
  }</p>
        </hgroup>
      </header>
      <p>${escapeHtml(incident.description)}</p>
      <footer>
        <form method="post" action="/incidents/${escapeHtml(incident.id)}/status">
          <label for="status">Change status</label>
          <div role="group">
            <select id="status" name="status" required>
              ${
    STATUSES.map((s) =>
      `<option value="${s}"${s === incident.status ? ' selected' : ''}>${s.replaceAll('_', ' ')}</option>`
    ).join('')
  }
            </select>
            <input type="hidden" name="csrf_token" value="${csrf}">
            <button type="submit">Update</button>
          </div>
        </form>
      </footer>
    </article>
    <details open>
      <summary>Timeline</summary>
      <ol>${eventsHtml || '<li>No events yet</li>'}</ol>
    </details>
    <details open>
      <summary>Comments</summary>
      <form method="post" action="/incidents/${escapeHtml(incident.id)}/comments">
        <label for="content">Add a comment</label>
        <textarea id="content" name="content" rows="3" required></textarea>
        <input type="hidden" name="csrf_token" value="${csrf}">
        <button type="submit">Comment</button>
      </form>
      ${commentsHtml || '<p><em>No comments yet</em></p>'}
    </details>
    ${
    user.role === 'Manager'
      ? `
    <details>
      <summary>Reassign incident</summary>
      <form method="post" action="/incidents/${escapeHtml(incident.id)}/reassign">
        <label for="teamId">Assign to team</label>
        <select id="teamId" name="teamId" required>
          ${
        Array.from(teams.values())
          .map(
            (t) =>
              `<option value="${escapeHtml(t.id)}"${t.id === incident.teamId ? ' selected' : ''}>${
                escapeHtml(
                  t.name,
                )
              }</option>`,
          )
          .join('')
      }
        </select>
        <input type="hidden" name="csrf_token" value="${csrf}">
        <button type="submit">Reassign</button>
      </form>
    </details>`
      : ''
  }
    <a href="/incidents/${escapeHtml(incident.id)}/audit" role="button" class="secondary outline">View full audit</a>
  `

  reply.type('text/html').send(
    layout({
      title: incident.title,
      body,
      flashes: flash ? [flash] : [],
      navItems: navFor(user, '', csrf),
    }),
  )
})

// ─── Change status ──────────────────────────────────────────────────────────────

app.post('/incidents/:id/status', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const incident = incidents.get((request.params as Record<string, string>).id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({
      title: 'Not Found',
      body: `<article><header><h2>404 Not Found</h2></header><p>Incident not found.</p></article>`,
      navItems: navFor(user, '', generateCsrf()),
    }))
    return
  }
  if (!requireAgent(user, reply, incident)) return
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  if (!STATUSES.includes(body.status as Status)) {
    reply.code(400).send('Invalid status')
    return
  }
  const oldStatus = incident.status
  incident.status = body.status as Status
  eventsByIncident.get(incident.id)?.push({
    id: genId('evt'),
    incidentId: incident.id,
    type: 'status_changed',
    userId: user.id,
    detail: `Status changed from "${oldStatus}" to "${incident.status}"`,
    createdAt: Date.now(),
  })
  setFlash(reply, { type: 'success', message: 'Status updated' })
  reply.redirect(`/incidents/${incident.id}`)
})

// ─── Add comment ────────────────────────────────────────────────────────────────

app.post('/incidents/:id/comments', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const incident = incidents.get((request.params as Record<string, string>).id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({
      title: 'Not Found',
      body: `<article><header><h2>404 Not Found</h2></header><p>Incident not found.</p></article>`,
      navItems: navFor(user, '', generateCsrf()),
    }))
    return
  }
  if (!requireAgent(user, reply, incident)) return
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  commentsByIncident.get(incident.id)?.push({
    id: genId('cmnt'),
    incidentId: incident.id,
    authorId: user.id,
    content: body.content,
    createdAt: Date.now(),
  })
  eventsByIncident.get(incident.id)?.push({
    id: genId('evt'),
    incidentId: incident.id,
    type: 'commented',
    userId: user.id,
    detail: `Comment added to "${incident.title}"`,
    createdAt: Date.now(),
  })
  setFlash(reply, { type: 'success', message: 'Comment added' })
  reply.redirect(`/incidents/${incident.id}`)
})

// ─── Reassign incident ──────────────────────────────────────────────────────────

app.post('/incidents/:id/reassign', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const incident = incidents.get((request.params as Record<string, string>).id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({
      title: 'Not Found',
      body: `<article><header><h2>404 Not Found</h2></header><p>Incident not found.</p></article>`,
      navItems: navFor(user, '', generateCsrf()),
    }))
    return
  }
  if (!requireManager(reply, user)) return
  const body = getBody(request)
  if (!validateCsrf(body)) {
    reply.code(403).type('text/html').send(layout({
      title: 'Forbidden',
      body: `<article><header><h2>403 Forbidden</h2></header><p>Invalid CSRF token.</p></article>`,
    }))
    return
  }
  if (body.teamId === incident.teamId) {
    reply.redirect(`/incidents/${incident.id}`)
    return
  }
  if (!teams.get(body.teamId)) {
    reply.code(400).send('Invalid team')
    return
  }
  const fromTeam = incident.teamId
  incident.teamId = body.teamId
  eventsByIncident.get(incident.id)?.push({
    id: genId('evt'),
    incidentId: incident.id,
    type: 'reassigned',
    userId: user.id,
    detail: `Reassigned from "${fromTeam}" to "${incident.teamId}"`,
    createdAt: Date.now(),
  })
  setFlash(reply, { type: 'success', message: 'Incident reassigned' })
  reply.redirect(`/incidents/${incident.id}`)
})

// ─── Audit view ─────────────────────────────────────────────────────────────────

app.get('/incidents/:id/audit', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  const incident = incidents.get((request.params as Record<string, string>).id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({
      title: 'Not Found',
      body: `<article><header><h2>404 Not Found</h2></header><p>Incident not found.</p></article>`,
      navItems: navFor(user, '', generateCsrf()),
    }))
    return
  }
  if (!requireAgent(user, reply, incident)) return
  const events = (eventsByIncident.get(incident.id) ?? []).sort((a, b) => a.createdAt - b.createdAt)

  const eventsHtml = events
    .map(
      (e) =>
        `<pre style="white-space:pre-wrap;word-break:break-all">${
          escapeHtml(
            new Date(e.createdAt).toISOString(),
          )
        } [${escapeHtml(e.type.replaceAll('_', ' '))}] user=${escapeHtml(e.userId)} ${escapeHtml(e.detail)}</pre>`,
    )
    .join('')

  const body = `
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li><a href="/incidents/${escapeHtml(incident.id)}">${escapeHtml(incident.title)}</a></li>
        <li><a href="/incidents/${escapeHtml(incident.id)}/audit" aria-current="page">Audit</a></li>
      </ul>
    </nav>
    <article>
      <header><h2>Audit: ${escapeHtml(incident.title)}</h2></header>
      <p>${escapeHtml(incident.severity)} · ${escapeHtml(incident.status.replaceAll('_', ' '))} · ${
    escapeHtml(
      incident.teamId,
    )
  }</p>
    </article>
    <h3>Activity Timeline</h3>
    ${eventsHtml || '<p>No events</p>'}
    <a href="/incidents/${escapeHtml(incident.id)}" role="button" class="secondary outline">Back</a>
  `

  reply.type('text/html').send(
    layout({
      title: `Audit: ${incident.title}`,
      body,
      navItems: navFor(user, '', generateCsrf()),
    }),
  )
})

// ─── Manager dashboard ──────────────────────────────────────────────────────────

app.get('/dashboard', async (request, reply) => {
  const user = getUser(request)
  if (!requireUser(reply, user, '/login')) return
  if (!requireManager(reply, user)) return
  const allIncidents = Array.from(incidents.values())
  const statusCounts: Record<string, number> = { open: 0, in_progress: 0, resolved: 0 }
  for (const inc of allIncidents) {
    statusCounts[inc.status] = (statusCounts[inc.status] || 0) + 1
  }
  const getIncidentTitle = (id: string) => incidents.get(id)?.title
  const allEvents = Array.from(eventsByIncident.values())
    .flat()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20)
  const eventsHtml = allEvents.map((e) => renderEvent(e, getIncidentTitle)).join('')

  const body = `
    <hgroup>
      <h1>Manager Dashboard</h1>
      <p>Cross-team overview</p>
    </hgroup>
    <div class="grid">
      <article>
        <header><h2>Open Incidents</h2></header>
        <p style="font-size:2rem;font-weight:bold">${statusCounts.open}</p>
      </article>
      <article>
        <header><h2>In Progress</h2></header>
        <p style="font-size:2rem;font-weight:bold">${statusCounts.in_progress}</p>
      </article>
      <article>
        <header><h2>Resolved</h2></header>
        <p style="font-size:2rem;font-weight:bold">${statusCounts.resolved}</p>
      </article>
    </div>
    <details open>
      <summary>Recent Activity</summary>
      <ol>${eventsHtml || '<li>No activity yet</li>'}</ol>
    </details>
  `

  reply.type('text/html').send(
    layout({
      title: 'Dashboard',
      body,
      navItems: navFor(user, '/dashboard', generateCsrf()),
    }),
  )
})

// ─── Start ─────────────────────────────────────────────────────────────────────

seed()

const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
