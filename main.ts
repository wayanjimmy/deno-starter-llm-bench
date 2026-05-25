import Fastify from 'fastify'

const app = Fastify({ logger: true })

app.get('/health', async () => `OK ${Date.now()}`)

app.get('/', async (_req, reply) => {
  reply.type('text/html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Incident Desk</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css" />
</head>
<body>
  <main class="container">
    <h1>Incident Desk</h1>
    <p>Baseline scaffold. See <code>PLAN.md</code>.</p>
  </main>
  <script src="/public/app.js" defer></script>
</body>
</html>`)
})

const port = Number(Deno.env.get('PORT') ?? 3000)
await app.listen({ port, host: '0.0.0.0' })
