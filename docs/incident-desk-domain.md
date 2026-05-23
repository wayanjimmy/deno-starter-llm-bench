# Incident Desk — Domain Documentation

## 1. Overview

**Incident Desk** is an internal incident management application used as a practice lab for _audit-and-fix_ interview
exercises. The product supports multiple sub-teams (e.g., **Platform**, **Infra**) collaborating on the triage and
resolution of operational incidents.

The application is intentionally designed to look and feel like a small, real-world line-of-business tool — large enough
to surface meaningful cross-cutting concerns (authorization, performance, reliability, developer experience), but small
enough that the entire domain can be reasoned about during a single interview session.

---

## 2. Purpose & Goals

- Provide a realistic but compact incident management surface area for practicing **audit, review, and refactor**
  workflows.
- Offer a curated set of intentionally seeded defects that span multiple quality dimensions (security, performance,
  reliability, DX).
- Force candidates to reason about responsibilities that cross **team boundaries** and **role boundaries**, rather than
  purely local code changes.

The lab is **not** intended to be a production-ready incident tool — it is a controlled environment for evaluating
audit-and-fix capabilities.

---

## 3. Domain Model

The domain centers on a small number of tightly related entities. Each entity has a clearly defined role within the
incident lifecycle.

### 3.1 Entities

#### User

Represents a person interacting with the system. Every action in the system is performed in the context of a user.

Key attributes (conceptual):

- Identity (who they are)
- Team membership (which sub-team they belong to, e.g., Platform or Infra)
- Role (see _Actors & Permissions_ below)

#### Incident

The central aggregate of the domain. An incident represents a piece of operational work that must be triaged,
investigated, and resolved by a team.

Key attributes (conceptual):

- **Title** — short human-readable label
- **Description** — longer narrative context
- **Severity** — `low`, `medium`, `high`
- **Status** — `open`, `in_progress`, `resolved`
- **Owning team** — the team currently responsible for the incident

#### Comment

A user-authored annotation attached to an incident. Comments form the running discussion thread used by responders to
coordinate and document their work.

#### ActivityEvent

An append-only audit record describing something that happened to an incident. Activity events form an immutable
timeline used for accountability and post-incident review.

Examples of lifecycle events captured:

- `created` — the incident was opened
- `status_changed` — its status moved between states
- `reassigned` — the owning team changed
- `commented` — a comment was added

### 3.2 Relationships

```diagram
╭──────╮ owns        ╭──────────╮ has many   ╭──────────╮
│ Team │────────────▶│ Incident │───────────▶│ Comment  │
╰──────╯             ╰────┬─────╯            ╰──────────╯
                          │
                          │ has many
                          ▼
                  ╭────────────────╮
                  │ ActivityEvent  │   (append-only)
                  ╰────────────────╯

╭──────╮ member of   ╭──────╮
│ User │────────────▶│ Team │
╰──────╯             ╰──────╯
```

- An **Incident** belongs to exactly one **Team** at any given time (ownership can change via reassignment).
- An **Incident** has many **Comments** and many **ActivityEvents**.
- A **User** belongs to a team and acts on incidents according to their role.

---

## 4. Actors & Permissions

Two roles exist in the domain. The role determines the scope of incidents a user may see and act upon.

### 4.1 Agent

- Scoped to a **single team**.
- May view and act on incidents owned by their own team.
- May create incidents, comment, change status, and (where allowed by invariants) reassign within their permitted scope.
- Must not see or modify incidents belonging to other teams.

### 4.2 Manager

- Has **cross-team** visibility.
- May view and act on incidents across all teams.
- Used to model escalations, reassignments across team boundaries, and oversight workflows.

### 4.3 Permission Summary

| Capability                         | Agent (own team) | Manager |
| ---------------------------------- | ---------------- | ------- |
| View incidents                     | ✅               | ✅      |
| Create incidents                   | ✅               | ✅      |
| Comment on incidents               | ✅               | ✅      |
| Change incident status             | ✅               | ✅      |
| Reassign incidents within own team | ✅               | ✅      |
| Reassign incidents across teams    | ❌               | ✅      |
| View incidents from other teams    | ❌               | ✅      |

---

## 5. Use Cases

The primary use cases supported by the domain are:

1. **Triage incoming incidents** — a new incident is created, assigned a severity, and routed to a team.
2. **Investigate an incident** — responders add comments and update the status as they progress.
3. **Reassign an incident** — ownership of an incident moves to a different team (typically by a manager).
4. **Resolve an incident** — the incident is marked as resolved once work is complete.
5. **Audit incident history** — any authorized user can inspect the full activity timeline of an incident.

Each use case is expected to produce **at least one ActivityEvent**, so that the audit trail accurately reflects what
happened.

---

## 6. Domain Invariants

The following invariants define what it means for the domain to be in a valid state. They apply regardless of how the
system is implemented.

### 6.1 Authorization Invariants

- **Team scoping**: An agent may only read or mutate incidents owned by their own team.
- **Role-gated actions**: Cross-team reassignment is restricted to managers.
- **No silent escalation**: Permission checks apply uniformly to all mutating operations on an incident.

### 6.2 Lifecycle Invariants

- An incident always has exactly one **status** drawn from `{open, in_progress, resolved}`.
- An incident always has exactly one **severity** drawn from `{low, medium, high}`.
- An incident always has exactly one **owning team**.

### 6.3 Auditability Invariants

- Every state-changing operation on an incident **must** produce a corresponding `ActivityEvent`.
- Activity events are **append-only**; they are never modified or deleted.
- The creation of an incident and its initial `created` activity event are conceptually a single atomic act — an
  incident must never exist without its creation event, and vice versa.

### 6.4 Integrity Invariants

- Comments are always associated with an existing incident and an identified author.
- All entity references (e.g., `incident.team`, `comment.author`) must resolve to existing entities.

---

## 7. Bounded Vocabulary

To keep the domain language consistent, the following terms have a single, well-defined meaning within Incident Desk:

| Term          | Meaning                                                                |
| ------------- | ---------------------------------------------------------------------- |
| Incident      | A unit of operational work to be triaged and resolved.                 |
| Severity      | The urgency of an incident: `low`, `medium`, or `high`.                |
| Status        | The lifecycle state of an incident: `open`, `in_progress`, `resolved`. |
| Team          | A group of agents responsible for a set of incidents (e.g., Platform). |
| Agent         | A team-scoped user who works on incidents.                             |
| Manager       | A cross-team user with elevated authority.                             |
| Comment       | A user-authored annotation on an incident.                             |
| ActivityEvent | An append-only audit record describing something that happened.        |
| Reassignment  | Transferring ownership of an incident to a different team.             |

---

## 8. Seeded Defects (Audit Targets)

Incident Desk ships with **eight intentionally seeded defects** across four quality dimensions. These defects exist for
interview candidates to discover, explain, and remediate. They are documented here at the domain level (what is wrong,
conceptually) rather than at the implementation level.

### 8.1 Security

- **SEC-1 — Broken authorization on reassignment.** The reassignment use case does not enforce the role and team-scoping
  invariants, allowing unauthorized users to change an incident's owning team.
- **SEC-2 — Stored XSS in comment rendering.** Comment content is rendered without proper escaping, violating the
  integrity of the comment thread and exposing other users to injected content.

### 8.2 Performance

- **PERF-1 — N+1 access pattern when listing incidents.** Listing incidents triggers a per-incident lookup for derived
  data (e.g., latest comment), causing performance to degrade linearly with the size of the list.
- **PERF-2 — Noisy search and filtering on the client.** The incident list's search/filter behavior reacts on every
  keystroke without debouncing and depends on unstable inputs, producing excessive work and inconsistent results.

### 8.3 Reliability

- **REL-1 — Non-atomic incident creation.** Creating an incident and recording its initial activity event are not
  performed atomically, violating the _auditability invariant_ that an incident and its `created` event must always
  coexist.
- **REL-2 — Aggressive deadlines and opaque error mapping.** Inter-service calls use overly tight deadlines and surface
  failures as generic errors, hiding the true cause and producing flaky behavior under normal load.

### 8.4 Developer Experience

- **DX-1 — Contract drift.** Changes to the shared service contract are not enforced by the build, allowing the
  implementations on either side to drift apart silently.
- **DX-2 — Shared state between environments.** Development and test environments share underlying state, causing test
  runs to be affected by — and to pollute — development data.

---

## 9. Out of Scope

Topics intentionally **not** covered by this document:

- The physical system architecture (tiers, services, transports).
- The repository layout, build tooling, or codegen pipelines.
- Specific data schemas, API shapes, or wire formats.

These concerns exist in the project, but are deliberately omitted here so that this document remains a **high-level
domain reference** that survives implementation changes.
