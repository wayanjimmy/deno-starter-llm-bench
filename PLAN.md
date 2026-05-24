# PLAN.md — Incident Desk Implementation Backlog

Ordered, incremental tasks for building the **Incident Desk** product (see `docs/incident-desk-domain.md`) on top of the
baseline scaffold. Follow the rules in `AGENTS.md` for every task.

All persistence is **in-memory** (Maps + arrays inside `main.ts`). State resets on restart — this is intentional.

Each task's _Done_ condition assumes:

- `task fmt` produces no diff.
- `task test:smoke` exits 0.
- All domain invariants from §6 of the domain doc still hold.

---

## Phase A — Foundations

### 1. HTML rendering helpers

Add a tiny `html` tagged-template helper and an `escapeHtml(value)` function in `main.ts`. All user-supplied content
rendered into HTML must go through `escapeHtml`. Refactor the existing `/` page to use the helper.

### 2. Static asset route

Serve everything under `public/` at `/public/*` with appropriate content-types. Confirm `/public/app.js` loads from the
home page.

### 3. Layout function

Add a single `layout({ title, body })` function that returns the full HTML document (doctype, `<head>`, oat.ink CSS
link, `<main class="container">`). All future pages call it. Consult `docs/oat-ui-reference.md` for the CDN `<link>` /
`<script>` tags, theme variables, and the semantic HTML patterns to use across all subsequent views.

### 4. Flash messages

Implement signed, short-lived cookie-based flash messages (success / error) displayed at the top of the layout.

---

## Phase B — Identity & Sessions

### 5. Password hashing

Implement `hashPassword(plain)` and `verifyPassword(plain, hash)` using `scrypt` from `node:crypto`. Store hash + salt
as a single encoded string.

### 6. HMAC-signed session cookies

Implement `signCookie(value)` / `verifyCookie(signed)` using `HMAC_SECRET`. Session payload encodes the user id only. No
server-side session table.

### 7. CSRF tokens

For every form-rendering route, embed a signed CSRF token in a hidden input. For every mutating route, validate it.
Reject mismatches with HTTP 403.

### 8. In-memory users + teams seed

On boot, populate:

- Teams: `Platform`, `Infra`.
- Users: at least one Agent per team plus one Manager. Hash demo passwords with `hashPassword`.

### 9. `POST /register`, `GET/POST /login`, `POST /signout`

SSR forms. Registration assigns the user to a team (chosen from seeded teams) with the `Agent` role by default. Login
sets the session cookie. Signout clears it. All forms work without JavaScript.

### 10. `requireUser` middleware

Reject unauthenticated requests on protected routes with a redirect to `/login`.

---

## Phase C — Authorization

### 11. Role + team scoping middleware

Add `requireAgentOfTeam(incident)` and `requireManager` helpers. Apply them uniformly to every mutating route on an
incident, matching the permission table in §4.3 of the domain doc.

### 12. 403 + 404 pages

Render small SSR error pages that respect the layout.

---

## Phase D — Incident Lifecycle

### 13. Incident store + types

Add `Incident`, `Comment`, `ActivityEvent` TypeScript types and module-level Maps (`incidents`, `commentsByIncident`,
`eventsByIncident`).

### 14. Atomic incident creation

`POST /incidents` creates an incident **and** its initial `created` ActivityEvent in a single synchronous step. There
must be no code path that yields an incident without its `created` event.

### 15. `GET /incidents` — list

Renders the list scoped to the current user's permissions:

- Agent: only own-team incidents.
- Manager: all incidents. Include severity and status filters as `<form method="get">` controls so the page works
  without JavaScript.

### 16. Progressive debounced search

Enhance the list page's search input with debounced live filtering via `public/app.js`. Without JS, submitting the form
must still filter.

### 17. `GET /incidents/:id` — detail

Show incident metadata, comments thread, and full ActivityEvent timeline. Enforce read scoping.

### 18. `POST /incidents/:id/status`

Change status, append a `status_changed` ActivityEvent recording the previous and new status.

### 19. `POST /incidents/:id/comments`

Append a comment + a `commented` ActivityEvent. Render comment bodies with `escapeHtml`. Confirm injected `<script>`
strings render as literal text.

### 20. `POST /incidents/:id/reassign`

Reassign owning team. Only Managers may reassign across teams. Always append a `reassigned` ActivityEvent recording
from-team and to-team.

---

## Phase E — Manager Views

### 21. Manager dashboard

`GET /dashboard` (Manager only) — cross-team aggregate counts by status and severity, plus a recent-activity feed.

### 22. Audit view per incident

`GET /incidents/:id/audit` — chronological, plain-text rendering of every ActivityEvent for the incident (still
HTML-escaped). Read-only.

---

## Out of scope (do not implement on baseline branches)

The eight seeded defects described in §8 of `docs/incident-desk-domain.md` (SEC-1, SEC-2, PERF-1, PERF-2, REL-1, REL-2,
DX-1, DX-2) are **not** to be introduced on model implementation branches. Those defects exist for audit-and-fix
exercises and live on separate branches.
