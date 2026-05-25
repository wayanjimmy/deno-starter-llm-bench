# Pico CSS Reference

Source: [github.com/picocss/pico](https://github.com/picocss/pico)\
Live docs: [picocss.com](https://picocss.com)\
Current target: Pico CSS v2 via CDN

Pico CSS is a minimal, semantic CSS framework. It is a good fit for this repository because the app renders HTML strings
on the server, works without client-side JavaScript, and should stay small enough to inspect in one read. Prefer native
HTML elements first, then use Pico's few utility classes and ARIA-driven states when the semantic element alone is not
enough.

## Installation

Use the pinned major-version CDN link in server-rendered HTML:

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">
```

Pico also publishes accent-colored builds. Use one of these only if the whole app should adopt that accent:

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.jade.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.blue.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.slate.min.css">
```

Other common accent names include `amber`, `cyan`, `fuchsia`, `green`, `grey`, `indigo`, `lime`, `orange`, `pink`,
`pumpkin`, `purple`, `red`, `sand`, `violet`, `yellow`, and `zinc`.

Do not add npm, bundlers, Sass compilation, or local package installs for Pico in this project. The CDN stylesheet is
enough.

## Minimal page

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Incident Desk</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">
  </head>
  <body>
    <main class="container">
      <h1>Incident Desk</h1>
      <p>Server-rendered HTML styled by Pico CSS.</p>
      <button>Create incident</button>
    </main>
  </body>
</html>
```

Use the class-based build shown above. It keeps layout explicit with `class="container"`, `class="grid"`,
`role="group"`, and related patterns.

## Design approach

Pico styles semantic HTML first. Prefer these elements before adding custom classes:

- `<main class="container">` for centered page content.
- `<header class="container">` and `<footer class="container">` for page chrome.
- `<nav>` with `<ul>` and `<li>` for navigation.
- `<article>` for cards and grouped content.
- `<form>`, `<fieldset>`, `<legend>`, `<label>`, `<input>`, `<select>`, and `<textarea>` for forms.
- `<details>` and `<summary>` for accordions.
- `<details class="dropdown">` for no-JavaScript dropdowns.
- `<dialog open>` for server-rendered modal states.
- `<figure class="overflow-auto"><table>…</table></figure>` for responsive tables.
- `<progress>` for progress indicators.
- ARIA attributes such as `aria-current`, `aria-invalid`, and `aria-busy` for visual state.

Pico does not require JavaScript for typography, layout, forms, buttons, cards, tables, accordions, dropdowns,
validation states, progress indicators, or basic dialogs.

## Layout

### Containers

```html
<header class="container">
  <nav>…</nav>
</header>

<main class="container">
  …
</main>

<footer class="container">
  <small>© Incident Desk</small>
</footer>
```

Use `container-fluid` only when a section should span the full viewport width:

```html
<section class="container-fluid">
  …
</section>
```

### Grid

`grid` creates equal-width columns and stacks on smaller screens:

```html
<div class="grid">
  <article>Open incidents</article>
  <article>Acknowledged incidents</article>
  <article>Resolved incidents</article>
</div>
```

For custom spans, add local CSS rather than inventing utility classes:

```css
.grid > .wide {
  grid-column: span 2;
}
```

### Overflow

Wrap wide content in `overflow-auto`, especially tables:

```html
<figure class="overflow-auto">
  <table>…</table>
</figure>
```

## Typography

Headings, paragraphs, lists, links, inline code, code blocks, blockquotes, horizontal rules, `mark`, `ins`, `del`,
`small`, `kbd`, `sub`, and `sup` are styled automatically.

Use `hgroup` for a heading with a subtitle:

```html
<hgroup>
  <h1>Incident Desk</h1>
  <p>Track ownership, severity, status, and response history.</p>
</hgroup>
```

Common content patterns:

```html
<p>A paragraph with <strong>important text</strong>, <em>emphasis</em>, and <a href="/incidents">a link</a>.</p>
<p>Inline <code>IncidentStatus</code> values are safe in prose.</p>
<pre><code>const status = 'open'</code></pre>
<blockquote>
  Keep incident history append-only.
  <footer>Incident Desk invariant</footer>
</blockquote>
```

## Links and buttons

Use real buttons for actions and links for navigation.

```html
<button>Primary</button>
<button class="secondary">Secondary</button>
<button class="contrast">Contrast</button>
<button class="outline">Outline</button>
<button class="outline secondary">Outline secondary</button>
<button disabled>Disabled</button>
```

Links can look like buttons when navigation should be visually prominent:

```html
<a href="/incidents/new" role="button">Create incident</a>
<a href="/incidents" role="button" class="secondary outline">Cancel</a>
```

Use `aria-busy="true"` for server-rendered loading states:

```html
<button aria-busy="true">Saving…</button>
<p aria-busy="true" aria-label="Loading incidents"></p>
```

Pico renders a CSS spinner for `aria-busy`. In an SSR-only app, the busy state changes on the next server response.

## Forms

Pico makes form controls full-width by default. Keep forms semantic and accessible.

```html
<form method="post" action="/incidents">
  <label for="title">Title</label>
  <input id="title" name="title" required placeholder="API latency spike">

  <label for="severity">Severity</label>
  <select id="severity" name="severity" required>
    <option value="" selected disabled>Select severity…</option>
    <option value="sev1">SEV1</option>
    <option value="sev2">SEV2</option>
    <option value="sev3">SEV3</option>
  </select>

  <label for="description">Description</label>
  <textarea id="description" name="description" rows="5"></textarea>
  <small>Include symptoms, affected services, and customer impact.</small>

  <button type="submit">Create incident</button>
</form>
```

Inline label form is also acceptable for compact controls:

```html
<label>
  <input type="checkbox" name="notify" value="yes">
  Notify the owning team
</label>
```

Use `fieldset` for grouped inputs:

```html
<fieldset>
  <legend>Status</legend>
  <label><input type="radio" name="status" value="open"> Open</label>
  <label><input type="radio" name="status" value="acknowledged"> Acknowledged</label>
  <label><input type="radio" name="status" value="resolved"> Resolved</label>
</fieldset>
```

Switches use native checkboxes with `role="switch"`:

```html
<label>
  <input type="checkbox" role="switch" name="emailNotifications" checked>
  Email notifications
</label>
```

Use `role="search"` for search forms and `role="group"` for compact input groups:

```html
<form method="get" action="/incidents" role="search">
  <input type="search" name="q" placeholder="Search incidents" aria-label="Search incidents">
  <button type="submit">Search</button>
</form>

<div role="group">
  <input name="invite" type="email" placeholder="agent@example.com">
  <button type="submit">Invite</button>
</div>
```

### Validation states

Set `aria-invalid` on the server after a failed submit:

```html
<label for="title">Title</label>
<input id="title" name="title" value="" aria-invalid="true" aria-describedby="title-error">
<small id="title-error">Title is required.</small>

<label for="team">Team</label>
<select id="team" name="team" aria-invalid="false">
  <option value="platform" selected>Platform</option>
</select>
<small>Team is valid.</small>
```

`aria-invalid="true"` renders an invalid border and icon. `aria-invalid="false"` renders a valid state. The adjacent
`small` element follows the state color.

## Tables

Use semantic table headings and wrap wide tables for mobile.

```html
<figure class="overflow-auto">
  <table class="striped">
    <thead>
      <tr>
        <th scope="col">Incident</th>
        <th scope="col">Severity</th>
        <th scope="col">Status</th>
        <th scope="col">Owner</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><a href="/incidents/inc_1">API latency spike</a></td>
        <td>SEV1</td>
        <td><mark>Open</mark></td>
        <td>Platform</td>
      </tr>
    </tbody>
  </table>
</figure>
```

Use `striped` only when row separation improves scanning.

## Navigation and breadcrumbs

Pico styles `nav` as a horizontal flex layout.

```html
<header class="container">
  <nav>
    <ul>
      <li><strong>Incident Desk</strong></li>
    </ul>
    <ul>
      <li><a href="/incidents" aria-current="page">Incidents</a></li>
      <li><a href="/login">Sign in</a></li>
    </ul>
  </nav>
</header>
```

Use `aria-current="page"` on the active route.

Breadcrumbs are also plain `nav` markup:

```html
<nav aria-label="breadcrumb">
  <ul>
    <li><a href="/incidents">Incidents</a></li>
    <li><a href="/incidents/inc_1" aria-current="page">API latency spike</a></li>
  </ul>
</nav>
```

For vertical navigation, place the `nav` inside `aside`:

```html
<aside>
  <nav>
    <ul>
      <li><a href="/incidents" aria-current="page">All incidents</a></li>
      <li><a href="/incidents/new">New incident</a></li>
    </ul>
  </nav>
</aside>
```

## Cards

`article` is Pico's card component.

```html
<article>
  <header>
    <h2>API latency spike</h2>
  </header>
  <p>Checkout latency is above the SEV1 threshold.</p>
  <footer>
    <a href="/incidents/inc_1" role="button">View</a>
    <a href="/incidents" role="button" class="secondary outline">Back</a>
  </footer>
</article>
```

Use cards for incident summaries, forms, confirmation panels, and grouped dashboard metrics.

## Accordions

Use native details and summary. They work without JavaScript.

```html
<details>
  <summary>Activity history</summary>
  <ol>
    <li>Created by Alice</li>
    <li>Status changed to acknowledged</li>
  </ol>
</details>

<details open>
  <summary>Current response</summary>
  <p>Platform is investigating database saturation.</p>
</details>
```

A summary can be styled as a button:

```html
<details>
  <summary role="button" class="secondary">Show filters</summary>
  <form method="get" action="/incidents">…</form>
</details>
```

## Dropdowns

Use `details.dropdown` for no-JavaScript dropdown menus.

```html
<details class="dropdown">
  <summary role="button" class="secondary">Actions</summary>
  <ul>
    <li><a href="/incidents/inc_1/edit">Edit</a></li>
    <li><a href="/incidents/inc_1/reassign">Reassign</a></li>
  </ul>
</details>
```

Select-like dropdowns are useful for navigation choices:

```html
<details class="dropdown">
  <summary>Newest first</summary>
  <ul>
    <li><a href="?sort=newest" aria-current="true">Newest first</a></li>
    <li><a href="?sort=oldest">Oldest first</a></li>
  </ul>
</details>
```

Limitations without JavaScript:

- Escape-key dismissal is inconsistent because native `details` behavior varies by browser.
- Menu state is not persisted unless the server renders `open`.
- Use links or forms in menu items so every action works after a full page navigation.

## Dialogs

Use native `dialog` for server-rendered modal states. Render `open` only when the route or query string says the modal
should be visible.

```html
<dialog open>
  <article>
    <header>
      <a href="/incidents/inc_1" aria-label="Close" rel="prev"></a>
      <h3>Resolve incident?</h3>
    </header>
    <p>This changes the incident status and records an activity event.</p>
    <footer>
      <a href="/incidents/inc_1" role="button" class="secondary outline">Cancel</a>
      <form method="post" action="/incidents/inc_1/resolve">
        <button type="submit">Resolve</button>
      </form>
    </footer>
  </article>
</dialog>
```

SSR limitations:

- Closing should navigate to a URL that renders the page without `open`.
- Without JavaScript, there is no Pico modal helper for scroll locking or animated open/close classes.
- Do not rely on a modal for critical access to a workflow; the underlying route should still work as a full page.

## Progress, meters, and loading

```html
<progress value="70" max="100"></progress>
<progress></progress>
<meter min="0" max="100" low="40" high="80" optimum="100" value="72">72%</meter>
```

Indeterminate progress uses CSS animation and respects reduced-motion preferences.

Use `aria-busy="true"` when a server-rendered response should indicate work is in progress:

```html
<section aria-busy="true">
  <h2>Importing incidents…</h2>
</section>
```

## Tooltips

Tooltips are CSS-only and use `data-tooltip`.

```html
<button data-tooltip="Creates an incident and records an activity event">Create</button>
<span data-tooltip="Managers can reassign across teams">Manager only</span>
<span data-tooltip="Appears below" data-placement="bottom">More info</span>
```

Tooltips trigger on hover and focus. Do not put essential instructions only in a tooltip; include critical information
in visible text too.

## Color schemes and themes

Pico follows the operating-system color scheme by default. Include this metadata:

```html
<meta name="color-scheme" content="light dark">
```

Force a theme when needed:

```html
<html lang="en" data-theme="light">
<html lang="en" data-theme="dark">
```

Scope a theme to a section:

```html
<section data-theme="dark">
  <article>Dark card inside a light page</article>
</section>
```

For SSR theme persistence, store the user choice in a signed cookie and render `data-theme` from the server. Do not
require client JavaScript for theme selection.

## Theme variables

Override Pico variables in CSS loaded after the CDN stylesheet or in a small `<style>` block in the layout.

```css
:root {
  --pico-font-family: system-ui, sans-serif;
  --pico-border-radius: 0.5rem;
  --pico-spacing: 1rem;
  --pico-primary: #0f766e;
  --pico-primary-background: #0f766e;
  --pico-primary-hover-background: #115e59;
  --pico-primary-focus: rgba(15, 118, 110, 0.25);
  --pico-primary-inverse: #ffffff;
}

[data-theme='dark'] {
  --pico-primary: #5eead4;
  --pico-primary-background: #0f766e;
}
```

Useful variables:

| Variable                                   | Purpose                               |
| ------------------------------------------ | ------------------------------------- |
| `--pico-font-family`                       | Main font stack                       |
| `--pico-font-family-monospace`             | Code font stack                       |
| `--pico-font-size`                         | Root font size                        |
| `--pico-line-height`                       | Base line height                      |
| `--pico-spacing`                           | General spacing unit                  |
| `--pico-block-spacing-vertical`            | Vertical spacing for block sections   |
| `--pico-block-spacing-horizontal`          | Horizontal spacing for block sections |
| `--pico-grid-column-gap`                   | Grid column gap                       |
| `--pico-grid-row-gap`                      | Grid row gap                          |
| `--pico-border-radius`                     | Global radius                         |
| `--pico-border-width`                      | Border width                          |
| `--pico-outline-width`                     | Focus outline width                   |
| `--pico-transition`                        | Default transition                    |
| `--pico-color`                             | Main text color                       |
| `--pico-background-color`                  | Page background                       |
| `--pico-muted-color`                       | Muted text                            |
| `--pico-muted-border-color`                | Muted borders                         |
| `--pico-primary`                           | Primary link and action color         |
| `--pico-primary-background`                | Primary button background             |
| `--pico-primary-hover`                     | Primary hover text                    |
| `--pico-primary-hover-background`          | Primary hover background              |
| `--pico-primary-focus`                     | Primary focus ring                    |
| `--pico-primary-inverse`                   | Text on primary background            |
| `--pico-secondary`                         | Secondary action color                |
| `--pico-secondary-background`              | Secondary button background           |
| `--pico-contrast`                          | High-contrast text/action color       |
| `--pico-contrast-background`               | Contrast button background            |
| `--pico-card-background-color`             | Card background                       |
| `--pico-card-border-color`                 | Card border                           |
| `--pico-card-box-shadow`                   | Card shadow                           |
| `--pico-form-element-background-color`     | Input background                      |
| `--pico-form-element-border-color`         | Input border                          |
| `--pico-form-element-active-border-color`  | Active input border                   |
| `--pico-form-element-focus-color`          | Input focus ring                      |
| `--pico-form-element-valid-border-color`   | Valid input border                    |
| `--pico-form-element-invalid-border-color` | Invalid input border                  |
| `--pico-nav-breadcrumb-divider`            | Breadcrumb separator                  |
| `--pico-dropdown-background-color`         | Dropdown menu background              |
| `--pico-dropdown-border-color`             | Dropdown menu border                  |
| `--pico-modal-overlay-background-color`    | Dialog overlay                        |
| `--pico-modal-overlay-backdrop-filter`     | Dialog overlay filter                 |

````
Scoped overrides are acceptable for one component:

```html
<article style="--pico-card-box-shadow: none; --pico-border-radius: 1rem;">
  …
</article>
````

Use scoped overrides sparingly. Prefer a single project-level theme if a style appears in multiple places.

## Accessibility patterns

Pico maps several semantic attributes to visual states:

| Pattern                     | Effect                                        |
| --------------------------- | --------------------------------------------- |
| `aria-current="page"`       | Active navigation/link state                  |
| `aria-invalid="true"`       | Invalid input styling                         |
| `aria-invalid="false"`      | Valid input styling                           |
| `aria-busy="true"`          | Loading spinner                               |
| `aria-disabled="true"`      | Disabled cursor on labels                     |
| `disabled`                  | Disabled control opacity and pointer behavior |
| `role="button"` on `<a>`    | Button styling for links                      |
| `role="switch"` on checkbox | Toggle switch styling                         |
| `role="group"`              | Grouped controls                              |
| `role="search"`             | Search input group styling                    |

Project-specific accessibility rules:

- Always associate labels with form controls.
- Use `scope="col"` or `scope="row"` on table headers.
- Do not use color alone for incident severity or status; include visible text.
- Use `aria-describedby` when rendering validation errors.
- Add `lang="en"` to the document root.
- Add `dir="rtl"` only for right-to-left localized pages; Pico handles RTL-aware spacing and positions.

Pico does not provide an `sr-only` utility. Add a small project CSS rule only when screen-reader-only text is needed:

```css
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border-width: 0;
}
```

## SSR-only best practices

Use Pico as progressive CSS over server-rendered HTML:

- Every page must work with JavaScript disabled.
- Use normal links and forms for navigation and mutation.
- Render `aria-current="page"` from route matching.
- Render `aria-invalid` and error text after form validation failures.
- Render `aria-busy` only for states the server actually knows about.
- Render `details open` when an accordion or dropdown should start expanded.
- Render `dialog open` only for modal routes or query parameters.
- Close dialogs with links or forms that navigate to non-modal URLs.
- Wrap wide tables in `figure.overflow-auto`.
- Keep user-supplied content escaped before it reaches HTML.
- Do not add Pico JavaScript helpers unless a future task explicitly justifies progressive enhancement.
- Do not create critical workflows that require dropdown, tooltip, or modal JavaScript behavior.

## Incident Desk view recipes

### App shell

```html
<header class="container">
  <nav>
    <ul>
      <li><strong>Incident Desk</strong></li>
    </ul>
    <ul>
      <li><a href="/incidents" aria-current="page">Incidents</a></li>
      <li><a href="/incidents/new" role="button">New incident</a></li>
    </ul>
  </nav>
</header>
<main class="container">
  …
</main>
```

### Incident summary card

```html
<article>
  <header>
    <hgroup>
      <h2><a href="/incidents/inc_1">API latency spike</a></h2>
      <p>SEV1 · Open · Platform</p>
    </hgroup>
  </header>
  <p>Checkout latency is above the customer-impact threshold.</p>
  <footer>
    <a href="/incidents/inc_1" role="button">View incident</a>
  </footer>
</article>
```

### Flash message

```html
<article aria-live="polite">
  <strong>Success:</strong> Incident created.
</article>
```

For error messages, include visible text and consider `aria-live="assertive"` only when the message needs immediate
assistive-technology announcement.
