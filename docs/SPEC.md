# Margin of Error Overlay — specification

A cross-browser (Chrome + Firefox) Manifest V3 extension that shows the margin of error (Schwankungsbreite) on win rates and similar stats.

The agreed changes and decisions made after this spec was written are at the end of this file, under "Agreed decisions". Where they differ from the text above them, they win.

Code style: small modules, clear names, JSDoc types on every public function, `// @ts-check` at the top of every JS file, and comments that explain why, not what.

## 1. What it does

Stats sites (lolalytics, u.gg, op.gg, coachless, and also non-gaming sites) show win rates like "53.1%" next to a sample size like "412 games". People treat 53.1% as a fact, even though at n=412 the true value could plausibly be anywhere from about 48% to 58%.

Margin of Error Overlay finds win rate + sample size pairs on any website (no hardcoded per-site code), and:

1. Gives each detected win rate a faint dotted underline. Hovering shows a small tooltip with the interval, sample size, and a plain-language verdict.
2. Optionally dims win rates whose interval includes the reference value (inconclusive), so a table can be scanned at a glance.
3. Peek mode: holding a key (default `Alt`) shows small inline `±x.x%` badges on every detected value. Releasing the key hides them.
4. Teach mode: if the automatic detection misses a site, the user clicks a value (a win rate, WPA or any other metric), then its game count, says what kind of metric it is and what to compare it against (or nothing), and Margin of Error Overlay learns a rule for that site.

Core principles: non-intrusive, private, and honest.

- Nothing runs on a site until the user turns it on for that site.
- No network requests, analytics, or remote code. Everything stays local.
- Never insert nodes into the page's own DOM tree (it breaks React/Vue apps). Use attributes, the CSS Custom Highlight API, and an overlay layer in a Shadow DOM instead.
- Say clearly what the statistics can and cannot tell you.

## 2. Statistics (`content/stats.js`)

Pure functions, no DOM. They must also run in Node for tests (see §8).

Every annotated value has a metric attached: `{ name, valueType, reference, scale }`. Automatically detected values get a built-in metric (§4). Taught rules carry the metric the user chose (§6, Teach mode). Nothing in the stats code may assume "win rate" or "50%".

- Value types:
  - `rate`: an "x out of n" percentage between 0 and 100% (win rate, first-blood rate, "% of games with X").
  - `change`: a signed value that sits around 0 (lolalytics deltas like `+2.1%`, or metrics like Coachless WPA that stay within a few points of 0, e.g. `+2.80`, `−2.09`). The value is a difference, not a proportion.
- Interval for `rate`: Wilson score interval for proportion p with n trials at a z of 1.645 / 1.96 / 2.576 (90/95/99%, configurable, default 95%). Do not use the normal approximation; Wilson behaves at small n and at extreme p.
- Interval for `change`: value ± z · √(p(1−p)/n) with p = 0.5 + value (clamped to [0.01, 0.99]), i.e. it treats the value like a difference in win rate. That is correct for lolalytics deltas and for Coachless-style WPA ("actual win rate minus the win rate a model expected"), because each game still contributes a win/loss outcome. Example: WPA +2.80 over 1,500 games → ±2.53 → +0.27 to +5.33. Muted caveat line in the tooltip: "Covers random noise only, not bias or errors in the site's own model."
- Display margin: the Wilson interval is asymmetric. Show `± (upper − lower) / 2` as the headline "±" and the exact `lower – upper` range beneath it.
- Reference and verdict: the reference r comes from the metric and can be `null`.
  - `above`: lower bound > r → "Clearly above {r}"
  - `below`: upper bound < r → "Clearly below {r}"
  - `inconclusive`: r is inside the interval → "Could be either side of {r}"
  - `r = null` → no verdict at all: no verdict line, no dimming, no reference line in the interval bar. The tooltip shows only the value, ±, range and sample size.
  - Built-in defaults: automatically detected win rates → 50% (configurable in the popup). Automatically detected deltas (`change`) → 0. A taught rule always uses its own reference, never the global 50%.
- Scale: values are stored internally as fractions. A taught metric says how the page writes them: `percent` (1.5 means 1.5%, default), or `fraction` (0.015 means 1.5%). Display them back the way the page writes them (with `%` only if the page uses it).
- Sample-size warnings: n < 30 → "Very small sample". n < 100 → "Small sample".
- "Games needed" line: n needed for ±1 percentage point at the current p and confidence: `ceil(z² · p(1−p) / 0.01²)`, shown as "±1% would need ~9,600 games" (rounded to 2 significant figures; for metrics the page writes without `%`, say "±1 would need …"). Show it only when the current margin is above 1 point. For `change` metrics whose values stay within ±2, use ±0.5 points instead, since ±1 would be useless at that scale.
- Honesty line (setting, default on): "Assumes independent games; real uncertainty is likely a bit larger." Repeated players and one-tricks make games non-independent, so the interval is a lower bound.
- Reject nonsense input: p outside [0, 1], n < 1, non-integer n.

## 3. Number parsing (`content/parse.js`)

Pure functions, Node-testable.

- Percentages: `51.2%`, `51,2 %`, `51.2 %`, `+2.1%`, `−2.1%` (Unicode minus too), `51%`.
- Counts: `1234`, `1,234`, `1.234` (German thousands), `1 234` (thin and narrow no-break spaces), `1.2k`, `1,2k`, `12K`, `1.1M`, `1,2 Tsd.`, `1,2 Mio.`
- Decide decimal vs. thousands separator from: the digits after the separator (exactly 3 → thousands for counts), the page `lang` attribute, and context (a percentage's separator is always decimal).
- Plain decimals without `%` (`1.5`, `+1.2`, `−0.4`, `0,8`): parsed as `kind: 'number'`. Automatic detection ignores them (too ambiguous). Only taught rules use them, because the user has told us what they mean.
- Return `{ value, kind: 'percent' | 'delta' | 'number' | 'count', raw, start, end }` so the caller can build a Range over the exact characters.

## 4. Detection engine (`content/detect/`)

Pipeline: scan → candidates → pairing → confidence score → annotate. Only annotate pairs with confidence ≥ 0.7. With the "Show low-confidence matches" debug toggle on, also show pairs between 0.4 and 0.7 with a hollow underline.

Priority order. The first strategy that claims a value wins:

1. Taught rules (`rules.js`) for the current hostname and path pattern. Confidence 1.0. Each pair gets the rule's own metric (name, value type, reference, scale).

Strategies 2 and 3 assign built-in metrics: a percentage in a win-rate column/label → `{ name: "Win rate", valueType: "rate", reference: <popup setting, default 50%>, scale: "percent" }`; a signed percentage (`+2.1%`) in a win-rate column → `{ name: "Win rate Δ", valueType: "change", reference: 0, scale: "percent" }`.

2. Table strategy (`tables.js`). This is the most important one.
   - Real `<table>`s, ARIA grids (`role=table|grid|treegrid` with `row`/`cell`/`columnheader`), and pseudo-tables: a container whose children are ≥ 3 sibling "rows" with the same tag, the same stable class signature, and the same child count.
   - Find the header row (`<th>`, `columnheader`, the first row of a pseudo-table, or `title`/`aria-label` on header cells). Classify columns with keyword dictionaries in `shared/keywords.js`:
     - win rate: `win rate, winrate, win%, win %, wr, siegrate, gewinnrate, siegquote, victory rate, win`
     - sample: `games, matches, spiele, partien, picks, sample, sample size, n, #, played, count, anzahl` (Coachless labels its sample column "Picks", with values like `1.5K`)
     - exclude (only for percentage columns): `pick rate, pickrate, pick %, pick%, ban, ban rate, banrate, play rate, popularity, presence, kda, cs, gold, dmg, tier, rank`. Do not exclude a bare "picks" column of counts: that is a sample size.
   - Counts written as `1.5K` are rounded by the site (could be 1,450–1,549). Use the shown value and add "≈" before the game count in the tooltip.
   - If there are no headers, infer columns: a column where every cell parses as a percentage in [20%, 80%] is a likely win rate column, and a column of integers ≥ 10 is a likely sample column. Give this lower confidence.
3. Label/value proximity (`proximity.js`) for card layouts like "Win Rate 51.2% · Games 123,456".
   - For each percentage text match, walk up ≤ 4 ancestors whose total text length is < 300 chars. Look for a win rate label near the percentage and a count with a sample label (`(\d[\d.,\s]*[kKmM]?)\s*(games|matches|spiele)` or `games: n`).
   - Also check `title`, `aria-label`, and `data-*` attributes (tooltips often hide "1,234 games" there).
4. Noise filter: never annotate percentages near `off, sale, discount, rabatt, battery, akku, progress, loaded, cpu, ram, humidity, chance of rain` or inside `<input>`, `<textarea>`, `[contenteditable]`, `<code>`, `<pre>`, or the extension's own UI.

Hashed/unstable class names must be ignored everywhere selectors are built: anything matching patterns like `css-[a-z0-9]+`, `sc-[A-Za-z]+`, `_[a-zA-Z0-9]{5,}`, or `jsx-\d+`, and classes made mostly of mixed letters and digits.

## 5. Annotation without breaking the page (`content/annotate.js`)

- For each annotated value, build a `Range` over its exact characters. Keep a `WeakMap<Element, Annotation>` keyed by the closest containing element. Set `data-moe="ok|weak|lowconf"` on that element and nothing else.
- Underline: use the CSS Custom Highlight API (`CSS.highlights` + `::highlight(moe-ok)` with `text-decoration: underline dotted` at about 45% opacity of currentColor) so only the number is underlined. Fall back to `[data-moe]` attribute CSS in an injected stylesheet if the API is missing.
- Dim inconclusive (setting, default on): `[data-moe][data-moe-verdict="inconclusive"] { opacity: .55 }` in the injected stylesheet. Transition 150ms, disabled under `prefers-reduced-motion`.
- Hover: one delegated `pointerover`/`pointermove` listener on `document` (passive). On a marked element, check whether the pointer is inside one of `range.getClientRects()` before showing the tooltip. Show after 150ms, hide after 80ms of leaving.
- Re-scanning: a `MutationObserver` (childList, subtree, characterData) collects changed roots and processes them, debounced with `requestIdleCallback` (fallback `setTimeout` 150ms). Re-check elements whose text changed, because SPAs update cells in place when sorting. Do not re-scan the whole document on every mutation. Cap the work per idle slice (about 8ms) and continue in the next slice.
- Cleanup: when the site is disabled or the extension is updated (`chrome.runtime` becomes invalid), remove all highlights, attributes, the stylesheet, the overlay, and listeners.

## 6. Visual design

Goals: feel native to the site, look calm and precise, and never cover what the user is looking at.

### Tooltip (`content/tooltip.js`)

- One host element appended to `document.documentElement` with a closed Shadow DOM, `position: fixed`, `z-index: 2147483646`, `pointer-events: none`.
- Placement: above the value, centered, 8px gap. Flip below if it doesn't fit, and clamp to the viewport with 8px padding. Small arrow pointing at the value.
- Layout (about 240px wide). The first line is the metric name in muted 11px caps ("WIN RATE", "WPA", …):

```
WIN RATE                          ← muted, 11px
51.8%  ±3.1%                      ← 15px, semibold, tabular-nums
├──────[████|████]──┊────────┤    ← interval bar
48.7 – 54.9%  ·  95%  ·  1,024 games
Could be either side of 50%       ← verdict, 12px (only if reference ≠ null)
±1% would need ~9,600 games       ← muted, 11px (conditional)
Assumes independent games; …      ← muted, 11px (setting)
```

A taught `change` metric with reference 0, e.g. WPA:

```
WPA
+0.8  ±3.9
├───[████┊█|███████]────┤
−3.1 – +4.7  ·  95%  ·  640 games
Could be either side of 0
Covers random noise only, not bias …
```

- Interval bar: a 6px track whose scale auto-fits the interval with padding and includes the reference when there is one. The interval is a filled band, the point estimate a 2px tick, and the reference (if not `null`) a dashed 1px line labelled with tiny text ("50%", "0", …). This bar is the main visual and should be readable in half a second.
- Verdict styling: text always carries the meaning (colorblind-safe). Add a small leading glyph `▲` / `▼` / `≈` and a muted hue: teal-ish for above, warm orange for below, neutral grey for inconclusive. No saturated red/green.
- Theme: detect light/dark from the page's background luminance (walk up from the hovered element to the first non-transparent computed background, fall back to `body`, then `prefers-color-scheme`). Most stats sites are dark regardless of OS setting.
  - Dark: background `#16181d` at 96% opacity with `backdrop-filter: blur(8px)`, 1px border `rgba(255,255,255,.08)`, text `#e8e9ec`, muted `#9aa0aa`.
  - Light: background `#ffffff` at 97%, border `rgba(0,0,0,.08)`, text `#1b1d22`, muted `#6b7079`.
  - Radius 10px, shadow `0 8px 24px rgba(0,0,0,.28)`, padding 10px 12px.
- Font: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Use `font-variant-numeric: tabular-nums` for all numbers. Format numbers with `Intl.NumberFormat` in the page's `lang` (German pages get `51,8 %`).
- Motion: fade + 4px slide over 120ms. None under `prefers-reduced-motion`.

### Peek mode (`content/peek.js`)

- Holding the peek key (default `Alt`, configurable; ignore it while typing in inputs) shows a badge `±3.1` next to each visible annotated value, in the same overlay Shadow DOM. Badges are positioned from `getClientRects()`, and only visible values get one (use an `IntersectionObserver`). Badge: 10px tabular text, pill shape, 70% opaque, colored by verdict like the glyphs. Reposition on scroll/resize with rAF while the key is held. Hide when the key is released or the window loses focus.

### Popup (`popup/`)

About 320px wide, same visual language as the tooltip, and follows `prefers-color-scheme`.

- Header: extension name + current hostname.
- Main control: a big switch "Active on lolalytics.com". If permission is missing, the switch requests it. Under it, a secondary button "Scan once" (uses `activeTab`, no lasting permission).
- Status line: "132 values found · 118 from tables · 14 from your rule". Or, when nothing is found: "No win rates found here. Teach this site →".
- Teach this site button.
- Settings section: confidence level (90/95/99 segmented control), reference for automatically detected win rates (50% / custom; taught rules keep their own), dim inconclusive, honesty line, peek key, show low-confidence matches (debug).
- Rules: list of taught rules for this site, each showing its metric name and reference ("WPA · vs 0", "First blood · no comparison"), with edit (same form as in teach mode) and delete. A link to the options page for all rules + export/import (JSON).
- Toolbar badge: number of annotated values on the tab (muted grey background), cleared when inactive.

### Teach mode (`content/teach.js`)

Teach mode works for any metric, not only win rates.

- A banner at the top center in the overlay Shadow DOM: "Step 1 of 3 — click the value (win rate, WPA or any other rate)" → "Step 2 of 3 — click its number of games" → "Step 3 of 3 — what is it?" form → preview. `Esc` cancels at any point.
- While picking, the hovered element gets an outline rectangle drawn in the overlay. Don't touch the page's styles. Intercept clicks in the capture phase (`preventDefault` + `stopPropagation`) so the site doesn't navigate.
- Rule derivation: find the lowest common ancestor "row" of the two picked elements. Build a row selector from tag + stable classes + position among similar siblings, plus relative paths (from row to value element, and from row to sample element) using child indices and stable classes. Generalize to all matching rows. If the two elements share no row (card layout), store the relative path from their common ancestor instead.
- Step 3, the metric form (in the banner, compact, keyboard-friendly, Enter saves):
  - Name: prefilled from the column header or nearby label of the picked value ("WPA", "Win Rate"), else "Win rate". Editable.
  - Type: `Rate (0–100%)` or `Change around 0 (±)`. Preselect `Change` if the picked value has a sign, or if all matched values lie within ±10 and some are negative. Otherwise preselect `Rate`.
  - Compare against: `Nothing`, `0`, `50%`, `Custom…`. Preselect: `Change` → `0`. `Rate` → `50%` only if the name looks like a win rate (win-rate keyword list), otherwise `Nothing`. Never default a non-win-rate metric to 50%.
  - Values are written as: `percent (1.5 = 1.5%)` (default) or `fraction (0.015 = 1.5%)`. Preselect `fraction` only if every matched value has |v| ≤ 1 and at least 3 decimals.
  - Under the form, a live sample tooltip for the first matched pair updates as the user changes the options, so they can see the result before saving.
- Preview: outline every matched pair and show "Found 48 pairs on this page" with [Save rule] [Try again] [Cancel]. Saved rule: `{ id, hostname, pathPattern, rowSelector, valuePath, nPath, metric: { name, valueType: 'rate'|'change', reference: number|null, scale: 'percent'|'fraction' }, createdAt, version }`. `pathPattern` defaults to the current path with numeric/ID-like segments turned into wildcards. Offer "whole site" as an option.
- If a taught rule's metric is a `rate` and a matched value is outside 0–100%, or n isn't a whole number ≥ 1, skip that pair and count it as "skipped" in the popup status instead of showing a nonsense interval.

## 7. Technical architecture

### Folder layout (no build step: load this folder directly in both browsers)

```
manifest.json
background.js
content/
  namespace.js      // creates globalThis.MarginOverlay = {} (isolated world, invisible to the page)
  parse.js
  stats.js
  detect/rules.js
  detect/tables.js
  detect/proximity.js
  detect/index.js   // runs strategies in priority order, scores, dedupes
  annotate.js
  tooltip.js
  peek.js
  teach.js
  main.js           // bootstraps: load settings, first scan, observer, message handlers
shared/
  keywords.js
  settings.js       // defaults, schema version, migration, get/set wrappers
  messages.js       // message type constants
popup/  popup.html popup.css popup.js
options/ options.html options.css options.js
icons/  (16, 32, 48, 128; simple "±" glyph on a rounded square; generate as SVG and also export PNGs)
tests/
  unit/stats.test.js
  unit/parse.test.js
  unit/detect.test.js         // run with jsdom or linkedom against fixtures
  fixtures/*.html
  playground.html             // manual test page that includes all fixture cases
scripts/
  package.js                  // zips the folder → dist/margin-of-error-overlay-chrome.zip and dist/margin-of-error-overlay-firefox.zip
README.md
PRIVACY.md
```

- MV3 static content scripts can't be ES modules. Use classic scripts loaded in a fixed order, each attaching to `globalThis.MarginOverlay`. `parse.js`, `stats.js` and `keywords.js` use a small UMD wrapper (`if (typeof module !== 'undefined') module.exports = api;`) so Node tests can `require` them.
- Use `chrome.*` APIs everywhere (Firefox supports the alias, and both return promises in MV3). No polyfill.

### Manifest (single file for both browsers)

- `"manifest_version": 3`, `"name": "Margin of Error Overlay"`, `"short_name": "MoE Overlay"` (descriptive on purpose, not a brand name; use the full name in the popup header, README and store listing)
- `"permissions": ["storage", "activeTab", "scripting"]`
- `"optional_host_permissions": ["*://*/*"]`. No host permissions at install, so there is no scary install warning.
- `"background": { "service_worker": "background.js", "scripts": ["background.js"] }`. Chrome uses `service_worker` and Firefox uses `scripts`.
- `"browser_specific_settings": { "gecko": { "id": "margin-of-error-overlay@twiplek.github.io", "strict_min_version": "<lowest version that supports everything used>" } }`
- `"action"` with popup, `"options_ui"`, icons, and a `"commands"` entry for toggling the current site.
- No `web_accessible_resources` (avoids fingerprinting).

### Enabling per site (background.js)

- "Active on this site": the popup calls `chrome.permissions.request({ origins: [origin + "/*"] })` inside the click handler (a user gesture is required). The background listens to `chrome.permissions.onAdded` / `onRemoved` and is the single place that calls `chrome.scripting.registerContentScripts` / `unregisterContentScripts` (id `moe-<origin>`, the ordered file list, `runAt: "document_idle"`). It also injects into already-open tabs of that origin. Doing this in the background matters because Firefox may close the popup while the permission prompt is open.
- On `runtime.onStartup` and `onInstalled`, re-sync the registrations with the granted origins (`chrome.permissions.getAll`). Don't rely on `persistAcrossSessions` behaving the same in both browsers.
- "Scan once": `chrome.scripting.executeScript` + `insertCSS` on the active tab via `activeTab`. No lasting permission.
- Guard against double injection (`if (globalThis.MarginOverlay?.started) return;`).

### Storage

- `chrome.storage.sync` for settings (small). `chrome.storage.local` for rules. Both carry a `schemaVersion` with a migration function.
- Content scripts listen to `chrome.storage.onChanged` and re-render live when settings change (no reload).

### Messaging

- popup ↔ content: `getStatus` (counts by strategy), `startTeach`, `rescan`. popup → background: `scanOnce`. content → background: `setBadge(count)`. Define the types in `shared/messages.js`.

### Performance budget

- First scan of a 2,000-row table must stay under 50ms of main-thread work per slice, split into idle slices.
- Zero work when the page isn't changing (no polling).
- Annotated nodes are held only via WeakMap/WeakRef.

## 8. Testing

- `node --test tests/unit`. Dev dependencies only: `jsdom` or `linkedom` for detection tests, `web-ext` for linting/running Firefox. No runtime dependencies.
- stats: Wilson values against known references (e.g. p=0.5, n=100 → about [0.404, 0.596]; edge cases p=0, p=1, n=1), verdicts against 50%, 0, a custom value and `null` (no verdict), `change` values like +0.8 with n=640, `fraction` vs `percent` scale, games-needed.
- parse: every format listed in §3, including German locale and Unicode minus/spaces.
- detect fixtures (also combined in `playground.html` for manual testing):
  1. plain `<table>` with "Win Rate" / "Games" headers
  2. ARIA grid
  3. div pseudo-table with hashed class names (`css-1x9z2k`)
  4. card layout "Win Rate 51.2% · 12,345 Games"
  5. German page (`lang="de"`, `51,2 %`, `12.345 Spiele`)
  6. lolalytics-style delta column (`+2.1%`)
  7. table with pick rate + ban rate + win rate (only the win rate is annotated)
  8. noise page ("30% off", battery 80%, progress bar 45%): nothing annotated
  9. headerless table (inference with lower confidence)
  10. table that re-sorts and re-renders on click (observer test)
  11. table with a "WPA" column of plain signed decimals (`+0.8`, `−1.2`) and a "Games" column: automatic detection must ignore it; a taught rule (`change`, reference 0) must annotate it with the correct interval and no 50% anywhere
  12. table with a "First Blood %" column: a taught `rate` rule with reference `Nothing` shows ± and range but no verdict and no dimming
- `npx web-ext lint` must pass with no errors.
- Manual test checklist at the end for lolalytics.com, u.gg, op.gg and coachless.gg (its "WPA" + "Picks" tables, e.g. a champion's keystone list, need a taught `change` rule with reference 0), in both Chrome ("Load unpacked") and Firefox (`about:debugging` → Load Temporary Add-on, or `npx web-ext run`).

## 9. Milestones

0. GitHub repo: `git init` on `main`, `.gitignore`, LICENSE, README stub, `package.json`; create the GitHub repo and push the first commit.
1. Skeleton: manifest, folder layout, namespace, `stats.js` + `parse.js` with full unit tests, icons, README stub. The extension loads in Chrome and Firefox without errors.
2. Detection + tooltip: table strategy, annotate (Highlight API + fallback), tooltip with interval bar and theming, noise filter. Works on `playground.html` via "Scan once".
3. Per-site activation: popup, permissions flow, background registration sync, MutationObserver re-scans, toolbar badge, live settings.
4. Proximity strategy, dimming, peek mode, delta values, locale formatting.
5. Teach mode + rules: the three-step picker with the metric form (any metric, own reference or none), popup rule list with edit, options page, export/import.
6. Polish: performance pass, `web-ext lint`, `scripts/package.js`, README (install, usage, how detection works, limitations), PRIVACY.md, manual test checklist.

After each milestone: one commit with a clear message, pushed to GitHub. Never force-push or rewrite history.

## Agreed decisions (2026-12-16)

These came from checking the spec against current MDN and Chrome docs, and from questions answered before milestone 0.

### Repository
- Repo `TwipleK/margin-of-error-overlay`, public, MIT license ("Copyright (c) 2026 TwipleK").
- This spec lives in the repo as `docs/SPEC.md`.

### Browser compatibility
- Firefox `strict_min_version` is `140.0`. Using `background.service_worker` and `background.scripts` together needs Firefox 121, `optional_host_permissions` needs 128, and `data_collection_permissions` needs 140. 140 is also an ESR release.
- The manifest declares `browser_specific_settings.gecko.data_collection_permissions: { "required": ["none"] }`. AMO requires it for every new extension since 3 Nov 2025.
- Firefox 140–145 has `CSS.highlights`, but `::highlight()` ignores `text-decoration` until Firefox 146. On Firefox < 146 the underline uses the `[data-moe]` attribute fallback, with the version read from `runtime.getBrowserInfo()`.
- `minimum_chrome_version` is `121`. Chrome before 121 refuses an MV3 manifest that contains `background.scripts`.
- Desktop Firefox only (no `gecko_android`), because hover and the peek key need a mouse and keyboard.

### Behaviour
- The toggle shortcut is `Alt+Shift+M` (`Ctrl+Shift+M` is taken in both browsers). Turning a site off always works. Turning it on opens the popup (`action.openPopup()`, Chrome 127+), where the user flips the switch. (Changed for 1.0.0, see the end of this file.)
- "Games needed" at ±0.5 is decided per metric: if every matched value of that rule or column on the page is within ±2, the target is ±0.5 and the line shows only when the margin is above 0.5. Otherwise the target is ±1.
- Elements get `data-moe-verdict` as well as `data-moe`, because the dim rule needs it.
- The page stylesheet is a constructed sheet in `document.adoptedStyleSheets`, so no node goes into the page. (The `<style>` fallback planned here was dropped in milestone 2, see the implementation notes below.)
- Peek badges show `%` only if the page writes `%`.
- Top frame only (no iframes).
- "Per site" means the exact origin: `https://u.gg` and `https://www.u.gg` are switched on separately.

### Tooling
- `scripts/package.js` writes the zips with Node's built-in `zlib` (no extra dependency) and tailors the manifest per store: the Chrome zip drops `browser_specific_settings` and `background.scripts`; the Firefox zip drops `background.service_worker` and `minimum_chrome_version`. The repo keeps one shared `manifest.json` so Load unpacked works in both browsers.
- `scripts/serve.js` serves the repo over http (`npm run playground`), because Chrome only runs extensions on `file://` pages with "Allow access to file URLs" turned on.
- `scripts/make-icons.js` writes the SVG icon and draws the PNGs with Node built-ins.
- Detection tests use jsdom.
- Real-browser tests: a headless Chrome for Testing and Firefox are installed for development (via the `puppeteer` dev dependency), so loading the extension and the playground can be checked automatically, including screenshots.

### Design direction
- Keep the UI clean and simple, and avoid the generic "AI" look: no stacks of small grey helper text. Every line in the tooltip, popup and banners has to earn its place; remove anything that doesn't help the user understand the number.

## Agreed decisions before milestone 2 (2026-12-16)

These replace parts of §2 and §6.

- **Two tooltip styles, set in the popup ("Tooltip: Simple / Detailed").**
  - **Simple (default):** a small pill with only the margin, e.g. `±3.1%`. No value, no verdict mark, no graph.
  - **Detailed:** the value and margin on one line with the game count on the right, then the interval bar (band = range, with the lower and upper bound written under its ends, tick = value, dashed line = reference with its label above), then the verdict sentence with its glyph. "Small sample" / "Very small sample" only when it applies.
  - Neither style shows the grey caps metric name, the confidence level, a separate range line or a "· · ·" meta string.
- **Caveats move out of the tooltip** into one sentence in the popup next to the confidence setting: "These ranges cover random noise only. Repeat players and errors in the site's own model add more uncertainty." The "honesty line" setting is dropped.
- **"Games needed" is dropped** from the tooltip and the code.
- **Type checking:** `typescript`, `@types/chrome` and `@types/node` are dev dependencies; `npm run typecheck` runs `tsc` over every `// @ts-check` file.
- **Confidence tiers:** `ok` ≥ 0.85 and `weak` 0.7–0.85 are both annotated by default with the same underline; `lowconf` 0.4–0.7 only with "Show low-confidence matches", as a dashed underline. Headerless tables (§4.2) score 0.75 when exactly one win-rate-like and one sample-like column exist, and 0.55 when it's ambiguous.
- Number formatting lives in `content/format.js`, the noise filter in `content/detect/noise.js`.

## Implementation notes from milestone 2 (2026-12-16)

Found while testing in real browsers; no behaviour from the spec changed.

- **No `<style>` fallback.** The page-level rules (underline fallback, dimming) are always an adopted constructed stylesheet, so nothing but the overlay host is ever added to the page. Firefox 145 can't read `document.adoptedStyleSheets` through the content script's Xray wrapper; there the sheet is created and adopted with the page's own objects (`wrappedJSObject`). Firefox 162 and Chrome use the normal path.
- **Underline colour is plain `currentColor`.** Chrome resolves `color-mix(currentColor …)` inside `::highlight()` against the root element, which made the dots invisible on dark sections of a light page.
- **Hover:** moving from one value straight to the next switches the tooltip at once (no second 150 ms wait), and the 80 ms hide timer is not re-armed by every pointer move.
- **The list of content scripts** lives in `shared/content-files.js`, shared by the background (and milestone 3's registered scripts) and the browser tests.
- **Browser tests** click the real toolbar button and the popup's "Scan once": in Chrome through puppeteer's `triggerAction`, in Firefox through its browser action and a frame script in the popup. Older Firefox (145) ignores the privileged-access option the Firefox helper needs, so its test loads a copy of the extension that runs the content scripts on `http://localhost` by itself.

## Agreed decisions for milestone 3 (2026-12-16)

Approved with the popup mockup:

- Settings are always visible in the popup, under the site switch.
- The status line is only "132 values found" (or "No win rates found on this page."). From milestone 5 it adds how many came from taught rules, only when any did.
- "Scan once" shows only while the site is off.
- The header shows only the extension name; the host name is in "Active on lolalytics.com".
- "Show low-confidence matches" lives on the options page, not in the popup.
- The win-rate reference is a plain number field (default 50 %).
- The dim setting is labelled "Dim values too close to call".
- Toolbar badge: the count when above 0, "999+" above 999, neutral grey. It also shows after "Scan once" and clears when the tab loads a new page.
- Switching a site off removes every mark from its open tabs at once, without a reload.

Implementation notes:

- "A site" is scheme + host name; match patterns have no port, so `localhost:8080` and `localhost:3000` are one site.
- After an install or update, open tabs of switched-on sites get the content scripts injected, so they keep working without a reload.
- Re-scans after page changes wait for 250 ms of quiet (at most 1 s while the page keeps changing) and pause while the tab is hidden.
- Chrome shrinks text on extension pages to 75 % by default, so the popup and options page set their font on `body`.

## Implementation notes from milestone 4 (2026-12-16)

- **Deltas:** a signed percentage within ±30 in a column whose header names a win rate ("Δ Win Rate") is a "Win rate Δ" change around 0. A larger signed percentage is left alone.
- **Proximity** looks only outside tables and grids (the table strategy reads those with their headers). It needs a win-rate label nearer to the percentage than any excluded label (pick rate, ban rate, …), no other percentage between them, at most 4 percentages in the block, and a count right next to a sample word. "n", "#" and "count" are too short to trust outside a table header, so here only "games", "matches", "spiele", "partien", "picks", "played" and "sample (size)" count, plus "n = 1,234". Confidence is 0.85 with a full label ("win rate") and 0.75 with "wr" or "win".
- **Peek badges** sit like a superscript over the end of the value rather than beside it, because tight table columns leave no room to the right. Peek keys offered in the popup: Alt (Option on a Mac), Shift, Ctrl. Pressing any other key while holding it hides the badges, since that's a shortcut.

## Implementation notes from milestone 5 (2026-12-16)

- **Starting teach mode:** the popup's "Teach a value" button works on any page, including sites that are off, through activeTab (like "Scan once"). The popup closes, because the next click goes to the page.
- **Teach panel:** sits at the bottom of the window, since the top of a stats page is usually the header people need. It has three steps:
  1. Click the value.
  2. Click its count.
  3. A short form: name, type (rate / change around 0), compare with (nothing / 50% or 0 / another number), how values are written (percent / fraction), and use on (pages like this one / the whole site).

  The form is prefilled from the column header and what the matched values look like. While picking, page clicks are blocked in the capture phase. Escape cancels.
- **Stored rule:** a row selector plus `:scope > …:nth-of-type()` paths. The row selector stops at the nearest hand-written id, and generated class names (hashes, CSS-in-JS) are left out. "Pages like this one" is the current path with id-like segments (numbers, hashes) replaced by `*`.
- **Editing:** "Edit" in the popup reopens step 3 for the rule on its own site, with the live preview. The options page lists every rule with Delete, Export and Import. An import adds to the stored rules and replaces any with the same id; incomplete rules in the file are skipped and counted.
- **Where rules live:** taught rules are stored in `storage.local` (no sync quota) under `rules: { schemaVersion, rules }`.

## Implementation notes from milestone 6 (2026-12-16)

- **Big tables:** a 2,000-row table is marked about 0.4 s after navigation in headless Chrome, and the longest task is about 110 ms. That task is the first scan, done in one pass. Re-scans after a change cover only the changed parts, are split into slices of about 8 ms, and yield to the page (`requestIdleCallback`) in between. A part is the known table, card or rule list the change is in; otherwise the nearest table, or a block up to 6 levels above the change. More than 40 parts, or a change at `<body>` level, means one full scan.
- **Fixed during profiling:** a `%` inside a `<script>` led the card search up to `<body>`, which made scans quadratic (400 rows took 2 s). Invisible text is now skipped, and blocks of 300+ characters are not treated as cards.
- **Extension reloads and updates:** a new copy of the content scripts fires `margin-of-error-overlay:replaced` on the document before it starts. An older copy whose connection to the extension is gone (`chrome.runtime.id` unset) removes its highlights, style sheet, attributes and overlay. The same check runs before every scan.
- **Packaging:** `npm run package` writes `dist/margin-of-error-overlay-{chrome,firefox}-<version>.zip` with Node's zlib only. Each zip contains the runtime files only and a manifest without the other browser's keys. Timestamps are fixed, so the same sources always give the same bytes.

## Decisions and notes for 1.0.0 (2026-12-25)

### Detection, after testing on real pages

Pages from lolalytics, op.gg, coachless.gg, aoestats, limitlesstcg, 17lands, MetaTFT, Wikipedia (sports and elections), Steam and wetter.com were saved and checked. Everything below is general; there are still no rules for single sites.

- **Ranks are not games.** "#" means "number of games" only if the column doesn't count 1, 2, 3 … and isn't labelled as a rank for screen readers. On a page without game counts nothing is marked.
- **Values without "%"** are read when the header says win rate: `52.70`, or `.583` in sports tables. Without such a header they are left alone.
- **Headers in other places:** a header may stand outside the rows' container, beside them (a strip of cards with the labels on the left), or have fewer cells than the rows. Then columns are matched from the right, and only if each cell holds a single number.
- **Wins and losses** ("229W · 141L", W and L columns, "6890 - 5977 - 309") give the number of games if they work out to the shown percentage. They win over a vague "Count" header, which may count decks or players.
- **"≥ 100 picks" is a filter, not a count.** "Average win rate" has no count of its own on the page. Neither is used.
- **Nothing is compared with 50% unless the page calls it a win rate.** WPA, win probability, win shares and first-blood rates are never marked automatically, and neither are effects and forecasts such as "Win Rate Added", "Win Rate vs Avg" or "Expected Win %". A header's tooltip counts too: "Win %" with the title "Win Probability Added" is a WPA. A percentage column without any header is called "Rate" and has no comparison. "WR Delta" is a change, compared with 0.
- **Several win-rate columns** each get their own games: those under the same group header, or on the side where the first win rate has them.
- **Rather nothing than a wrong number.** Not marked: two percentages in one cell ("12.1% / 51.8%"), counts written with a plain space ("1 234", which could be two numbers), and blocks with two win rates and two game counts. "Last played", "Hours played", "Last 10 games" and "20 games lost" are never the number of games.
- **Pages that change without loading:** the rules of the current address are used after every change, and a replaced `<body>` is scanned again.
- **Left to Teach a value on purpose:** pages that never name the value, such as lolalytics' counters ("46.15% VS … 130 Games"), its core-build icons and coachless' WPA tables.

### Settings

- The popup keeps the everyday settings. The options page got the rest: any confidence level from 50 to 99.9%, theme (auto / light / dark), decimals (auto / 0 / 1 / 2), the sample warning limit (default 100 games, 0 turns it off) and *Reset settings*.
- Reset has an *Undo* instead of a question, and never touches taught rules.
- A confidence level set on the options page appears as a fourth button in the popup.
- z comes from Acklam's approximation of the normal distribution instead of a table of three rounded values. 95% stays 1.96.
- A margin is never shown as `±0.0%`; it gets another decimal instead.
- "Theme" covers the tooltip, the peek badges, the teach panel and the extension's own pages. *Auto* follows the page for the tooltip and the system for the extension's pages.

### First run

- Installing opens `welcome/welcome.html` once. Updates don't. It explains the idea with a small table that runs the real content scripts, then lists how to switch a site on.

### Languages

- English and German, chosen by the browser's language, through `_locales` and `shared/i18n.js`. Numbers in tooltips still follow the language of the page.
- `tests/unit/i18n.test.js` checks that both languages have the same texts and that none is missing or unused.

### Shortcut

- Alt+Shift+M can't switch a site on by itself. Chrome doesn't allow the permission prompt from a shortcut. Firefox 162 looks for the prompt's window in the hidden background page and fails. So the shortcut switches a site off directly and opens the popup to switch it on, the same in both browsers.

### Teach mode

- A click picks one number. If the value sits right above its games (WPA cards on coachless.gg), the picked element no longer grows to include both.
- Without a label on the page, the suggested name and comparison follow the numbers: signed values are a change around 0, values around 50 a win rate, everything else is compared with nothing. A value called WPA is always a change around 0, never compared with 50%.
- A rule stays within the block it was taught in (cards with the same parents). The same card elsewhere on the page can hold different numbers, so each block is taught once.

### Peek mode and Alt

Found in a real Firefox window; headless browsers don't show either:

- Alt and the mouse wheel mean "back" and "forward" in Firefox. While peeking, the wheel scrolls the page instead.
- Letting go of Alt opens Firefox's menu bar. After a peek it doesn't; a short tap (under 250 ms) still does.

### Firefox add-on ID

`margin-of-error-overlay@twiplek.github.io`, which belongs to the GitHub account of the project. It replaces an ID with a domain the author doesn't own. Never change it after the first submission.

### Clickable rows

Sites put a transparent link or button over a whole row, and sometimes take the mouse away from the text below (`pointer-events: none`). Tooltip and teach mode therefore look for the number at the mouse position, not only at the element the mouse meets. Something solid in between (a menu, a cookie banner) ends the search, and peek mode draws no badge there. The site's own clicks aren't touched.

### Icon

- `icon-128.png` has 16 px of clear space on each side, as the Chrome Web Store asks. The smaller ones fill their square.
