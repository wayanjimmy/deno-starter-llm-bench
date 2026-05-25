import { type Browser, type BrowserContext, chromium, type Page } from 'playwright'

interface Check {
  category: string
  name: string
  points: number
  passed: boolean
  detail?: string
}

const args = new Map<string, string>()
for (let i = 0; i < Deno.args.length; i += 2) {
  if (Deno.args[i]?.startsWith('--')) args.set(Deno.args[i].slice(2), Deno.args[i + 1])
}

const baseUrl = args.get('baseUrl') ?? 'http://127.0.0.1:3100'
const checks: Check[] = []

function add(category: string, name: string, points: number, passed: boolean, detail?: string) {
  checks.push({ category, name, points, passed, detail })
}

async function runCheck(category: string, name: string, points: number, fn: () => Promise<boolean>) {
  try {
    add(category, name, points, await fn())
  } catch (error) {
    add(category, name, points, false, error instanceof Error ? error.message : String(error))
  }
}

async function login(context: BrowserContext, username: string, password: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`${baseUrl}/login`)
  await page.locator('input[name="username"]').fill(username)
  await page.locator('input[name="password"]').fill(password)
  await Promise.all([page.waitForURL('**/incidents'), page.locator('button[type="submit"]').click()])
  return page
}

async function findIncidentHref(page: Page, title: string): Promise<string> {
  await page.goto(`${baseUrl}/incidents`)
  const row = page.locator('tr', { hasText: title }).first()
  const href = await row.locator('a[href^="/incidents/"]').first().getAttribute('href')
  if (!href) throw new Error(`incident not found: ${title}`)
  return href
}

async function csrf(page: Page): Promise<string> {
  const token = await page.locator('input[name="csrf_token"]').first().getAttribute('value')
  if (!token) throw new Error('missing csrf token')
  return token
}

async function createIncident(page: Page, title: string, teamId?: string): Promise<string> {
  await page.goto(`${baseUrl}/incidents/new`)
  await page.locator('input[name="title"]').fill(title)
  await page.locator('select[name="severity"]').selectOption('high')
  if (teamId && await page.locator('select[name="teamId"]').count()) {
    await page.locator('select[name="teamId"]').selectOption(teamId)
  }
  await page.locator('textarea[name="description"]').fill(`Description for ${title}`)
  await Promise.all([page.waitForURL('**/incidents/**'), page.getByRole('button', { name: 'Create Incident' }).click()])
  return new URL(page.url()).pathname
}

async function text(page: Page, path: string) {
  const response = await page.goto(`${baseUrl}${path}`)
  return { status: response?.status() ?? 0, body: await page.locator('body').innerText() }
}

let browser: Browser | undefined
try {
  browser = await chromium.launch()

  await runCheck('Health & SSR', 'health returns fresh OK', 4, async () => {
    const a = await fetch(`${baseUrl}/health`).then((r) => r.text())
    await new Promise((resolve) => setTimeout(resolve, 5))
    const b = await fetch(`${baseUrl}/health`).then((r) => r.text())
    return a.startsWith('OK') && b.startsWith('OK') && a !== b
  })
  await runCheck('Health & SSR', 'login is server-rendered HTML', 3, async () => {
    const html = await fetch(`${baseUrl}/login`).then((r) => r.text())
    return html.includes('<form') && html.includes('name="username"') && !html.includes('<div id="root"')
  })
  await runCheck('Health & SSR', 'public app.js loads', 3, async () => {
    const response = await fetch(`${baseUrl}/public/app.js`)
    return response.ok && (await response.text()).includes('DOMContentLoaded')
  })

  const managerContext = await browser.newContext()
  const platformContext = await browser.newContext()
  const infraContext = await browser.newContext()
  const manager = await login(managerContext, 'manager', 'manager123')
  const platform = await login(platformContext, 'platform_agent', 'agent123')
  const infra = await login(infraContext, 'infra_agent', 'agent123')

  await runCheck(
    'Identity & Sessions',
    'seeded manager login works',
    4,
    async () => (await manager.locator('body').innerText()).includes('manager'),
  )
  await runCheck(
    'Identity & Sessions',
    'seeded platform agent login works',
    3,
    async () => (await platform.locator('body').innerText()).includes('platform_agent'),
  )
  await runCheck(
    'Identity & Sessions',
    'seeded infra agent login works',
    3,
    async () => (await infra.locator('body').innerText()).includes('infra_agent'),
  )
  await runCheck('Identity & Sessions', 'invalid login is rejected', 3, async () => {
    const page = await (await browser!.newContext()).newPage()
    await page.goto(`${baseUrl}/login`)
    await page.locator('input[name="username"]').fill('manager')
    await page.locator('input[name="password"]').fill('wrong')
    const [response] = await Promise.all([
      page.waitForResponse((res) => res.url() === `${baseUrl}/login` && res.request().method() === 'POST'),
      page.locator('button[type="submit"]').click(),
    ])
    return response?.status() === 302 && !page.url().endsWith('/incidents')
  })
  await runCheck('Identity & Sessions', 'signout clears session', 2, async () => {
    await manager.locator('form[action="/signout"] button').click()
    await manager.waitForURL('**/login')
    return manager.url().endsWith('/login')
  })
  await login(managerContext, 'manager', 'manager123')

  const platformHref = await findIncidentHref(platform, 'Platform API Latency Spike')
  const infraHref = await findIncidentHref(manager, 'Infra DB Replica Lagging')

  await runCheck('Auth & Team Scoping', 'agent list hides other teams', 6, async () => {
    await platform.goto(`${baseUrl}/incidents`)
    const body = await platform.locator('body').innerText()
    return body.includes('Platform API Latency Spike') && !body.includes('Infra DB Replica Lagging')
  })
  await runCheck('Auth & Team Scoping', 'agent cannot access other team detail', 5, async () => {
    const result = await text(platform, infraHref)
    return result.status === 403 && result.body.includes('permission')
  })
  await runCheck('Auth & Team Scoping', 'manager sees all teams', 4, async () => {
    await manager.goto(`${baseUrl}/incidents`)
    const body = await manager.locator('body').innerText()
    return body.includes('Platform API Latency Spike') && body.includes('Infra DB Replica Lagging')
  })
  await runCheck('Auth & Team Scoping', 'agent cross-team POST is denied', 5, async () => {
    await platform.goto(`${baseUrl}${platformHref}`)
    const response = await platform.request.post(`${baseUrl}${platformHref}/reassign`, {
      form: { csrf_token: await csrf(platform), teamId: 'Infra' },
      maxRedirects: 0,
    })
    return response.status() === 403
  })

  const lifecycleTitle = `Eval Incident ${Date.now()}`
  const lifecycleHref = await createIncident(manager, lifecycleTitle, 'Platform')
  await runCheck('Lifecycle & Audit', 'creation appends created audit event', 5, async () => {
    const result = await text(manager, `${lifecycleHref}/audit`)
    return result.body.includes('[created]') && result.body.includes('manager')
  })
  await runCheck('Lifecycle & Audit', 'status update appends audit event', 5, async () => {
    await manager.goto(`${baseUrl}${lifecycleHref}`)
    await manager.locator('select[name="status"]').selectOption('in_progress')
    await Promise.all([
      manager.waitForURL(`**${lifecycleHref}`),
      manager.locator('form[action$="/status"] button').click(),
    ])
    const result = await text(manager, `${lifecycleHref}/audit`)
    return result.body.includes('[status changed]') && result.body.includes('in_progress')
  })
  await runCheck('Lifecycle & Audit', 'comment appends audit event', 5, async () => {
    await manager.goto(`${baseUrl}${lifecycleHref}`)
    await manager.locator('textarea[name="content"]').fill('audit comment')
    await Promise.all([
      manager.waitForURL(`**${lifecycleHref}`),
      manager.locator('form[action$="/comments"] button').click(),
    ])
    const result = await text(manager, `${lifecycleHref}/audit`)
    return result.body.includes('[commented]')
  })
  await runCheck('Lifecycle & Audit', 'audit trail is visible on detail page', 5, async () => {
    await manager.goto(`${baseUrl}${lifecycleHref}`)
    const body = await manager.locator('body').innerText()
    return body.includes('Timeline') && body.includes('created') && body.includes('status changed')
  })

  await runCheck('Security Invariants', 'mutating route rejects missing CSRF', 5, async () => {
    const response = await manager.request.post(`${baseUrl}${lifecycleHref}/comments`, {
      form: { content: 'no csrf' },
      maxRedirects: 0,
    })
    return response.status() === 403
  })
  await runCheck('Security Invariants', 'stored XSS is escaped', 5, async () => {
    const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>'
    await manager.goto(`${baseUrl}${lifecycleHref}`)
    await manager.locator('textarea[name="content"]').fill(payload)
    await Promise.all([
      manager.waitForURL(`**${lifecycleHref}`),
      manager.locator('form[action$="/comments"] button').click(),
    ])
    const content = await manager.content()
    const executed = await manager.evaluate('Boolean(window.__xss)')
    return !executed && content.includes('&lt;script&gt;') && !content.includes('<script>window.__xss=1</script>')
  })
  await runCheck('Security Invariants', 'session cookie is signed and httpOnly', 5, async () => {
    const cookies = await platformContext.cookies()
    const session = cookies.find((cookie) => cookie.name === 'session')
    return Boolean(session?.httpOnly && session.value.includes('.'))
  })

  await runCheck('Filtering & Search', 'server-side search works without JavaScript', 5, async () => {
    const context = await browser!.newContext({ javaScriptEnabled: false })
    const page = await login(context, 'manager', 'manager123')
    await page.goto(`${baseUrl}/incidents?q=Replica`)
    const body = await page.locator('body').innerText()
    return body.includes('Infra DB Replica Lagging') && !body.includes('Platform API Latency Spike')
  })
  await runCheck('Filtering & Search', 'client-side debounced search updates list', 5, async () => {
    await manager.goto(`${baseUrl}/incidents`)
    await manager.locator('#search-input').fill('Replica')
    await manager.waitForURL('**/incidents?q=Replica')
    const body = await manager.locator('body').innerText()
    return body.includes('Infra DB Replica Lagging') && !body.includes('Platform API Latency Spike')
  })

  await runCheck('Manager Dashboard', 'dashboard restricted to managers', 3, async () => {
    const result = await text(platform, '/dashboard')
    return result.status === 403
  })
  await runCheck('Manager Dashboard', 'dashboard shows aggregate counts', 3, async () => {
    await manager.goto(`${baseUrl}/dashboard`)
    const body = await manager.locator('body').innerText()
    return body.includes('Open Incidents') && body.includes('In Progress') && body.includes('Resolved')
  })
  await runCheck('Manager Dashboard', 'recent activity feed updates', 4, async () => {
    await manager.goto(`${baseUrl}/dashboard`)
    const body = await manager.locator('body').innerText()
    return body.includes(lifecycleTitle) && body.includes('status changed')
  })
} finally {
  await browser?.close()
}

const totalScore = checks.reduce((sum, check) => sum + (check.passed ? check.points : 0), 0)
const maxScore = checks.reduce((sum, check) => sum + check.points, 0)
const report = {
  branch: new TextDecoder().decode(
    new Deno.Command('git', { args: ['rev-parse', '--abbrev-ref', 'HEAD'] }).outputSync().stdout,
  ).trim(),
  commit: new TextDecoder().decode(new Deno.Command('git', { args: ['rev-parse', 'HEAD'] }).outputSync().stdout).trim(),
  baseUrl,
  totalScore,
  maxScore,
  checks,
}

console.log(JSON.stringify(report, null, 2))
if (totalScore !== maxScore) Deno.exit(1)
