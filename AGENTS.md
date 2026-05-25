# AGENTS.md — jimboylabs-deno-starter

This file is the **single source of truth** for AI coding agents working in this repository. Read it in full before
making changes. The companion file `CLAUDE.md` simply references this document.

This repo is an **AI agent benchmark**. Different models implement the **Incident Desk** product (see
`docs/incident-desk-domain.md`) on dedicated branches (e.g. `antigravity/gemini-3.5-flash`, `pi/deepseek-v4-flash`,
`pi/mimo-v2.5-pro`). The `main` branch stays thin — a baseline scaffold only.

---

## 1. Mission

Incrementally implement the Incident Desk domain (see `docs/incident-desk-domain.md`) by working through the ordered
backlog in `PLAN.md`. Keep the system small, readable, and honest about its constraints.

The domain document is the **source of truth** for entities, invariants, roles, and permissions. Do not invent
additional concepts.

---

## 2. Tech Stack (locked)

- **Runtime:** Deno **2.8.0**
- **Server:** Fastify **5.8.5** (pinned via `deno.json` `imports`)
- **Language:** TypeScript only (`.ts`). Deno runs `.ts` natively — no build step, no transpile, no `tsc`.
- **Views:** Server-rendered HTML strings written directly in TypeScript.
- **Client:** Vanilla JavaScript under `public/`. No frameworks, no bundler.
- **CSS:** [Pico CSS](https://picocss.com) via CDN. See `docs/pico-css-reference.md` for component patterns, class
  names, and HTML recipes relevant to this project.
- **Datastore:** **In-memory only** (Maps and arrays). State is **ephemeral** and resets on every restart by design. Do
  not introduce SQLite, files, Redis, or any other persistence.
- **Task runner:** [Taskfile](https://taskfile.dev). Common commands live in `Taskfile.yml`.

### Hard prohibitions

- No TypeScript build tools (`tsc`, `tsup`, `esbuild`, …).
- No bundlers, no client-side frameworks (React, Vue, htmx, Alpine, …).
- No template engines (Eta, EJS, Handlebars, …) — write HTML strings.
- No `package.json`, no `node_modules`.
- No persistence layers (SQLite, files, Redis, Postgres, …).
- No unit-test frameworks during the exploratory phase.

---

## 3. Repository Layout

```
.
├── .forgejo/workflows/      # CI (Forgejo Actions) — thin shells around Taskfile
├── docs/
│   └── incident-desk-domain.md   # Domain truth
├── public/                  # Static assets served at /public/*
│   └── app.js
├── AGENTS.md                # This file
├── CLAUDE.md                # @AGENTS.md
├── PLAN.md                  # Ordered task backlog
├── README.md
├── main.ts                  # Single-file Fastify app (core lives here)
├── deno.json                # Deno tasks + pinned imports + fmt config
├── Taskfile.yml             # All local + CI commands
├── Dockerfile
├── .prettierrc
├── .editorconfig
└── .gitignore
```

### Single-file core

All application logic lives in `main.ts`. The only things allowed outside `main.ts` are:

- Static assets under `public/` (CSS, JS, images).
- Documentation under `docs/`.
- Configuration files (`deno.json`, `Taskfile.yml`, `Dockerfile`, `.prettierrc`, `.editorconfig`, `.gitignore`).
- CI workflows under `.forgejo/workflows/`.

Do not split routes, handlers, helpers, or stores into separate `.ts` files. The whole goal is to keep the system
inspectable in one read.

---

## 4. Coding Conventions

- **TypeScript only.** Use real types — avoid `any` unless you genuinely need it at a boundary. Prefer narrow types over
  `unknown` plus casts.
- **No comments. No JSDoc.** Code must read on its own. Doc-style headers are also disallowed.
- **No unit tests.** The smoke test (`task test:smoke`) is the only required verification while exploring. Do not add
  Vitest, Jest, Deno.test, or similar.
- **120-char line width, 2-space indent, single quotes, no semicolons** — enforced by `deno fmt` (see `deno.json`).
- **Imports must be pinned** in `deno.json` under `imports`. Never use bare `https://…` or unpinned `npm:` specifiers
  inline.
- **No commented-out code.** Delete it.

---

## 5. Architectural Rules

- **SSR-only.** Every page must be fully functional with JavaScript disabled. Client JS in `public/app.js` is for
  _progressive enhancement only_ (e.g. debouncing search input).
- **Stateless backend.** No in-process session table. Sessions and CSRF tokens must use **HMAC-signed cookies** so the
  process can be restarted or horizontally scaled without breaking auth.
- **Ephemeral domain state.** Incidents, Comments, ActivityEvents, Users and Teams all live in module-level `Map`s /
  arrays in `main.ts`. Seed a small fixture set on boot:
  - Teams: `Platform`, `Infra`.
  - Manager User: `manager` (password: `manager123`)
  - Platform Agent User: `platform_agent` (password: `agent123`)
  - Infra Agent User: `infra_agent` (password: `agent123`)
- **Domain invariants are non-negotiable.** Re-read §6 of `docs/incident-desk-domain.md` before touching any mutating
  route. In particular:
  - Every state-changing operation on an incident **must** produce an `ActivityEvent`.
  - Incident creation and its initial `created` event are a single atomic act.
  - Agents may only read/mutate incidents owned by their own team; only Managers may reassign across teams.
- **HTML escaping is mandatory** anywhere user-supplied content is rendered. Write a small `escapeHtml` helper in
  `main.ts` and use it consistently.

---

## 6. Health Check Contract

`GET /health` **must** always:

- Return HTTP 200.
- Have a body that starts with `OK` (e.g. `OK 1716480000000`).
- Never serve a cached or stale response — include a fresh timestamp.

The smoke test, CI, and post-publish container check all depend on this. Do not remove, rename, or gate this endpoint
behind auth.

---

## 7. Running & Verifying

All everyday commands go through Taskfile so that the local workflow and CI workflow are identical.

```bash
task             # list available tasks
task start       # run the server on PORT (default 3000)
task fmt         # deno fmt
task test:smoke  # boot server, poll /health, assert OK, stop server
task tag         # print the computed container tag for HEAD
task docker:publish   # login + build + push (requires CI_REGISTRY_* env vars)
```

Before declaring any task in `PLAN.md` done you **must** run `task test:smoke` and confirm it exits 0.

---

## 8. Container & Publishing

- **Image:** `docker.io/wayanjimmy/jimboylabs-deno-starter`
- **Tag format:** `<sanitized-branch>-<short-sha>-<commit-datetime>`
  - `/` in branch names is replaced with `-`
  - Examples:
    - `antigravity/gemini-3.5-flash` → `:antigravity-gemini-3.5-flash-a1b2c3d-20260523120000`
    - `pi/deepseek-v4-flash` → `:pi-deepseek-v4-flash-…`
    - `pi/mimo-v2.5-pro` → `:pi-mimo-v2.5-pro-…`
- Build with `podman build --format=docker` (handled by Taskfile).
- The Forgejo `Docker` workflow is **manual** (`workflow_dispatch`). Do not change it to trigger on push.

---

## 9. Environment Variables

| Variable               | Purpose                                        | Default                         |
| ---------------------- | ---------------------------------------------- | ------------------------------- |
| `PORT`                 | Port Fastify listens on                        | `3000`                          |
| `HMAC_SECRET`          | Secret for session + CSRF cookie signing       | _(required once sessions land)_ |
| `CI_REGISTRY_USER`     | docker.io username (for `task docker:publish`) | —                               |
| `CI_REGISTRY_PASSWORD` | docker.io password / token                     | —                               |

Read env vars via `Deno.env.get('NAME')`. Provide sensible defaults where safe; fail loudly when a required secret is
missing.

---

## 10. Definition of Done (per PLAN.md task)

A task is done when **all** of the following are true:

1. The change lives in `main.ts` (plus static assets under `public/` if needed).
2. `task fmt` produces no diff.
3. `task test:smoke` exits 0.
4. The change respects every invariant in `docs/incident-desk-domain.md`.
5. No new files have been added outside the allowlist in §3.
6. No comments, no JSDoc, no dead code introduced.
