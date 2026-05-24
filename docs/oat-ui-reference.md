# oat.ink UI Library Reference

Source: [github.com/knadh/oat](https://github.com/knadh/oat)  
Live docs: [oat.ink](https://oat.ink)

oat is a small semantic HTML, CSS, and JavaScript UI library with zero runtime dependencies. It is a good fit for this repository because the app renders HTML strings on the server, uses vanilla JavaScript only for progressive enhancement, and already loads oat from a CDN.

The project is currently pre-1.0, so class names, APIs, and behavior can change before a stable v1 release.

## Installation

Use the CDN in server-rendered HTML:

```html
<link rel="stylesheet" href="https://unpkg.com/@knadh/oat/oat.min.css">
<script src="https://unpkg.com/@knadh/oat/oat.min.js" defer></script>
```

The JavaScript file is only required for enhanced components such as tabs, dropdowns, sidebar toggles, tooltips, and toasts. Basic typography, forms, buttons, cards, tables, alerts, badges, dialogs, details, progress, and meter styling work from CSS alone.

For self-hosting, download the built files from the package or the `gh-pages` branch:

```sh
wget https://raw.githubusercontent.com/knadh/oat/refs/heads/gh-pages/oat.min.css
wget https://raw.githubusercontent.com/knadh/oat/refs/heads/gh-pages/oat.min.js
```

## Minimal page

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Incident Desk</title>
    <link rel="stylesheet" href="https://unpkg.com/@knadh/oat/oat.min.css">
    <script src="https://unpkg.com/@knadh/oat/oat.min.js" defer></script>
  </head>
  <body>
    <main class="container">
      <h1>Incident Desk</h1>
      <p>Server-rendered HTML styled by oat.</p>
      <button>Create incident</button>
    </main>
  </body>
</html>
```

## Design approach

oat styles native HTML first. Prefer semantic elements before adding custom classes:

- `<button>` for actions.
- `<a class="button">` only when navigation should look like a button.
- `<article class="card">` for grouped content.
- `<div role="alert">` for feedback messages.
- `<details>` and `<summary>` for accordions.
- `<dialog>` for modal interactions.
- `<progress>` and `<meter>` for numeric indicators.
- `<table>` wrapped in `<div class="table">` for responsive tables.

Its CSS is organized with cascade layers:

- `theme`: CSS custom properties.
- `base`: semantic element styling.
- `components`: class and attribute based components.
- `animations`: built-in entry and exit animations.
- `utilities`: layout and spacing helpers.

Styles loaded after oat normally override oat without `!important`.

## Theme variables

Override variables in a stylesheet loaded after oat:

```css
:root {
  --primary: #574747;
  --primary-foreground: #fafafa;
  --background: #ffffff;
  --foreground: #18181b;
  --border: #d4d4d8;
  --ring: #574747;
  --radius-medium: 0.5rem;
}
```

Important color variables:

| Variable | Purpose |
| --- | --- |
| `--background` | Page background |
| `--foreground` | Main text color |
| `--card` | Card background |
| `--card-foreground` | Card text color |
| `--primary` | Primary actions and links |
| `--primary-foreground` | Text on primary actions |
| `--secondary` | Secondary action background |
| `--secondary-foreground` | Secondary action text |
| `--muted` | Muted surface background |
| `--muted-foreground` | Muted text |
| `--faint` | Very subtle background |
| `--faint-foreground` | Very subtle text |
| `--accent` | Hover and accent surfaces |
| `--danger` | Error and destructive actions |
| `--success` | Success state |
| `--warning` | Warning state |
| `--border` | Borders |
| `--input` | Input borders |
| `--ring` | Focus ring |

Other useful variables:

- `--space-1` through `--space-18` for spacing.
- `--text-1` through `--text-8` for typography.
- `--font-sans` and `--font-mono`.
- `--radius-small`, `--radius-medium`, `--radius-large`, and `--radius-full`.
- `--shadow-small`, `--shadow-medium`, and `--shadow-large`.
- `--transition-fast` and `--transition`.
- `--z-dropdown` and `--z-modal`.

## Dark mode

oat supports system light and dark mode with modern CSS color features.

Force dark mode on a page:

```html
<body data-theme="dark">
```

Customize dark mode:

```css
[data-theme="dark"] {
  --background: #0a0a0f;
  --foreground: #f0f0f5;
  --primary: #7c6ff5;
  --primary-foreground: #ffffff;
}
```

## Typography

Headings, paragraphs, links, lists, inline code, code blocks, blockquotes, horizontal rules, and marked text are styled automatically.

```html
<h1>Heading 1</h1>
<h2>Heading 2</h2>
<p>A paragraph with <strong>bold</strong>, <em>italic</em>, and <a href="/">a link</a>.</p>
<p>Inline <code>code</code>.</p>
<pre><code>const status = 'open'</code></pre>
<blockquote>A blockquote.</blockquote>
<hr>
<ul>
  <li>First item</li>
  <li>Second item</li>
</ul>
<mark>Highlighted text</mark>
```

## Buttons

Native `<button>` elements are primary buttons by default.

```html
<button>Primary</button>
<button data-variant="secondary">Secondary</button>
<button data-variant="danger">Danger</button>
<button class="outline">Outline</button>
<button class="ghost">Ghost</button>
<button class="small">Small</button>
<button class="large">Large</button>
<button class="icon" aria-label="Close">×</button>
<a href="/incidents/new" class="button">Link button</a>
```

Button options:

| Attribute or class | Effect |
| --- | --- |
| No attribute | Primary filled button |
| `data-variant="secondary"` | Secondary filled button |
| `data-variant="danger"` | Destructive filled button |
| `.outline` | Transparent button with border |
| `.ghost` | Transparent button without border |
| `.small` | Smaller button |
| `.large` | Larger button |
| `.icon` | Square icon-only button |
| `disabled` | Disabled state |

Button groups use `menu.buttons`:

```html
<menu class="buttons">
  <li><button class="outline">Open</button></li>
  <li><button class="outline">Acknowledged</button></li>
  <li><button class="outline">Resolved</button></li>
</menu>
```

## Forms

Form controls are styled automatically. Prefer `data-field` wrappers for labels, spacing, hints, and errors.

```html
<form method="post" action="/incidents">
  <label data-field>
    Title
    <input name="title" required placeholder="API latency spike">
  </label>

  <label data-field>
    Severity
    <select name="severity" required>
      <option value="sev1">SEV1</option>
      <option value="sev2">SEV2</option>
      <option value="sev3">SEV3</option>
    </select>
  </label>

  <label data-field>
    Description
    <textarea name="description" rows="5"></textarea>
    <small data-hint>Include symptoms, affected services, and customer impact.</small>
  </label>

  <label data-field>
    <input type="checkbox" name="notify"> Notify the owning team
  </label>

  <button type="submit">Create incident</button>
</form>
```

Validation state:

```html
<div data-field="error">
  <label for="title">Title</label>
  <input id="title" name="title" aria-invalid="true" aria-describedby="title-error">
  <div id="title-error" class="error" role="status">Title is required.</div>
</div>
```

Input groups:

```html
<fieldset class="group">
  <legend>Search</legend>
  <input type="search" name="q" placeholder="Incident title">
  <button>Search</button>
</fieldset>
```

Switches use a checkbox with `role="switch"`:

```html
<label>
  <input type="checkbox" role="switch" checked> Email notifications
</label>
```

## Cards

Use cards for grouped content, summary panels, forms, and dashboard widgets.

```html
<article class="card">
  <header>
    <h3>API latency spike</h3>
    <p class="text-light">Owned by Platform</p>
  </header>
  <p>Elevated p95 latency on the public API.</p>
  <footer class="hstack justify-end">
    <a href="/incidents/inc-1" class="button outline">View</a>
    <button>Acknowledge</button>
  </footer>
</article>
```

## Alerts

Use `role="alert"` with optional variants.

```html
<div role="alert">Neutral information.</div>
<div role="alert" data-variant="success"><strong>Saved.</strong> Changes were applied.</div>
<div role="alert" data-variant="warning"><strong>Warning.</strong> Review this incident.</div>
<div role="alert" data-variant="error"><strong>Error.</strong> The request failed.</div>
<div role="alert" data-variant="danger"><strong>Error.</strong> The request failed.</div>
```

## Badges

Use badges for status, severity, role, or team labels.

```html
<span class="badge">Open</span>
<span class="badge" data-variant="secondary">Assigned</span>
<span class="badge" data-variant="success">Resolved</span>
<span class="badge" data-variant="warning">SEV2</span>
<span class="badge" data-variant="danger">SEV1</span>
<span class="badge outline">Platform</span>
```

## Tables

Wrap tables in `.table` for responsive horizontal scrolling.

```html
<div class="table">
  <table>
    <thead>
      <tr>
        <th>Incident</th>
        <th>Severity</th>
        <th>Status</th>
        <th>Team</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><a href="/incidents/inc-1">API latency spike</a></td>
        <td><span class="badge" data-variant="warning">SEV2</span></td>
        <td><span class="badge">Open</span></td>
        <td>Platform</td>
      </tr>
    </tbody>
  </table>
</div>
```

## Grid and layout

Use `.container`, `.row`, and `.col-{n}` for a 12-column grid. On small screens, the grid collapses.

```html
<div class="container">
  <div class="row">
    <article class="card col-4">One third</article>
    <article class="card col-4">One third</article>
    <article class="card col-4">One third</article>
  </div>
</div>
```

Grid helpers:

| Class | Purpose |
| --- | --- |
| `.container` | Centered max-width wrapper |
| `.row` | 12-column grid row |
| `.col-1` through `.col-12` | Column span |
| `.offset-1` through `.offset-6` | Column offset |
| `.col-end` | Pin column to end |

Useful layout utility classes:

| Class | Effect |
| --- | --- |
| `.hstack` | Horizontal flex row with gap and wrapping |
| `.vstack` | Vertical flex column with gap |
| `.flex` | `display: flex` |
| `.flex-col` | Column direction |
| `.items-center` | Align items center |
| `.justify-center` | Center content |
| `.justify-between` | Space between content |
| `.justify-end` | Align content to end |
| `.gap-1`, `.gap-2`, `.gap-4` | Gap utilities |
| `.mt-2`, `.mt-4`, `.mt-6` | Top margin utilities |
| `.mb-2`, `.mb-4`, `.mb-6` | Bottom margin utilities |
| `.p-4` | Padding |
| `.w-100` | Full width |
| `.text-light` | Muted text |
| `.text-lighter` | Fainter text |
| `.align-left`, `.align-center`, `.align-right` | Text alignment |
| `.unstyled` | Remove default list or link styling |

## Avatars

Use `figure[data-variant="avatar"]` with an image, initials, or nested figures for a group.

```html
<figure data-variant="avatar" aria-label="Jane Doe">
  <abbr title="Jane Doe">JD</abbr>
</figure>

<figure data-variant="avatar" class="small" aria-label="Team">
  <figure data-variant="avatar" aria-label="Alice"><abbr title="Alice">A</abbr></figure>
  <figure data-variant="avatar" aria-label="Bob"><abbr title="Bob">B</abbr></figure>
</figure>
```

Size classes are `.small`, default, and `.large`.

## Accordions

Use native details and summary. Use a shared `name` attribute to make a group exclusive.

```html
<details>
  <summary>What happened?</summary>
  <p>The API returned elevated 5xx responses.</p>
</details>

<details name="incident-sections" open>
  <summary>Summary</summary>
  <p>Current impact and mitigation.</p>
</details>
<details name="incident-sections">
  <summary>Timeline</summary>
  <p>Activity events and comments.</p>
</details>
```

## Progress and meter

```html
<progress value="60" max="100"></progress>
<meter value="0.8" min="0" max="1" low="0.3" high="0.7" optimum="1"></meter>
```

Use `<progress>` for task completion and `<meter>` for scalar measurements with low/high/optimum ranges.

## Loading spinners

Add `aria-busy="true"` and optionally set `data-spinner`.

```html
<div aria-busy="true"></div>
<div aria-busy="true" data-spinner="small"></div>
<div aria-busy="true" data-spinner="large"></div>
<button aria-busy="true" data-spinner="small" disabled>Saving…</button>

<article class="card" aria-busy="true" data-spinner="large overlay">
  <header><h3>Loading incident</h3></header>
</article>
```

## Skeletons

Use skeletons for loading placeholders.

```html
<div role="status" class="skeleton line"></div>
<div role="status" class="skeleton box"></div>
```

## Breadcrumbs

Use semantic navigation with oat utilities.

```html
<nav aria-label="Breadcrumb">
  <ol class="unstyled hstack" style="font-size: var(--text-7)">
    <li><a href="/" class="unstyled">Home</a></li>
    <li aria-hidden="true">/</li>
    <li><a href="/incidents" class="unstyled">Incidents</a></li>
    <li aria-hidden="true">/</li>
    <li><a href="#" class="unstyled" aria-current="page"><strong>API latency spike</strong></a></li>
  </ol>
</nav>
```

## Pagination

Pagination uses `menu.buttons`.

```html
<nav aria-label="Pagination">
  <menu class="buttons">
    <li><a href="?page=1" class="button outline small">Previous</a></li>
    <li><a href="?page=1" class="button outline small">1</a></li>
    <li><a href="?page=2" class="button small" aria-current="page">2</a></li>
    <li><a href="?page=3" class="button outline small">3</a></li>
    <li><a href="?page=3" class="button outline small">Next</a></li>
  </menu>
</nav>
```

## Tooltips

Use the native `title` attribute. oat JavaScript converts titles to enhanced CSS tooltips. Without JavaScript, browser-native tooltips still work.

```html
<button title="Save your changes">Save</button>
<button title="Delete this incident" data-tooltip-placement="bottom" data-variant="danger">Delete</button>
```

Supported placements are `top`, `bottom`, `left`, and `right`. Replaced elements such as images should be wrapped in a parent with the `title` attribute.

## Tabs

Tabs are a Web Component and require `oat.min.js`.

```html
<ot-tabs>
  <div role="tablist">
    <button role="tab">Summary</button>
    <button role="tab">Timeline</button>
    <button role="tab">Comments</button>
  </div>
  <div role="tabpanel">
    <h3>Summary</h3>
    <p>Incident details.</p>
  </div>
  <div role="tabpanel">
    <h3>Timeline</h3>
    <p>Activity events.</p>
  </div>
  <div role="tabpanel">
    <h3>Comments</h3>
    <p>Team discussion.</p>
  </div>
</ot-tabs>
```

JavaScript API:

```js
const tabs = document.querySelector('ot-tabs')
tabs.activeIndex = 2
tabs.addEventListener('ot-tab-change', (event) => {
  console.log(event.detail.index)
  console.log(event.detail.tab)
})
```

Keyboard support includes left and right arrow navigation.

## Dropdowns

Dropdowns are a Web Component and require `oat.min.js`. They use the Popover API and automatically manage positioning and `aria-expanded`.

```html
<ot-dropdown>
  <button popovertarget="incident-actions" class="outline">Actions</button>
  <menu popover id="incident-actions">
    <button role="menuitem">Assign to me</button>
    <button role="menuitem">Mark resolved</button>
    <hr>
    <button role="menuitem">Escalate</button>
  </menu>
</ot-dropdown>
```

The menu supports arrow keys plus Home and End navigation.

## Dialogs

Use native dialogs. oat JavaScript polyfills `command` and `commandfor` where needed.

```html
<button commandfor="resolve-dialog" command="show-modal">Resolve incident</button>

<dialog id="resolve-dialog" closedby="any">
  <form method="dialog">
    <header>
      <h3>Resolve incident</h3>
      <p>Confirm that customer impact has ended.</p>
    </header>
    <label data-field>
      Resolution note
      <textarea name="resolution"></textarea>
    </label>
    <footer class="hstack justify-end">
      <button type="button" commandfor="resolve-dialog" command="close" class="outline">Cancel</button>
      <button value="confirm">Resolve</button>
    </footer>
  </form>
</dialog>
```

The `closedby="any"` attribute allows backdrop click close in browsers that support it. Dialogs still close with Escape or explicit buttons in other browsers.

## Toasts

Toasts require `oat.min.js` and are exposed as `window.ot.toast`.

```js
ot.toast('Incident created')
ot.toast('Incident created', 'Saved', { variant: 'success' })
ot.toast('Unable to save incident', 'Error', { variant: 'danger', placement: 'bottom-center' })
ot.toast('Review escalation policy', 'Warning', { variant: 'warning', duration: 8000 })
ot.toast('Persistent message', '', { duration: 0 })
```

Options:

| Option | Default | Values |
| --- | --- | --- |
| `variant` | Empty | `success`, `danger`, `warning` |
| `placement` | `top-right` | `top-left`, `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right` |
| `duration` | `4000` | Milliseconds; `0` means persistent |

Custom toast from a template:

```html
<template id="undo-toast">
  <output class="toast" data-variant="success">
    <h6 class="toast-title">Incident updated</h6>
    <p>The status changed to acknowledged.</p>
    <button data-variant="secondary" class="small" onclick="this.closest('.toast').remove()">Undo</button>
  </output>
</template>

<button onclick="ot.toast.el(document.querySelector('#undo-toast'), { duration: 8000 })">Show toast</button>
```

Clear toasts:

```js
ot.toast.clear()
ot.toast.clear('top-right')
```

## Sidebar layout

Use sidebar layout for app shells and admin pages. It requires `oat.min.js` for mobile toggle behavior.

```html
<body data-sidebar-layout>
  <nav data-topnav>
    <button data-sidebar-toggle aria-label="Toggle menu" class="outline">☰</button>
    <span>Incident Desk</span>
  </nav>

  <aside data-sidebar>
    <header>Incident Desk</header>
    <nav>
      <ul>
        <li><a href="/incidents" aria-current="page">Incidents</a></li>
        <li><a href="/teams">Teams</a></li>
        <li>
          <details open>
            <summary>Filters</summary>
            <ul>
              <li><a href="/incidents?status=open">Open</a></li>
              <li><a href="/incidents?status=resolved">Resolved</a></li>
            </ul>
          </details>
        </li>
      </ul>
    </nav>
    <footer>
      <button class="outline w-100">Sign out</button>
    </footer>
  </aside>

  <main>
    <h1>Incidents</h1>
  </main>
</body>
```

Set `data-sidebar-layout="always"` to make the sidebar collapsible at every screen width.

Sidebar attributes:

| Attribute | Element | Purpose |
| --- | --- | --- |
| `data-sidebar-layout` | Container or body | Enables layout |
| `data-sidebar-layout="always"` | Container or body | Toggle at all widths |
| `data-topnav` | Header or nav | Sticky top navigation |
| `data-sidebar` | Aside | Sidebar panel |
| `data-sidebar-toggle` | Button | Toggles sidebar |
| `data-sidebar-open` | Layout element | Applied by JS when open |

## Animations

Built-in animation classes:

| Class | Use case |
| --- | --- |
| `.animate-pop-in` | Dialogs and overlays |
| `.animate-slide-in` | Toasts and slide-in content |

Animations use modern CSS and respect `prefers-reduced-motion: reduce`.

```html
<dialog class="animate-pop-in" id="confirm-dialog">...</dialog>
```

## JavaScript API summary

The library exposes one global namespace:

```text
window.ot
  .toast(message, title?, options?)
  .toast.el(element, options?)
  .toast.clear(placement?)
```

Registered custom elements:

- `<ot-tabs>`
- `<ot-dropdown>`

Global progressive enhancements:

- Tooltip enhancement from `title` to `data-tooltip`.
- Sidebar toggle click handling.
- Dialog `command` and `commandfor` polyfill.
- Dialog backdrop support polyfill where needed.

## Recipes

### Incident summary card

```html
<article class="card">
  <header class="hstack justify-between items-center">
    <div>
      <h3>API latency spike</h3>
      <p class="text-light">Opened 12 minutes ago by Mina</p>
    </div>
    <span class="badge" data-variant="warning">SEV2</span>
  </header>
  <p>Public API p95 latency is above the alert threshold.</p>
  <footer class="hstack justify-between">
    <span class="badge outline">Platform</span>
    <a href="/incidents/inc-1" class="button small">Open</a>
  </footer>
</article>
```

### Incident list toolbar

```html
<form method="get" action="/incidents" class="hstack justify-between">
  <fieldset class="group">
    <legend>Search incidents</legend>
    <input type="search" name="q" placeholder="Search title or description">
    <button>Search</button>
  </fieldset>

  <menu class="buttons">
    <li><a href="/incidents?status=open" class="button outline small">Open</a></li>
    <li><a href="/incidents?status=acknowledged" class="button outline small">Acknowledged</a></li>
    <li><a href="/incidents?status=resolved" class="button outline small">Resolved</a></li>
  </menu>
</form>
```

### Empty state

```html
<article class="card align-center">
  <h3>No incidents found</h3>
  <p class="text-light">Try changing filters or create a new incident.</p>
  <footer class="hstack justify-center mt-4">
    <a href="/incidents/new" class="button">Create incident</a>
  </footer>
</article>
```

### Dashboard metric cards

```html
<div class="container">
  <div class="row">
    <article class="card col-4">
      <header class="hstack justify-between items-center">
        <h4>Open incidents</h4>
        <span class="badge" data-variant="warning">8</span>
      </header>
      <h2>8</h2>
      <p class="text-light">3 waiting for acknowledgement</p>
      <progress value="5" max="8"></progress>
    </article>

    <article class="card col-4">
      <header class="hstack justify-between items-center">
        <h4>Resolved today</h4>
        <span class="badge" data-variant="success">+4</span>
      </header>
      <h2>4</h2>
      <p class="text-light">Across Platform and Infra</p>
    </article>

    <article class="card col-4">
      <header class="hstack justify-between items-center">
        <h4>Escalation load</h4>
        <span class="badge">Normal</span>
      </header>
      <meter value="0.35" min="0" max="1" low="0.3" high="0.7" optimum="0"></meter>
    </article>
  </div>
</div>
```

## Browser requirements and caveats

oat targets modern evergreen browsers. Important features include:

- CSS cascade layers with `@layer`.
- CSS `light-dark()`.
- CSS `@starting-style`.
- CSS `:has()`.
- CSS `color-mix()`.
- Native `<dialog>`.
- Popover API.
- Custom Elements.
- CSS logical properties.

The JavaScript includes targeted polyfills for newer dialog command behavior, but oat is not designed for legacy browsers such as Internet Explorer or old Edge.

If JavaScript is disabled:

- CSS-only styling remains available.
- Native forms, buttons, links, tables, details, dialogs, progress, and meter elements still render.
- `<ot-tabs>`, `<ot-dropdown>`, enhanced tooltips, sidebar toggles, and toasts do not enhance.
- Native `title` tooltips still work.

## Source project structure

The upstream repository is organized around source CSS and JavaScript files plus a Zola documentation site:

```text
knadh/oat/
  src/
    css/
      00-base.css
      01-theme.css
      animations.css
      avatar.css
      button.css
      form.css
      table.css
      progress.css
      spinner.css
      grid.css
      card.css
      alert.css
      badge.css
      accordion.css
      tabs.css
      dialog.css
      dropdown.css
      toast.css
      sidebar.css
      skeleton.css
      tooltip.css
      utilities.css
    js/
      index.js
      base.js
      tabs.js
      dropdown.js
      tooltip.js
      sidebar.js
      toast.js
  docs/
    content/
    static/
  Makefile
  package.json
  README.md
```

## Upstream build workflow

The upstream project uses `make`, `esbuild`, and Zola.

Common upstream commands:

```sh
make dist
make css
make js
make clean
make publish
```

`make css` concatenates and minifies the CSS files into `dist/oat.min.css` and copies the result into the docs site. `make js` bundles `src/js/index.js` into `dist/oat.min.js` and copies it into the docs site.

To run upstream docs locally:

```sh
git clone https://github.com/knadh/oat
cd oat/docs
zola serve
```

## Guidance for this repository

- Keep pages functional with plain server-rendered HTML.
- Use oat semantic patterns before custom CSS.
- Use `class="card"`, badges, alerts, tables, forms, and utilities for most Incident Desk screens.
- Use oat JavaScript only as progressive enhancement.
- Do not rely on oat-only JavaScript for critical state-changing workflows; forms should still submit normally.
- Escape all user-provided content before rendering it into HTML.
