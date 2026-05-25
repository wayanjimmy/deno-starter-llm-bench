# jimboylabs-deno-starter

A deliberately tiny **Deno + Fastify** scaffold used as an **AI coding agent benchmark**. Different models implement the
**Incident Desk** product on their own branches and are evaluated against the same spec.

- **Domain spec:** [`docs/incident-desk-domain.md`](docs/incident-desk-domain.md)
- **Agent instructions:** [`AGENTS.md`](AGENTS.md) (also referenced by [`CLAUDE.md`](CLAUDE.md))
- **Task backlog:** [`PLAN.md`](PLAN.md)

## Tech stack

- Deno **2.8.0**
- Fastify **5.8.5** (pinned in `deno.json`)
- TypeScript only — no build step, no bundler
- SSR HTML strings + vanilla JS + [Pico CSS](https://picocss.com) CSS
- **In-memory** (ephemeral) state — resets on restart by design
- [Taskfile](https://taskfile.dev) for local + CI orchestration

## Requirements

- `deno` 2.8.0
- `task` ([Taskfile](https://taskfile.dev/installation/))
- `podman` (only for `task docker:*`)
- `git`, `curl`

## Usage

```bash
task             # list tasks
task start       # run the server (default PORT=3000)
task fmt         # deno fmt
task test:smoke  # boot server, poll /health, assert OK
task tag         # print the container tag for HEAD
task docker:publish   # login + build + push (needs CI_REGISTRY_* env)
```

## Evaluation branches

The `main` branch stays thin (this scaffold). Each evaluated model gets a dedicated branch, e.g.:

- `antigravity/gemini-3.5-flash`
- `pi/deepseek-v4-flash`
- `pi/mimo-v2.5-pro`

Container images are published to `docker.io/wayanjimmy/jimboylabs-deno-starter` with tags of the form
`<sanitized-branch>-<short-sha>-<commit-datetime>`.

## CI

Forgejo Actions live in `.forgejo/workflows/`:

- `test.yml` — runs `task test:smoke` on push / PR.
- `docker.yml` — manual (`workflow_dispatch`); runs `task docker:publish`.

Both workflows assume the runner already has `task`, `deno`, `podman`, `git`, and `curl` installed.
