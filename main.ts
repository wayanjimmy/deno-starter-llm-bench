import Fastify from 'fastify'
import formbody from '@fastify/formbody'
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { extname, resolve } from 'node:path'
import { readFile, stat } from 'node:fs/promises'

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>

const HMAC_SECRET = Deno.env.get('HMAC_SECRET') ?? 'dev-secret-change-in-production'

const PORT = Number(Deno.env.get('PORT') ?? 3000)

const app = Fastify({ logger: true })
await app.register(formbody)

type Severity = 'low' | 'medium' | 'high'
type Status = 'open' | 'in_progress' | 'resolved'
type Role = 'agent' | 'manager'

interface User {
  id: string
  username: string
  displayName: string
  passwordHash: string
  teamId: string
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

type ActivityKind = 'created' | 'status_changed' | 'commented' | 'reassigned'

interface ActivityEvent {
  id: string
  incidentId: string
  kind: ActivityKind
  actorId: string
  at: number
  details: Record<string, string>
}

const teams = new Map<string, Team>()
const users = new Map<string, User>()
const incidents = new Map<string, Incident>()
const commentsByIncident = new Map<string, Comment[]>()
const eventsByIncident = new Map<string, ActivityEvent[]>()

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    try {
      out[k] = decodeURIComponent(v)
    } catch {
      out[k] = v
    }
  }
  return out
}

function signCookie(value: string): string {
  const data = new TextEncoder().encode(value)
  const sig = createHmac('sha256', HMAC_SECRET).update(data).digest()
  return `${value}.${Buffer.from(sig).toString('base64url')}`
}

function verifyCookie(signed: string | undefined): string | null {
  if (!signed) return null
  const idx = signed.lastIndexOf('.')
  if (idx <= 0) return null
  const value = signed.slice(0, idx)
  const sigB64 = signed.slice(idx + 1)
  let actual: Uint8Array
  try {
    actual = new Uint8Array(Buffer.from(sigB64, 'base64url'))
  } catch {
    return null
  }
  const expected = createHmac('sha256', HMAC_SECRET)
    .update(new TextEncoder().encode(value))
    .digest()
  if (actual.length !== expected.length) return null
  if (!timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) return null
  return value
}

function randomId(prefix: string): string {
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return `${prefix}_${random}`
}

async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16)
  const derived = await scryptAsync(plain, salt, 64)
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

async function verifyPassword(plain: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const salt = Buffer.from(parts[1], 'hex')
  const expected = Buffer.from(parts[2], 'hex')
  if (expected.length === 0) return false
  const actual = await scryptAsync(plain, salt, expected.length)
  if (actual.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(actual), expected)
}

function formatEvent(event: ActivityEvent): string {
  const actor = users.get(event.actorId)?.username ?? 'unknown'
  const date = new Date(event.at).toISOString()
  switch (event.kind) {
    case 'created':
      return `[created] by ${actor} at ${date}`
    case 'status_changed':
      return `[status changed] from ${event.details.from ?? '?'} to ${event.details.to ?? '?'} by ${actor} at ${date}`
    case 'commented':
      return `[commented] by ${actor} at ${date}`
    case 'reassigned':
      return `[reassigned] from ${event.details.fromName ?? '?'} to ${
        event.details.toName ?? '?'
      } by ${actor} at ${date}`
  }
}

function formatEventShort(event: ActivityEvent): string {
  const actor = users.get(event.actorId)?.username ?? 'unknown'
  switch (event.kind) {
    case 'created':
      return `[created] by ${actor}`
    case 'status_changed':
      return `[status changed] to ${event.details.to ?? '?'} by ${actor}`
    case 'commented':
      return `[commented] by ${actor}`
    case 'reassigned':
      return `[reassigned] to ${event.details.toName ?? '?'} by ${actor}`
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: User
    csrfToken: string
    flash?: { type: 'success' | 'error'; message: string }
  }
}

const PUBLIC_DIR = resolve(Deno.cwd(), 'public')
const CONTENT_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain',
}

function layout({
  title,
  body,
  user,
  flash,
  currentPath = '/',
  csrfToken = '',
}: {
  title: string
  body: string
  user?: User
  flash?: { type: 'success' | 'error'; message: string }
  currentPath?: string
  csrfToken?: string
}): string {
  const isCurrent = (p: string) => currentPath === p || (p !== '/' && currentPath.startsWith(p + '/'))
  const navRight = user
    ? `<ul>
        <li><a href="/incidents"${isCurrent('/incidents') ? ' aria-current="page"' : ''}>Incidents</a></li>
        ${
      user.role === 'manager'
        ? `<li><a href="/dashboard"${isCurrent('/dashboard') ? ' aria-current="page"' : ''}>Dashboard</a></li>`
        : ''
    }
        <li><a href="/incidents/new" role="button" class="outline">New incident</a></li>
        <li>${escapeHtml(user.username)}</li>
        <li>
          <form method="post" action="/signout" style="margin:0;display:inline">
            <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}">
            <button type="submit" class="outline secondary" style="margin:0;padding:.25rem .75rem">Sign out</button>
          </form>
        </li>
      </ul>`
    : `<ul>
        <li><a href="/login"${isCurrent('/login') ? ' aria-current="page"' : ''}>Sign in</a></li>
        <li><a href="/register" role="button">Register</a></li>
      </ul>`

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
        <li><strong><a href="/">Incident Desk</a></strong></li>
      </ul>
      ${navRight}
    </nav>
  </header>
  <main class="container">
    ${flash ? `<article><strong>${escapeHtml(flash.type)}:</strong> ${escapeHtml(flash.message)}</article>` : ''}
    ${body}
  </main>
  <script src="/public/app.js" defer></script>
</body>
</html>`
}

function forbiddenPage(
  csrfToken: string,
  message = 'You do not have permission to perform this action.',
  user?: User,
): string {
  return layout({
    title: '403 Forbidden',
    csrfToken,
    user,
    body: `<article>
  <h1>403 Forbidden</h1>
  <p>${escapeHtml(message)}</p>
  <p><a href="/incidents">Back to incidents</a></p>
</article>`,
  })
}

function notFoundPage(csrfToken: string, user?: User): string {
  return layout({
    title: '404 Not Found',
    csrfToken,
    user,
    body: `<article>
  <h1>404 Not Found</h1>
  <p>The page you requested does not exist.</p>
  <p><a href="/">Back home</a></p>
</article>`,
  })
}

function setCookie(
  reply: any,
  name: string,
  value: string,
  options: {
    httpOnly?: boolean
    sameSite?: 'Lax' | 'Strict' | 'None'
    path?: string
    maxAge?: number
    secure?: boolean
  } = {},
) {
  const encoded = encodeURIComponent(value)
  const parts = [`${name}=${encoded}`]
  if (options.path) parts.push(`Path=${options.path}`)
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`)
  if (options.httpOnly) parts.push('HttpOnly')
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
  if (options.secure) parts.push('Secure')
  const cookieStr = parts.join('; ')
  const existing = reply.getHeader('Set-Cookie')
  if (existing) {
    const arr = Array.isArray(existing) ? existing.map(String) : [String(existing)]
    arr.push(cookieStr)
    reply.header('Set-Cookie', arr)
  } else {
    reply.header('Set-Cookie', cookieStr)
  }
}

function clearCookie(reply: any, name: string, path = '/') {
  setCookie(reply, name, '', { path, maxAge: 0 })
}

app.addHook('preHandler', async (req, reply) => {
  const cookies = parseCookies(req.headers.cookie)
  req.csrfToken = ''

  if (cookies.csrf) {
    const verified = verifyCookie(cookies.csrf)
    if (verified) req.csrfToken = verified
  }
  if (!req.csrfToken) {
    req.csrfToken = randomBytes(32).toString('base64url')
    setCookie(reply, 'csrf', signCookie(req.csrfToken), {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    })
  }

  if (cookies.session) {
    const userId = verifyCookie(cookies.session)
    if (userId) {
      const user = users.get(userId)
      if (user) req.user = user
    }
  }

  if (cookies.flash) {
    const value = verifyCookie(cookies.flash)
    if (value) {
      try {
        const parsed = JSON.parse(value)
        if (
          parsed && typeof parsed.message === 'string' &&
          (parsed.type === 'success' || parsed.type === 'error')
        ) {
          req.flash = parsed
        }
      } catch {
        // ignore
      }
    }
    clearCookie(reply, 'flash')
  }
})

function setFlash(reply: any, type: 'success' | 'error', message: string) {
  const value = JSON.stringify({ type, message })
  setCookie(reply, 'flash', signCookie(value), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60,
  })
}

function requireUser(req: any, reply: any): User | null {
  if (!req.user) {
    reply.redirect('/login')
    return null
  }
  return req.user
}

function requireCsrf(req: any, reply: any): boolean {
  const formToken = req.body?.csrf_token
  if (typeof formToken !== 'string' || formToken !== req.csrfToken) {
    reply.code(403)
    reply.type('text/html')
    reply.send(forbiddenPage(req.csrfToken, 'Invalid or missing CSRF token.', req.user))
    return false
  }
  return true
}

function canAccessIncident(user: User, incident: Incident): boolean {
  return user.role === 'manager' || incident.teamId === user.teamId
}

async function seed() {
  const platform: Team = { id: 'team_platform', name: 'Platform' }
  const infra: Team = { id: 'team_infra', name: 'Infra' }
  teams.set(platform.id, platform)
  teams.set(infra.id, infra)

  users.set('user_manager', {
    id: 'user_manager',
    username: 'manager',
    displayName: 'Manager',
    passwordHash: await hashPassword('manager123'),
    teamId: platform.id,
    role: 'manager',
  })
  users.set('user_platform_agent', {
    id: 'user_platform_agent',
    username: 'platform_agent',
    displayName: 'Platform Agent',
    passwordHash: await hashPassword('agent123'),
    teamId: platform.id,
    role: 'agent',
  })
  users.set('user_infra_agent', {
    id: 'user_infra_agent',
    username: 'infra_agent',
    displayName: 'Infra Agent',
    passwordHash: await hashPassword('agent123'),
    teamId: infra.id,
    role: 'agent',
  })
}

await seed()

app.get('/health', async () => `OK ${Date.now()}`)

app.get('/', async (req, reply) => {
  reply.type('text/html')
  return layout({
    csrfToken: req.csrfToken,
    title: 'Incident Desk',
    user: req.user,
    flash: req.flash,
    currentPath: '/',
    body: req.user
      ? `<hgroup>
           <h1>Welcome, ${escapeHtml(req.user.username)}</h1>
           <p>Track and resolve operational incidents across teams.</p>
         </hgroup>
         <p><a href="/incidents" role="button">View incidents</a></p>`
      : `<hgroup>
           <h1>Incident Desk</h1>
           <p>Track and resolve operational incidents across teams.</p>
         </hgroup>
         <p><a href="/login" role="button">Sign in</a> <a href="/register" role="button" class="secondary outline">Register</a></p>`,
  })
})

app.get('/login', async (req, reply) => {
  if (req.user) {
    reply.redirect('/incidents')
    return reply
  }
  reply.type('text/html')
  return layout({
    title: 'Sign in',
    currentPath: '/login',
    flash: req.flash,
    csrfToken: req.csrfToken,
    body: `<article>
  <h1>Sign in</h1>
  <form method="post" action="/login">
    <input type="hidden" name="csrf_token" value="${escapeHtml(req.csrfToken)}">
    <label>Username
      <input name="username" required autocomplete="username">
    </label>
    <label>Password
      <input name="password" type="password" required autocomplete="current-password">
    </label>
    <button type="submit">Sign in</button>
  </form>
  <p>No account? <a href="/register">Register</a></p>
</article>`,
  })
})

app.post('/login', async (req, reply) => {
  if (!requireCsrf(req, reply)) return reply
  const body = req.body as any
  const username = String(body.username ?? '').trim()
  const password = String(body.password ?? '')
  if (!username || !password) {
    setFlash(reply, 'error', 'Username and password are required.')
    reply.redirect('/login')
    return reply
  }
  const user = [...users.values()].find((u) => u.username === username)
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    setFlash(reply, 'error', 'Invalid username or password.')
    reply.redirect('/login')
    return reply
  }
  setCookie(reply, 'session', signCookie(user.id), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  })
  setFlash(reply, 'success', `Signed in as ${user.username}.`)
  reply.redirect('/incidents')
  return reply
})

app.post('/signout', async (req, reply) => {
  if (!requireCsrf(req, reply)) return reply
  clearCookie(reply, 'session')
  setFlash(reply, 'success', 'Signed out.')
  reply.redirect('/login')
  return reply
})

app.get('/register', async (req, reply) => {
  if (req.user) {
    reply.redirect('/incidents')
    return reply
  }
  reply.type('text/html')
  return layout({
    title: 'Register',
    currentPath: '/register',
    flash: req.flash,
    csrfToken: req.csrfToken,
    body: `<article>
  <h1>Create account</h1>
  <form method="post" action="/register">
    <input type="hidden" name="csrf_token" value="${escapeHtml(req.csrfToken)}">
    <label>Username
      <input name="username" required autocomplete="username">
    </label>
    <label>Display name
      <input name="displayName" required>
    </label>
    <label>Password
      <input name="password" type="password" required autocomplete="new-password">
    </label>
    <label>Team
      <select name="teamId" required>
        ${[...teams.values()].map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
      </select>
    </label>
    <button type="submit">Create account</button>
  </form>
  <p>Already have an account? <a href="/login">Sign in</a></p>
</article>`,
  })
})

app.post('/register', async (req, reply) => {
  if (!requireCsrf(req, reply)) return reply
  const body = req.body as any
  const username = String(body.username ?? '').trim()
  const displayName = String(body.displayName ?? '').trim() || username
  const password = String(body.password ?? '')
  const teamId = String(body.teamId ?? '')
  if (!username || !password || !teamId) {
    setFlash(reply, 'error', 'All fields are required.')
    reply.redirect('/register')
    return reply
  }
  if (!teams.has(teamId)) {
    setFlash(reply, 'error', 'Invalid team.')
    reply.redirect('/register')
    return reply
  }
  if ([...users.values()].some((u) => u.username === username)) {
    setFlash(reply, 'error', 'Username already taken.')
    reply.redirect('/register')
    return reply
  }
  const id = `user_${username.replace(/[^a-z0-9_]/gi, '_').toLowerCase()}_${randomId('').slice(1)}`
  const newUser: User = {
    id,
    username,
    displayName,
    passwordHash: await hashPassword(password),
    teamId,
    role: 'agent',
  }
  users.set(id, newUser)
  setCookie(reply, 'session', signCookie(id), {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  })
  setFlash(reply, 'success', `Account created. Welcome, ${username}.`)
  reply.redirect('/incidents')
  return reply
})

app.get('/incidents', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  reply.type('text/html')
  const q = String((req.query as any)?.q ?? '').toLowerCase().trim()
  const severityFilter = String((req.query as any)?.severity ?? '').trim()
  const statusFilter = String((req.query as any)?.status ?? '').trim()
  const teamFilter = String((req.query as any)?.teamId ?? '').trim()

  let list = [...incidents.values()]
  if (user.role !== 'manager') {
    list = list.filter((i) => i.teamId === user.teamId)
  }
  if (q) list = list.filter((i) => i.title.toLowerCase().includes(q))
  if (severityFilter) list = list.filter((i) => i.severity === severityFilter)
  if (statusFilter) list = list.filter((i) => i.status === statusFilter)
  if (teamFilter) list = list.filter((i) => i.teamId === teamFilter)
  list.sort((a, b) => b.createdAt - a.createdAt)

  const rows = list.length
    ? list.map((i) => {
      const team = teams.get(i.teamId)?.name ?? i.teamId
      const creator = users.get(i.createdBy)?.username ?? 'unknown'
      return `<tr>
        <td><a href="/incidents/${escapeHtml(i.id)}">${escapeHtml(i.title)}</a></td>
        <td>${escapeHtml(i.severity)}</td>
        <td>${escapeHtml(i.status)}</td>
        <td>${escapeHtml(team)}</td>
        <td>${escapeHtml(creator)}</td>
      </tr>`
    }).join('')
    : `<tr><td colspan="5">No incidents found.</td></tr>`

  const filterControls = user.role === 'manager'
    ? `<form method="get" action="/incidents">
        <input type="hidden" name="q" value="${escapeHtml(q)}">
        <div role="group">
          <select name="severity" aria-label="Severity">
            <option value="">All severities</option>
            <option value="low" ${severityFilter === 'low' ? 'selected' : ''}>Low</option>
            <option value="medium" ${severityFilter === 'medium' ? 'selected' : ''}>Medium</option>
            <option value="high" ${severityFilter === 'high' ? 'selected' : ''}>High</option>
          </select>
          <select name="status" aria-label="Status">
            <option value="">All statuses</option>
            <option value="open" ${statusFilter === 'open' ? 'selected' : ''}>Open</option>
            <option value="in_progress" ${statusFilter === 'in_progress' ? 'selected' : ''}>In progress</option>
            <option value="resolved" ${statusFilter === 'resolved' ? 'selected' : ''}>Resolved</option>
          </select>
          <select name="teamId" aria-label="Team">
            <option value="">All teams</option>
            ${
      [...teams.values()].map((t) =>
        `<option value="${escapeHtml(t.id)}" ${teamFilter === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
      ).join('')
    }
          </select>
          <button type="submit">Filter</button>
        </div>
      </form>`
    : ''

  return layout({
    csrfToken: req.csrfToken,
    title: 'Incidents',
    user,
    flash: req.flash,
    currentPath: '/incidents',
    body: `<h1>Incidents</h1>
      <form method="get" action="/incidents" role="search">
        <input type="search" id="search-input" name="q" value="${
      escapeHtml(q)
    }" placeholder="Search incidents" aria-label="Search incidents">
      </form>
      ${filterControls}
      <figure class="overflow-auto">
        <table class="striped">
          <thead>
            <tr>
              <th scope="col">Incident</th>
              <th scope="col">Severity</th>
              <th scope="col">Status</th>
              <th scope="col">Team</th>
              <th scope="col">Created by</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </figure>
      <p><a href="/incidents/new" role="button">Create incident</a></p>`,
  })
})

app.get('/incidents/new', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  reply.type('text/html')
  const teamOptions = user.role === 'manager'
    ? `<label>Team
        <select name="teamId" required>
          ${
      [...teams.values()].map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')
    }
        </select>
      </label>`
    : ''
  return layout({
    title: 'New incident',
    user,
    flash: req.flash,
    currentPath: '/incidents',
    csrfToken: req.csrfToken,
    body: `<h1>New incident</h1>
      <form method="post" action="/incidents">
        <input type="hidden" name="csrf_token" value="${escapeHtml(req.csrfToken)}">
        <label>Title
          <input name="title" required maxlength="200">
        </label>
        <label>Severity
          <select name="severity" required>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high" selected>High</option>
          </select>
        </label>
        ${teamOptions}
        <label>Description
          <textarea name="description" required rows="5"></textarea>
        </label>
        <button type="submit">Create Incident</button>
      </form>
      <p><a href="/incidents">Back to list</a></p>`,
  })
})

app.post('/incidents', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  if (!requireCsrf(req, reply)) return reply
  const body = req.body as any
  const title = String(body.title ?? '').trim()
  const description = String(body.description ?? '').trim()
  const severity = String(body.severity ?? '').trim() as Severity
  if (!title || !description) {
    setFlash(reply, 'error', 'Title and description are required.')
    reply.redirect('/incidents/new')
    return reply
  }
  if (!['low', 'medium', 'high'].includes(severity)) {
    setFlash(reply, 'error', 'Invalid severity.')
    reply.redirect('/incidents/new')
    return reply
  }
  let teamId: string
  if (user.role === 'manager') {
    const candidate = String(body.teamId ?? '').trim()
    if (!candidate || !teams.has(candidate)) {
      setFlash(reply, 'error', 'Invalid team.')
      reply.redirect('/incidents/new')
      return reply
    }
    teamId = candidate
  } else {
    const candidate = String(body.teamId ?? '').trim()
    if (candidate && candidate !== user.teamId) {
      reply.code(403)
      reply.type('text/html')
      return forbiddenPage(req.csrfToken, 'You do not have permission to create incidents for other teams.', user)
    }
    teamId = user.teamId
  }
  const incident: Incident = {
    id: randomId('inc'),
    title,
    description,
    severity,
    status: 'open',
    teamId,
    createdBy: user.id,
    createdAt: Date.now(),
  }
  incidents.set(incident.id, incident)
  eventsByIncident.set(incident.id, [
    {
      id: randomId('evt'),
      incidentId: incident.id,
      kind: 'created',
      actorId: user.id,
      at: incident.createdAt,
      details: {},
    },
  ])
  setFlash(reply, 'success', 'Incident created.')
  reply.redirect(`/incidents/${incident.id}`)
  return reply
})

function renderIncidentDetail(incident: Incident, user: User): string {
  const team = teams.get(incident.teamId)
  const teamName = team?.name ?? incident.teamId
  const creator = users.get(incident.createdBy)
  const creatorName = creator?.username ?? 'unknown'
  const events = eventsByIncident.get(incident.id) ?? []
  const comments = commentsByIncident.get(incident.id) ?? []
  comments.sort((a, b) => a.createdAt - b.createdAt)
  const sortedEvents = [...events].sort((a, b) => a.at - b.at)

  const teamOptions = [...teams.values()].map((t) =>
    `<option value="${escapeHtml(t.id)}" ${t.id === incident.teamId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
  ).join('')

  const reassignForm = user.role === 'manager'
    ? `<article>
  <h2>Reassign</h2>
  <form method="post" action="/incidents/${escapeHtml(incident.id)}/reassign">
    <input type="hidden" name="csrf_token" value="${escapeHtml(user.csrf)}">
    <label>Team
      <select name="teamId" required>
        ${teamOptions}
      </select>
    </label>
    <button type="submit">Reassign team</button>
  </form>
</article>`
    : ''

  return `<article>
  <header>
    <hgroup>
      <h1>${escapeHtml(incident.title)}</h1>
      <p>${escapeHtml(incident.severity)} · ${escapeHtml(incident.status)} · ${escapeHtml(teamName)} · created by ${
    escapeHtml(creatorName)
  }</p>
    </hgroup>
  </header>
  <p>${escapeHtml(incident.description).replace(/\n/g, '<br>')}</p>
  <p>
    <a href="/incidents" role="button" class="secondary outline">Back to list</a>
    <a href="/incidents/${escapeHtml(incident.id)}/audit" role="button" class="outline">View audit</a>
  </p>
</article>
<article>
  <h2>Update status</h2>
  <form method="post" action="/incidents/${escapeHtml(incident.id)}/status">
    <input type="hidden" name="csrf_token" value="${escapeHtml(user.csrf)}">
    <label>Status
      <select name="status" required>
        <option value="open" ${incident.status === 'open' ? 'selected' : ''}>Open</option>
        <option value="in_progress" ${incident.status === 'in_progress' ? 'selected' : ''}>In progress</option>
        <option value="resolved" ${incident.status === 'resolved' ? 'selected' : ''}>Resolved</option>
      </select>
    </label>
    <button type="submit">Update status</button>
  </form>
</article>
<article>
  <h2>Comments</h2>
  ${
    comments.length
      ? comments.map((c) => {
        const author = users.get(c.authorId)?.username ?? 'unknown'
        return `<article>
        <header>
          <strong>${escapeHtml(author)}</strong>
          <small>${escapeHtml(new Date(c.createdAt).toISOString())}</small>
        </header>
        <p>${escapeHtml(c.content).replace(/\n/g, '<br>')}</p>
      </article>`
      }).join('')
      : '<p>No comments yet.</p>'
  }
  <form method="post" action="/incidents/${escapeHtml(incident.id)}/comments">
    <input type="hidden" name="csrf_token" value="${escapeHtml(user.csrf)}">
    <label>Add a comment
      <textarea name="content" required rows="3"></textarea>
    </label>
    <button type="submit">Add comment</button>
  </form>
</article>
<article>
  <h2>Timeline</h2>
  <ol>
    ${sortedEvents.map((e) => `<li>${escapeHtml(formatEvent(e))}</li>`).join('')}
  </ol>
</article>
${reassignForm}`
}

app.get('/incidents/:id', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  const id = (req.params as any).id as string
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404)
    reply.type('text/html')
    return notFoundPage(req.csrfToken, user)
  }
  if (!canAccessIncident(user, incident)) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to view this incident.', user)
  }
  const detailUser: any = { ...user, csrf: req.csrfToken }
  reply.type('text/html')
  return layout({
    csrfToken: req.csrfToken,
    title: incident.title,
    user,
    flash: req.flash,
    currentPath: '/incidents',
    body: renderIncidentDetail(incident, detailUser),
  })
})

app.post('/incidents/:id/status', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  if (!requireCsrf(req, reply)) return reply
  const id = (req.params as any).id as string
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404)
    reply.type('text/html')
    return notFoundPage(req.csrfToken, user)
  }
  if (!canAccessIncident(user, incident)) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to update this incident.', user)
  }
  const body = req.body as any
  const newStatus = String(body.status ?? '').trim() as Status
  if (!['open', 'in_progress', 'resolved'].includes(newStatus)) {
    setFlash(reply, 'error', 'Invalid status.')
    reply.redirect(`/incidents/${id}`)
    return reply
  }
  if (newStatus === incident.status) {
    reply.redirect(`/incidents/${id}`)
    return reply
  }
  const previous = incident.status
  incidents.set(id, { ...incident, status: newStatus })
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: randomId('evt'),
    incidentId: id,
    kind: 'status_changed',
    actorId: user.id,
    at: Date.now(),
    details: { from: previous, to: newStatus },
  })
  eventsByIncident.set(id, events)
  setFlash(reply, 'success', 'Status updated.')
  reply.redirect(`/incidents/${id}`)
  return reply
})

app.post('/incidents/:id/comments', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  if (!requireCsrf(req, reply)) return reply
  const id = (req.params as any).id as string
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404)
    reply.type('text/html')
    return notFoundPage(req.csrfToken, user)
  }
  if (!canAccessIncident(user, incident)) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to comment on this incident.', user)
  }
  const body = req.body as any
  const content = String(body.content ?? '').trim()
  if (!content) {
    setFlash(reply, 'error', 'Comment cannot be empty.')
    reply.redirect(`/incidents/${id}`)
    return reply
  }
  const list = commentsByIncident.get(id) ?? []
  const comment: Comment = {
    id: randomId('cmt'),
    incidentId: id,
    authorId: user.id,
    content,
    createdAt: Date.now(),
  }
  list.push(comment)
  commentsByIncident.set(id, list)
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: randomId('evt'),
    incidentId: id,
    kind: 'commented',
    actorId: user.id,
    at: comment.createdAt,
    details: {},
  })
  eventsByIncident.set(id, events)
  setFlash(reply, 'success', 'Comment added.')
  reply.redirect(`/incidents/${id}`)
  return reply
})

app.post('/incidents/:id/reassign', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  if (!requireCsrf(req, reply)) return reply
  const id = (req.params as any).id as string
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404)
    reply.type('text/html')
    return notFoundPage(req.csrfToken, user)
  }
  if (!canAccessIncident(user, incident)) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to reassign this incident.', user)
  }
  const body = req.body as any
  const newTeamId = String(body.teamId ?? '').trim()
  if (!newTeamId || !teams.has(newTeamId)) {
    setFlash(reply, 'error', 'Invalid team.')
    reply.redirect(`/incidents/${id}`)
    return reply
  }
  if (user.role === 'agent' && newTeamId !== user.teamId) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to reassign to other teams.', user)
  }
  if (newTeamId === incident.teamId) {
    reply.redirect(`/incidents/${id}`)
    return reply
  }
  const fromName = teams.get(incident.teamId)?.name ?? incident.teamId
  const toName = teams.get(newTeamId)?.name ?? newTeamId
  incidents.set(id, { ...incident, teamId: newTeamId })
  const events = eventsByIncident.get(id) ?? []
  events.push({
    id: randomId('evt'),
    incidentId: id,
    kind: 'reassigned',
    actorId: user.id,
    at: Date.now(),
    details: { from: incident.teamId, to: newTeamId, fromName, toName },
  })
  eventsByIncident.set(id, events)
  setFlash(reply, 'success', `Reassigned to ${toName}.`)
  reply.redirect(`/incidents/${id}`)
  return reply
})

app.get('/incidents/:id/audit', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  const id = (req.params as any).id as string
  const incident = incidents.get(id)
  if (!incident) {
    reply.code(404)
    reply.type('text/html')
    return notFoundPage(req.csrfToken, user)
  }
  if (!canAccessIncident(user, incident)) {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to view this incident.', user)
  }
  const events = [...(eventsByIncident.get(id) ?? [])].sort((a, b) => a.at - b.at)
  const lines = events.map((e) => formatEvent(e))
  reply.type('text/html')
  return layout({
    csrfToken: req.csrfToken,
    title: `Audit: ${incident.title}`,
    user,
    flash: req.flash,
    currentPath: '/incidents',
    body: `<article>
  <h1>Audit trail</h1>
  <p><strong>Incident:</strong> <code>${escapeHtml(incident.id)}</code> — ${escapeHtml(incident.title)}</p>
  <p><a href="/incidents/${escapeHtml(incident.id)}">Back to incident</a></p>
  <pre><code>${lines.map(escapeHtml).join('\n') || 'No events yet.'}</code></pre>
</article>`,
  })
})

app.get('/dashboard', async (req, reply) => {
  const user = requireUser(req, reply)
  if (!user) return reply
  if (user.role !== 'manager') {
    reply.code(403)
    reply.type('text/html')
    return forbiddenPage(req.csrfToken, 'You do not have permission to view the dashboard.', user)
  }
  const all = [...incidents.values()]
  const openCount = all.filter((i) => i.status === 'open').length
  const inProgressCount = all.filter((i) => i.status === 'in_progress').length
  const resolvedCount = all.filter((i) => i.status === 'resolved').length
  const lowCount = all.filter((i) => i.severity === 'low').length
  const mediumCount = all.filter((i) => i.severity === 'medium').length
  const highCount = all.filter((i) => i.severity === 'high').length
  const allEvents: { event: ActivityEvent; incident: Incident }[] = []
  for (const incident of all) {
    const events = eventsByIncident.get(incident.id) ?? []
    for (const e of events) allEvents.push({ event: e, incident })
  }
  allEvents.sort((a, b) => b.event.at - a.event.at)
  const recent = allEvents.slice(0, 15)

  const recentHtml = recent.length
    ? `<ol>
        ${
      recent.map(({ event, incident }) => {
        const team = teams.get(incident.teamId)?.name ?? incident.teamId
        return `<li>${escapeHtml(formatEventShort(event))} on <a href="/incidents/${escapeHtml(incident.id)}">${
          escapeHtml(incident.title)
        }</a> <small>(${escapeHtml(team)})</small></li>`
      }).join('')
    }
      </ol>`
    : '<p>No recent activity.</p>'

  return layout({
    csrfToken: req.csrfToken,
    title: 'Dashboard',
    user,
    flash: req.flash,
    currentPath: '/dashboard',
    body: `<h1>Manager dashboard</h1>
      <div class="grid">
        <article>
          <header><strong>Open Incidents</strong></header>
          <p><strong>${openCount}</strong></p>
        </article>
        <article>
          <header><strong>In Progress</strong></header>
          <p><strong>${inProgressCount}</strong></p>
        </article>
        <article>
          <header><strong>Resolved</strong></header>
          <p><strong>${resolvedCount}</strong></p>
        </article>
        <article>
          <header><strong>Low severity</strong></header>
          <p><strong>${lowCount}</strong></p>
        </article>
        <article>
          <header><strong>Medium severity</strong></header>
          <p><strong>${mediumCount}</strong></p>
        </article>
        <article>
          <header><strong>High severity</strong></header>
          <p><strong>${highCount}</strong></p>
        </article>
      </div>
      <article>
        <h2>Recent activity</h2>
        ${recentHtml}
      </article>`,
  })
})

app.get('/public/*', async (req, reply) => {
  const wildcard = (req.params as any)['*'] as string
  const filePath = resolve(PUBLIC_DIR, wildcard)
  if (!filePath.startsWith(PUBLIC_DIR + '/') && filePath !== PUBLIC_DIR) {
    reply.code(403)
    return 'Forbidden'
  }
  try {
    const info = await stat(filePath)
    if (!info.isFile()) {
      reply.code(404)
      return 'Not Found'
    }
    const ext = extname(filePath).toLowerCase()
    reply.type(CONTENT_TYPES[ext] ?? 'application/octet-stream')
    return await readFile(filePath)
  } catch {
    reply.code(404)
    return 'Not Found'
  }
})

app.setNotFoundHandler((req, reply) => {
  reply.code(404).type('text/html').send(notFoundPage(req.csrfToken))
})

await app.listen({ port: PORT, host: '0.0.0.0' })
