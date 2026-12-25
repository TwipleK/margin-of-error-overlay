# Margin of Error Overlay

A Chrome and Firefox extension that shows the margin of error (Schwankungsbreite) on win rates and similar stats, right on the page.

A win rate of 53.1% over 412 games could plausibly be anything from about 48% to 58%. Stats sites rarely say so. This extension finds win rates and their game counts on the page, underlines them, and shows the range on hover.

- Hover a value: `±4.8%`. Switch the tooltip to *Detailed* for the range, a small bar and whether it's clearly above or below 50%.
- Values too close to call are dimmed, so the ones that really stand out are easy to spot (can be turned off).
- Hold **Alt** (Option on a Mac) to see the `±` of every value at once.
- When a site isn't detected, or the stat isn't a win rate (WPA, first-blood rate), teach it once and it's found from then on.
- In English and German.

Everything runs in your browser: no network requests, no analytics, no remote code. See [PRIVACY.md](PRIVACY.md).

## Install

From a release zip (the repository's releases, or `npm run package`):

- **Chrome:** unzip it, open `chrome://extensions`, turn on Developer mode, press *Load unpacked* and pick the folder.
- **Firefox:** the store listing installs it permanently. To try a zip, open `about:debugging` → *This Firefox* → *Load Temporary Add-on* and pick the zip. It stays until Firefox restarts.

From source: load this folder the same way (Firefox: pick `manifest.json`). There is no build step.

Chrome 121 or newer, Firefox 140 or newer.

## Use

Click the toolbar button on a stats page.

- **Active on *site*** switches the overlay on for that site. The browser asks for permission once; from then on the site is scanned whenever you open it, and again when tables sort, page or update. Switching off removes the permission and everything on the page. Alt+Shift+M switches a site off, or opens the popup to switch it on.
- **Scan once** marks the current page without switching the site on.
- **Teach a value**: see below.
- **Confidence** (90 / 95 / 99%), **Compare win rates with** (50% by default), **Tooltip** (Simple / Detailed), **Dim values too close to call** and **Hold to show every ±** (Alt / Shift / Ctrl) apply at once to every open page.

The options page (*All rules and options* in the popup) has the rest: any confidence level from 50 to 99.9%, light or dark, the number of decimals, from how many games on a sample counts as big enough, and marking uncertain matches with a dashed underline. *Reset settings* brings back the defaults and can be undone. It also lists your taught rules, with Export and Import.

### Teaching a value

1. Press **Teach a value** in the popup.
2. Click a value on the page, then click its number of games.
3. Say what it is: name, a rate (0–100%) or a change around 0, what to compare it with, and whether the site writes 1.5% as `1.5` or `0.015`. A preview shows the real tooltip and how many pairs the rule finds.
4. Choose *Pages like this one* (the same path, with ids such as `/match/123456/` matched by any id) or *The whole site*, and save.

Rules are stored in your browser and apply before automatic detection. Edit or delete them from the popup on their site, or from the options page.

## How detection works

Each scan runs three strategies, in order. A value claimed by one is skipped by the others.

1. **Your rules.** A taught rule names a row selector and, inside each row, where the value and the game count are. The selectors skip generated class names (CSS-in-JS hashes), so they survive site updates that only restyle.
2. **Tables.** HTML tables, ARIA grids and "pseudo-tables" (repeated `div` rows with the same structure) are read column by column. The win-rate column is the one whose header is a win-rate word ("Win Rate", "WR", "Siegquote", …) and whose cells are mostly percentages. The count column is the one whose header is a sample word ("Games", "Matches", "Picks", "Spiele", …) and whose cells are mostly whole numbers. Pick rate, ban rate and similar columns are recognised and left alone. Tables without a header row are accepted only when the numbers leave no doubt, and then they aren't compared with anything. Where the page shows wins and losses instead of games (`229W 141L`, or W and L columns), they're used if they work out to the shown percentage.
3. **Nearby text.** Outside tables, a percentage counts when a win-rate label sits right next to it and a count sits next to a sample word, in the same small block: "Win Rate 51.2% · Games 123,456" or "53.4% WR (812 games)". Counts hidden in a `title` or `aria-label` count too.

Numbers are read in the page's language: `51,2 %` and `1.234 Spiele` on German pages, `1.5K` and `2,3 Tsd.` as rounded counts. `52.70` or `.583` without a percent sign counts only under a win-rate header. Discounts, battery levels, progress bars, inputs and editable text are never marked.

Only the parts of the page that change are scanned again, and that work is split into short slices, so sorting a 2,000-row table doesn't freeze the page.

### The math

- **Rates** (win rate, any "x out of n"): the Wilson score interval, which stays sensible near 0%, near 100% and with few games.
- **Changes** around 0 (a win-rate change against the average, WPA): a normal interval with the variance of a rate near 50% plus the change.
- **Verdict:** the value is *above* or *below* the comparison when the whole interval is on one side; otherwise it's too close to call.

With fewer than 100 games (you can change that) the detailed tooltip says *Small sample*; with fewer than 30, *Very small sample*.

Only values the page calls a win rate are compared with 50%. WPA, win probability and similar stats are never marked on their own; teach them, and they're compared with 0 or with nothing.

## Limitations

- The range covers random noise only. The same players appearing in many games, patches mixing, and errors in the site's own model all add uncertainty the extension can't see.
- A site that draws its tables on a `<canvas>`, or inside a cross-origin frame, can't be read.
- When a game count is shown rounded ("1.5K"), the range uses the rounded number; the detailed tooltip shows it as `≈1,500 games`.
- Content inside a Shadow DOM (some web-component sites) is not scanned.

## Development

```bash
npm install
npm test               # unit tests (Node + jsdom)
npm run typecheck      # tsc over every // @ts-check file
npm run test:browser   # runs the extension in headless Chrome and Firefox
npm run lint           # web-ext lint
npm run package        # dist/ zips for the Chrome Web Store and addons.mozilla.org
npm run icons          # redraws icons/ from scripts/make-icons.js
npm run playground     # serves tests/playground.html on http://localhost:8080
```

To try it by hand: run `npm run playground`, open http://localhost:8080/tests/playground.html, click the extension's toolbar button and press "Scan once". The steps to check by hand before a release are in [docs/manual-test-checklist.md](docs/manual-test-checklist.md); the full specification and the decisions made along the way are in [docs/SPEC.md](docs/SPEC.md). How to submit a release to the stores is in [docs/store/SUBMIT.md](docs/store/SUBMIT.md).

The code is plain JavaScript with JSDoc types, checked by TypeScript (`// @ts-check` in every file). Content scripts are classic scripts that attach to `globalThis.MarginOverlay`, in the order given by `shared/content-files.js`; the same files are `require()`d by the Node tests.

Node 22.2 or newer. `npm run test:browser` uses the Chrome for Testing and Firefox builds that puppeteer downloads to `~/.cache/puppeteer`. Install Firefox with `npx puppeteer browsers install firefox`. The Firefox 145 test (the oldest underline path) runs only if that version is there too:

```bash
npx @puppeteer/browsers install firefox@stable_145.0 --path ~/.cache/puppeteer
```

The browser tests write screenshots to `tests/browser/output/`.

## License

MIT, see [LICENSE](LICENSE).
