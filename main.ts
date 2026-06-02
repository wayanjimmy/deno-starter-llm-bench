import Fastify from 'fastify'
import formbody from '@fastify/formbody'
import cookie from '@fastify/cookie'
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const app = Fastify({ logger: false })
app.register(formbody)
app.register(cookie)

const HMAC_SECRET = Deno.env.get('HMAC_SECRET') || 'dev-secret-change-me'

type Role = 'Agent' | 'Manager'
type Severity = 'low' | 'medium' | 'high'
type Status = 'open' | 'in_progress' | 'resolved'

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
  createdById: string
  createdAt: number
}

interface Comment {
  id: string
  incidentId: string
  authorId: string
  content: string
  createdAt: number
}

type ActivityEventType = 'created' | 'status_changed' | 'reassigned' | 'commented'

interface ActivityEvent {
  id: string
  incidentId: string
  type: ActivityEventType
  actorId: string
  detail: string
  createdAt: number
}

interface FlashData {
  type: 'success' | 'error'
  message: string
}

const teams = new Map<string, Team>()
const users = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()

function escapeHtml(value: unknown): string {
  const s = String(value ?? '')
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function html(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((result, str, i) => {
    return result + str + (i < values.length ? escapeHtml(values[i]) : '')
  }, '')
}

function rawHtml(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((result, str, i) => {
    return result + str + (i < values.length ? String(values[i] ?? '') : '')
  }, '')
}

function layout({ title, body, user }: { title: string; body: string; user?: User | null }): string {
  const navItems = user
    ? rawHtml`<li><a href="/incidents">Incidents</a></li>
      ${user.role === 'Manager' ? rawHtml`<li><a href="/dashboard">Dashboard</a></li>` : ''}
      <li>
        <form action="/signout" method="post" style="margin:0;display:inline">
          <input type="hidden" name="csrf_token" value="${csrfToken(user.id)}" />
          <button type="submit" class="secondary outline" style="margin:0">Sign out (${
      escapeHtml(user.username)
    })</button>
        </form>
      </li>`
    : rawHtml`<li><a href="/login">Sign in</a></li>`
  return rawHtml`<!doctype html>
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
      <ul><li><strong>Incident Desk</strong></li></ul>
      <ul>${navItems}</ul>
    </nav>
  </header>
  <main class="container">
    ${body}
  </main>
  <script src="/public/app.js" defer></script>
</body>
</html>`
}

function signCookie(value: string): string {
  const sig = createHmac('sha256', HMAC_SECRET).update(value).digest('hex')
  return `${value}.${sig}`
}

function verifyCookie(signed: string): string | null {
  const dotIndex = signed.lastIndexOf('.')
  if (dotIndex === -1) return null
  const value = signed.slice(0, dotIndex)
  const sig = signed.slice(dotIndex + 1)
  const expected = createHmac('sha256', HMAC_SECRET).update(value).digest('hex')
  try {
    if (timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return value
  } catch {
    return null
  }
  return null
}

function csrfToken(userId: string): string {
  return signCookie(`csrf:${userId}`)
}

function verifyCsrf(token: string, userId: string): boolean {
  const payload = verifyCookie(token)
  return payload === `csrf:${userId}`
}

async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, 64, (err, key) => {
      if (err) return reject(err)
      resolve(`${salt}:${key.toString('hex')}`)
    })
  })
}

async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [salt, hashHex] = stored.split(':')
  return new Promise((resolve, reject) => {
    scrypt(plain, salt!, 64, (err, key) => {
      if (err) return reject(err)
      try {
        resolve(timingSafeEqual(Buffer.from(key.toString('hex')), Buffer.from(hashHex!)))
      } catch {
        resolve(false)
      }
    })
  })
}

function setFlash(reply: typeof app.reply.constructor.prototype, flash: FlashData) {
  const payload = signCookie(`${flash.type}:${flash.message}`)
  reply.setCookie('flash', payload, { path: '/', httpOnly: true, maxAge: 60 })
}

function getFlash(req: { cookies: Record<string, string | undefined> }): FlashData | null {
  const raw = req.cookies['flash']
  if (!raw) return null
  const payload = verifyCookie(raw)
  if (!payload) return null
  const colonIndex = payload.indexOf(':')
  if (colonIndex === -1) return null
  return { type: payload.slice(0, colonIndex) as 'success' | 'error', message: payload.slice(colonIndex + 1) }
}

function clearFlash(reply: { clearCookie: (name: string, opts?: Record<string, unknown>) => void }) {
  reply.clearCookie('flash', { path: '/' })
}

function renderFlash(flash: FlashData | null): string {
  if (!flash) return ''
  const ariaLive = flash.type === 'error' ? 'assertive' : 'polite'
  const label = flash.type === 'success' ? 'Success' : 'Error'
  return rawHtml`<article aria-live="${ariaLive}">
    <strong>${label}:</strong> ${escapeHtml(flash.message)}
  </article>`
}

function getSessionUser(req: { cookies: Record<string, string | undefined> }): User | null {
  const raw = req.cookies['session']
  if (!raw) return null
  const payload = verifyCookie(raw)
  if (!payload) return null
  const userId = payload.replace('uid:', '')
  return users.get(userId) ?? null
}

function generateId(): string {
  return crypto.randomUUID().slice(0, 8)
}

function requireUser(
  req: { cookies: Record<string, string | undefined> },
  reply: { redirect: (url: string) => void },
): User | null {
  const user = getSessionUser(req)
  if (!user) {
    reply.redirect('/login')
    return null
  }
  return user
}

function requireAgentOfTeam(user: User, incident: Incident): boolean {
  if (user.role === 'Manager') return true
  return user.teamId === incident.teamId
}

function requireManager(user: User): boolean {
  return user.role === 'Manager'
}

async function seed() {
  const platformTeam: Team = { id: 'platform', name: 'Platform' }
  const infraTeam: Team = { id: 'infra', name: 'Infra' }
  teams.set(platformTeam.id, platformTeam)
  teams.set(infraTeam.id, infraTeam)

  const managerUser: User = {
    id: 'manager',
    username: 'manager',
    passwordHash: await hashPassword('manager123'),
    teamId: 'platform',
    role: 'Manager',
  }
  const platformAgent: User = {
    id: 'platform_agent',
    username: 'platform_agent',
    passwordHash: await hashPassword('agent123'),
    teamId: 'platform',
    role: 'Agent',
  }
  const infraAgent: User = {
    id: 'infra_agent',
    username: 'infra_agent',
    passwordHash: await hashPassword('agent123'),
    teamId: 'infra',
    role: 'Agent',
  }
  users.set(managerUser.id, managerUser)
  users.set(platformAgent.id, platformAgent)
  users.set(infraAgent.id, infraAgent)
}

app.get('/health', async () => `OK ${Date.now()}`)

app.get('/public/*', async (req, reply) => {
  const path = (req as { params: Record<string, string> }).params['*']
  const filePath = `public/${path}`
  try {
    const data = await Deno.readTextFile(filePath)
    const ext = path.split('.').pop() ?? ''
    const contentTypes: Record<string, string> = {
      js: 'application/javascript',
      css: 'text/css',
      html: 'text/html',
      json: 'application/json',
      png: 'image/png',
      jpg: 'image/jpeg',
      svg: 'image/svg+xml',
    }
    reply.type(contentTypes[ext] ?? 'application/octet-stream').send(data)
  } catch {
    reply.code(404).send('Not found')
  }
})

app.get('/', async (_req, reply) => {
  const user = getSessionUser(_req as unknown as { cookies: Record<string, string | undefined> })
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const body = rawHtml`
    <hgroup>
      <h1>Incident Desk</h1>
      <p>Track ownership, severity, status, and response history.</p>
    </hgroup>
    <a href="/login" role="button">Sign in</a>`
  reply.type('text/html').send(layout({ title: 'Incident Desk', body }))
})

app.get('/register', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const teamOptions = [...teams.values()]
    .map((t) => rawHtml`<option value="${t.id}">${escapeHtml(t.name)}</option>`)
    .join('\n')
  const body = rawHtml`
    <hgroup>
      <h1>Register</h1>
      <p>Create a new account.</p>
    </hgroup>
    <form method="post" action="/register">
      <label for="username">Username</label>
      <input id="username" name="username" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required />
      <label for="teamId">Team</label>
      <select id="teamId" name="teamId" required>
        ${teamOptions}
      </select>
      <button type="submit">Register</button>
    </form>`
  reply.type('text/html').send(layout({ title: 'Register', body }))
})

app.post('/register', async (req, reply) => {
  const { username, password, teamId } = (req as { body: Record<string, string> }).body
  if (!username || !password || !teamId) {
    setFlash(reply, { type: 'error', message: 'All fields are required.' })
    reply.redirect('/register')
    return
  }
  if (!teams.has(teamId)) {
    setFlash(reply, { type: 'error', message: 'Invalid team.' })
    reply.redirect('/register')
    return
  }
  for (const u of users.values()) {
    if (u.username === username) {
      setFlash(reply, { type: 'error', message: 'Username already taken.' })
      reply.redirect('/register')
      return
    }
  }
  const id = generateId()
  const user: User = { id, username, passwordHash: await hashPassword(password), teamId, role: 'Agent' }
  users.set(id, user)
  setFlash(reply, { type: 'success', message: 'Account created. Please sign in.' })
  reply.redirect('/login')
})

app.get('/login', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (user) {
    reply.redirect('/incidents')
    return
  }
  const flash = getFlash(req as unknown as { cookies: Record<string, string | undefined> })
  clearFlash(reply)
  const body = rawHtml`
    ${renderFlash(flash)}
    <hgroup>
      <h1>Sign in</h1>
      <p>Enter your credentials.</p>
    </hgroup>
    <form method="post" action="/login">
      <label for="username">Username</label>
      <input id="username" name="username" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required />
      <button type="submit">Sign in</button>
    </form>
    <p>Need an account? <a href="/register">Register</a></p>`
  reply.type('text/html').send(layout({ title: 'Sign in', body }))
})

app.post('/login', async (req, reply) => {
  const { username, password } = (req as { body: Record<string, string> }).body
  let foundUser: User | null = null
  for (const u of users.values()) {
    if (u.username === username) {
      foundUser = u
      break
    }
  }
  if (!foundUser || !(await verifyPassword(password, foundUser.passwordHash))) {
    setFlash(reply, { type: 'error', message: 'Invalid username or password.' })
    reply.redirect('/login')
    return
  }
  const sessionValue = signCookie(`uid:${foundUser.id}`)
  reply.setCookie('session', sessionValue, { path: '/', httpOnly: true, maxAge: 86400 })
  reply.redirect('/incidents')
})

app.post('/signout', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (user) {
    const csrf = (req as { body: Record<string, string> }).body?.csrf_token
    if (!csrf || !verifyCsrf(csrf, user.id)) {
      reply.code(403).type('text/html').send(
        layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Invalid or missing CSRF token.</p>' }),
      )
      return
    }
  }
  reply.clearCookie('session', { path: '/' })
  reply.redirect('/login')
})

app.get('/incidents', async (req, reply) => {
  const user = requireUser(req as unknown as { cookies: Record<string, string | undefined> }, reply)
  if (!user) return
  const flash = getFlash(req as unknown as { cookies: Record<string, string | undefined> })
  clearFlash(reply)
  const query = (req as { query: Record<string, string | undefined> }).query
  const searchQ = query?.q ?? ''
  const filterSeverity = query?.severity ?? ''
  const filterStatus = query?.status ?? ''

  let visibleIncidents = [...incidents.values()]
  if (user.role === 'Agent') {
    visibleIncidents = visibleIncidents.filter((i) => i.teamId === user.teamId)
  }

  if (searchQ) {
    const lower = searchQ.toLowerCase()
    visibleIncidents = visibleIncidents.filter(
      (i) => i.title.toLowerCase().includes(lower) || i.description.toLowerCase().includes(lower),
    )
  }
  if (filterSeverity) {
    visibleIncidents = visibleIncidents.filter((i) => i.severity === filterSeverity)
  }
  if (filterStatus) {
    visibleIncidents = visibleIncidents.filter((i) => i.status === filterStatus)
  }

  visibleIncidents.sort((a, b) => b.createdAt - a.createdAt)

  const incidentCards = visibleIncidents
    .map((inc) => {
      const teamName = teams.get(inc.teamId)?.name ?? inc.teamId
      return rawHtml`<article>
      <hgroup>
        <h2><a href="/incidents/${inc.id}">${escapeHtml(inc.title)}</a></h2>
        <p>${escapeHtml(inc.severity.toUpperCase())} · ${escapeHtml(inc.status.replace('_', ' '))} · ${
        escapeHtml(teamName)
      }</p>
      </hgroup>
      <p>${escapeHtml(inc.description.slice(0, 120))}</p>
    </article>`
    })
    .join('\n')

  const severityOptions = ['low', 'medium', 'high']
    .map((s) =>
      rawHtml`<option value="${s}" ${filterSeverity === s ? 'selected' : ''}>${
        escapeHtml(s.charAt(0).toUpperCase() + s.slice(1))
      }</option>`
    )
    .join('\n')

  const statusOptions = ['open', 'in_progress', 'resolved']
    .map((s) =>
      rawHtml`<option value="${s}" ${filterStatus === s ? 'selected' : ''}>${
        escapeHtml(s.replace('_', ' ').charAt(0).toUpperCase() + s.replace('_', ' ').slice(1))
      }</option>`
    )
    .join('\n')

  const body = rawHtml`
    ${renderFlash(flash)}
    <hgroup>
      <h1>Incidents</h1>
      <p>${
    user.role === 'Manager'
      ? 'All incidents across teams.'
      : `Incidents for ${escapeHtml(teams.get(user.teamId)?.name ?? user.teamId)}`
  }</p>
    </hgroup>
    <a href="/incidents/new" role="button">New incident</a>
    <form method="get" action="/incidents" role="search">
      <div role="group">
        <input id="search-input" type="search" name="q" value="${
    escapeHtml(searchQ)
  }" placeholder="Search incidents" aria-label="Search incidents" />
        <select name="severity" aria-label="Filter by severity">
          <option value="">All severities</option>
          ${severityOptions}
        </select>
        <select name="status" aria-label="Filter by status">
          <option value="">All statuses</option>
          ${statusOptions}
        </select>
        <button type="submit">Filter</button>
      </div>
    </form>
    ${visibleIncidents.length === 0 ? '<p>No incidents found.</p>' : incidentCards}`

  reply.type('text/html').send(layout({ title: 'Incidents', body, user }))
})

app.get('/incidents/new', async (req, reply) => {
  const user = requireUser(req as unknown as { cookies: Record<string, string | undefined> }, reply)
  if (!user) return
  const csrf = csrfToken(user.id)
  const teamOptions = [...teams.values()]
    .map((t) =>
      rawHtml`<option value="${t.id}" ${user.role === 'Agent' && user.teamId !== t.id ? 'disabled' : ''}>${
        escapeHtml(t.name)
      }</option>`
    )
    .join('\n')
  const body = rawHtml`
    <hgroup>
      <h1>New Incident</h1>
      <p>Create a new incident and assign it to a team.</p>
    </hgroup>
    <form method="post" action="/incidents">
      <input type="hidden" name="csrf_token" value="${csrf}" />
      <label for="title">Title</label>
      <input id="title" name="title" required placeholder="API latency spike" />
      <label for="severity">Severity</label>
      <select id="severity" name="severity" required>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select>
      <label for="teamId">Team</label>
      <select id="teamId" name="teamId" required>
        ${teamOptions}
      </select>
      <label for="description">Description</label>
      <textarea id="description" name="description" rows="5"></textarea>
      <button type="submit">Create Incident</button>
    </form>
    <a href="/incidents" role="button" class="secondary outline">Cancel</a>`
  reply.type('text/html').send(layout({ title: 'New Incident', body, user }))
})

app.post('/incidents', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (!user) {
    reply.redirect('/login')
    return
  }
  const csrf = (req as { body: Record<string, string> }).body?.csrf_token
  if (!csrf || !verifyCsrf(csrf, user.id)) {
    reply.code(403).type('text/html').send(
      layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Invalid or missing CSRF token.</p>', user }),
    )
    return
  }
  const { title, severity, teamId, description } = (req as { body: Record<string, string> }).body
  if (!title || !severity || !teamId) {
    setFlash(reply, { type: 'error', message: 'Title, severity, and team are required.' })
    reply.redirect('/incidents/new')
    return
  }
  if (!teams.has(teamId)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to create incidents for that team.</p>',
        user,
      }),
    )
    return
  }
  if (user.role === 'Agent' && user.teamId !== teamId) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to create incidents for that team.</p>',
        user,
      }),
    )
    return
  }
  const validSeverities: Severity[] = ['low', 'medium', 'high']
  if (!validSeverities.includes(severity as Severity)) {
    setFlash(reply, { type: 'error', message: 'Invalid severity.' })
    reply.redirect('/incidents/new')
    return
  }
  const id = generateId()
  const now = Date.now()
  const incident: Incident = {
    id,
    title,
    description: description ?? '',
    severity: severity as Severity,
    status: 'open',
    teamId,
    createdById: user.id,
    createdAt: now,
  }
  incidents.set(id, incident)
  commentsByIncident.set(id, [])
  const event: ActivityEvent = {
    id: generateId(),
    incidentId: id,
    type: 'created',
    actorId: user.id,
    detail: '',
    createdAt: now,
  }
  eventsByIncident.set(id, [event])
  setFlash(reply, { type: 'success', message: 'Incident created.' })
  reply.redirect(`/incidents/${id}`)
})

app.get('/incidents/:id', async (req, reply) => {
  const user = requireUser(req as unknown as { cookies: Record<string, string | undefined> }, reply)
  if (!user) return
  const { id } = (req as { params: Record<string, string> }).params
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(
      layout({ title: '404', body: '<h1>404 Not Found</h1><p>The requested incident was not found.</p>', user }),
    )
    return
  }
  if (!requireAgentOfTeam(user, incident)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to view this incident.</p>',
        user,
      }),
    )
    return
  }
  const flash = getFlash(req as unknown as { cookies: Record<string, string | undefined> })
  clearFlash(reply)
  const teamName = teams.get(incident.teamId)?.name ?? incident.teamId
  const comments = commentsByIncident.get(id) ?? []
  const events = eventsByIncident.get(id) ?? []
  const csrf = csrfToken(user.id)

  const statusOptions = (['open', 'in_progress', 'resolved'] as Status[])
    .filter((s) => s !== incident.status)
    .map((s) =>
      rawHtml`<option value="${s}">${
        escapeHtml(s.replace('_', ' ').charAt(0).toUpperCase() + s.replace('_', ' ').slice(1))
      }</option>`
    )
    .join('\n')

  const canReassign = user.role === 'Manager'
  const teamReassignOptions = [...teams.values()]
    .filter((t) => t.id !== incident.teamId)
    .map((t) => rawHtml`<option value="${t.id}">${escapeHtml(t.name)}</option>`)
    .join('\n')

  const commentsHtml = comments
    .map((c) => {
      const author = users.get(c.authorId)
      return rawHtml`<article>
      <header><strong>${escapeHtml(author?.username ?? 'unknown')}</strong> · <small>${
        new Date(c.createdAt).toLocaleString()
      }</small></header>
      <p>${escapeHtml(c.content)}</p>
    </article>`
    })
    .join('\n')

  const timelineHtml = events
    .map((e) => {
      const actor = users.get(e.actorId)
      const typeLabel = e.type === 'status_changed'
        ? 'status changed'
        : e.type === 'commented'
        ? 'commented'
        : e.type === 'reassigned'
        ? 'reassigned'
        : 'created'
      return rawHtml`<li><small>${new Date(e.createdAt).toLocaleString()}</small> — <strong>${
        escapeHtml(actor?.username ?? 'unknown')
      }</strong> [${escapeHtml(typeLabel)}] ${escapeHtml(e.detail)}</li>`
    })
    .join('\n')

  const body = rawHtml`
    ${renderFlash(flash)}
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li><a href="/incidents/${incident.id}" aria-current="page">${escapeHtml(incident.title)}</a></li>
      </ul>
    </nav>
    <article>
      <hgroup>
        <h1>${escapeHtml(incident.title)}</h1>
        <p>${escapeHtml(incident.severity.toUpperCase())} · ${escapeHtml(incident.status.replace('_', ' '))} · ${
    escapeHtml(teamName)
  }</p>
      </hgroup>
      <p>${escapeHtml(incident.description)}</p>
    </article>
    <div class="grid">
      <form method="post" action="/incidents/${incident.id}/status">
        <input type="hidden" name="csrf_token" value="${csrf}" />
        <label for="status">Change status</label>
        <select id="status" name="status">
          ${statusOptions}
        </select>
        <button type="submit">Update</button>
      </form>
      ${
    canReassign && teamReassignOptions
      ? rawHtml`<form method="post" action="/incidents/${incident.id}/reassign">
        <input type="hidden" name="csrf_token" value="${csrf}" />
        <label for="teamId">Reassign to team</label>
        <select id="teamId" name="teamId">
          ${teamReassignOptions}
        </select>
        <button type="submit">Reassign</button>
      </form>`
      : ''
  }
    </div>
    <h2>Comments</h2>
    ${comments.length === 0 ? '<p>No comments yet.</p>' : commentsHtml}
    <form method="post" action="/incidents/${incident.id}/comments">
      <input type="hidden" name="csrf_token" value="${csrf}" />
      <label for="content">Add a comment</label>
      <textarea id="content" name="content" rows="3" required></textarea>
      <button type="submit">Comment</button>
    </form>
    <h2>Timeline</h2>
    <ol>${timelineHtml}</ol>
    <a href="/incidents/${incident.id}/audit" role="button" class="secondary outline">View Audit Log</a>`

  reply.type('text/html').send(layout({ title: incident.title, body, user }))
})

app.post('/incidents/:id/status', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (!user) {
    reply.redirect('/login')
    return
  }
  const { id } = (req as { params: Record<string, string> }).params
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({ title: '404', body: '<h1>404 Not Found</h1>', user }))
    return
  }
  if (!requireAgentOfTeam(user, incident)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to modify this incident.</p>',
        user,
      }),
    )
    return
  }
  const csrf = (req as { body: Record<string, string> }).body?.csrf_token
  if (!csrf || !verifyCsrf(csrf, user.id)) {
    reply.code(403).type('text/html').send(
      layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Invalid or missing CSRF token.</p>', user }),
    )
    return
  }
  const { status } = (req as { body: Record<string, string> }).body
  const validStatuses: Status[] = ['open', 'in_progress', 'resolved']
  if (!validStatuses.includes(status as Status) || status === incident.status) {
    setFlash(reply, { type: 'error', message: 'Invalid status.' })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const prev = incident.status
  incident.status = status as Status
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'status_changed',
    actorId: user.id,
    detail: `${prev} → ${status}`,
    createdAt: Date.now(),
  })
  eventsByIncident.set(id, events)
  setFlash(reply, { type: 'success', message: `Status changed to ${status}.` })
  reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/comments', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (!user) {
    reply.redirect('/login')
    return
  }
  const { id } = (req as { params: Record<string, string> }).params
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({ title: '404', body: '<h1>404 Not Found</h1>', user }))
    return
  }
  if (!requireAgentOfTeam(user, incident)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to comment on this incident.</p>',
        user,
      }),
    )
    return
  }
  const csrf = (req as { body: Record<string, string> }).body?.csrf_token
  if (!csrf || !verifyCsrf(csrf, user.id)) {
    reply.code(403).type('text/html').send(
      layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Invalid or missing CSRF token.</p>', user }),
    )
    return
  }
  const { content } = (req as { body: Record<string, string> }).body
  if (!content || !content.trim()) {
    setFlash(reply, { type: 'error', message: 'Comment cannot be empty.' })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const now = Date.now()
  const comment: Comment = {
    id: generateId(),
    incidentId: id,
    authorId: user.id,
    content: content.trim(),
    createdAt: now,
  }
  const comments = commentsByIncident.get(id) ?? []
  comments.push(comment)
  commentsByIncident.set(id, comments)
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'commented',
    actorId: user.id,
    detail: '',
    createdAt: now,
  })
  eventsByIncident.set(id, events)
  setFlash(reply, { type: 'success', message: 'Comment added.' })
  reply.redirect(`/incidents/${id}`)
})

app.post('/incidents/:id/reassign', async (req, reply) => {
  const user = getSessionUser(req as unknown as { cookies: Record<string, string | undefined> })
  if (!user) {
    reply.redirect('/login')
    return
  }
  const { id } = (req as { params: Record<string, string> }).params
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({ title: '404', body: '<h1>404 Not Found</h1>', user }))
    return
  }
  const csrf = (req as { body: Record<string, string> }).body?.csrf_token
  if (!csrf || !verifyCsrf(csrf, user.id)) {
    reply.code(403).type('text/html').send(
      layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Invalid or missing CSRF token.</p>', user }),
    )
    return
  }
  const { teamId: newTeamId } = (req as { body: Record<string, string> }).body
  if (!newTeamId || !teams.has(newTeamId) || newTeamId === incident.teamId) {
    setFlash(reply, { type: 'error', message: 'Invalid team for reassignment.' })
    reply.redirect(`/incidents/${id}`)
    return
  }
  const fromTeamId = incident.teamId
  if (fromTeamId !== newTeamId && !requireManager(user)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>Only managers may reassign incidents across teams.</p>',
        user,
      }),
    )
    return
  }
  if (!requireAgentOfTeam(user, incident)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to reassign this incident.</p>',
        user,
      }),
    )
    return
  }
  const fromTeamName = teams.get(fromTeamId)?.name ?? fromTeamId
  const toTeamName = teams.get(newTeamId)?.name ?? newTeamId
  incident.teamId = newTeamId
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: generateId(),
    incidentId: id,
    type: 'reassigned',
    actorId: user.id,
    detail: `${fromTeamName} → ${toTeamName}`,
    createdAt: Date.now(),
  })
  eventsByIncident.set(id, events)
  setFlash(reply, { type: 'success', message: `Reassigned from ${fromTeamName} to ${toTeamName}.` })
  reply.redirect(`/incidents/${id}`)
})

app.get('/incidents/:id/audit', async (req, reply) => {
  const user = requireUser(req as unknown as { cookies: Record<string, string | undefined> }, reply)
  if (!user) return
  const { id } = (req as { params: Record<string, string> }).params
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404).type('text/html').send(layout({ title: '404', body: '<h1>404 Not Found</h1>', user }))
    return
  }
  if (!requireAgentOfTeam(user, incident)) {
    reply.code(403).type('text/html').send(
      layout({
        title: '403',
        body: '<h1>403 Forbidden</h1><p>You do not have permission to view this audit log.</p>',
        user,
      }),
    )
    return
  }
  const events = eventsByIncident.get(id) ?? []
  const entries = events
    .map((e) => {
      const actor = users.get(e.actorId)
      const typeLabel = e.type === 'status_changed'
        ? 'status changed'
        : e.type === 'commented'
        ? 'commented'
        : e.type === 'reassigned'
        ? 'reassigned'
        : 'created'
      return rawHtml`<tr>
        <td><small>${new Date(e.createdAt).toLocaleString()}</small></td>
        <td>${escapeHtml(actor?.username ?? 'unknown')}</td>
        <td>[${escapeHtml(typeLabel)}]</td>
        <td>${escapeHtml(e.detail)}</td>
      </tr>`
    })
    .join('\n')

  const body = rawHtml`
    <nav aria-label="breadcrumb">
      <ul>
        <li><a href="/incidents">Incidents</a></li>
        <li><a href="/incidents/${incident.id}">${escapeHtml(incident.title)}</a></li>
        <li><a href="/incidents/${incident.id}/audit" aria-current="page">Audit</a></li>
      </ul>
    </nav>
    <h1>Audit Log — ${escapeHtml(incident.title)}</h1>
    <figure class="overflow-auto">
      <table class="striped">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Actor</th>
            <th scope="col">Event</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          ${entries}
        </tbody>
      </table>
    </figure>
    <a href="/incidents/${incident.id}" role="button" class="secondary outline">Back to incident</a>`

  reply.type('text/html').send(layout({ title: `Audit — ${incident.title}`, body, user }))
})

app.get('/dashboard', async (req, reply) => {
  const user = requireUser(req as unknown as { cookies: Record<string, string | undefined> }, reply)
  if (!user) return
  if (!requireManager(user)) {
    reply.code(403).type('text/html').send(
      layout({ title: '403', body: '<h1>403 Forbidden</h1><p>Only managers may access the dashboard.</p>', user }),
    )
    return
  }
  const allIncidents = [...incidents.values()]
  const openCount = allIncidents.filter((i) => i.status === 'open').length
  const inProgressCount = allIncidents.filter((i) => i.status === 'in_progress').length
  const resolvedCount = allIncidents.filter((i) => i.status === 'resolved').length
  const lowCount = allIncidents.filter((i) => i.severity === 'low').length
  const mediumCount = allIncidents.filter((i) => i.severity === 'medium').length
  const highCount = allIncidents.filter((i) => i.severity === 'high').length

  const recentEvents = [...eventsByIncident.values()].flat().sort((a, b) => b.createdAt - a.createdAt).slice(0, 10)
  const recentActivityHtml = recentEvents
    .map((e) => {
      const actor = users.get(e.actorId)
      const incident = incidents.get(e.incidentId)
      const typeLabel = e.type === 'status_changed'
        ? 'status changed'
        : e.type === 'commented'
        ? 'commented'
        : e.type === 'reassigned'
        ? 'reassigned'
        : 'created'
      return rawHtml`<li><small>${new Date(e.createdAt).toLocaleString()}</small> — <strong>${
        escapeHtml(actor?.username ?? 'unknown')
      }</strong> [${escapeHtml(typeLabel)}] on <a href="/incidents/${e.incidentId}">${
        escapeHtml(incident?.title ?? e.incidentId)
      }</a> ${escapeHtml(e.detail)}</li>`
    })
    .join('\n')

  const body = rawHtml`
    <hgroup>
      <h1>Manager Dashboard</h1>
      <p>Cross-team overview and recent activity.</p>
    </hgroup>
    <div class="grid">
      <article>
        <header><h2>Open Incidents</h2></header>
        <p style="font-size:2rem">${openCount}</p>
      </article>
      <article>
        <header><h2>In Progress</h2></header>
        <p style="font-size:2rem">${inProgressCount}</p>
      </article>
      <article>
        <header><h2>Resolved</h2></header>
        <p style="font-size:2rem">${resolvedCount}</p>
      </article>
    </div>
    <div class="grid">
      <article>
        <header><h2>High Severity</h2></header>
        <p style="font-size:2rem">${highCount}</p>
      </article>
      <article>
        <header><h2>Medium Severity</h2></header>
        <p style="font-size:2rem">${mediumCount}</p>
      </article>
      <article>
        <header><h2>Low Severity</h2></header>
        <p style="font-size:2rem">${lowCount}</p>
      </article>
    </div>
    <h2>Recent Activity</h2>
    ${recentEvents.length === 0 ? '<p>No recent activity.</p>' : rawHtml`<ol>${recentActivityHtml}</ol>`}`

  reply.type('text/html').send(layout({ title: 'Dashboard', body, user }))
})

await seed()
const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
