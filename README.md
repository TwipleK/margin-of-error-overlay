# Margin of Error Overlay

A Chrome and Firefox extension that shows the margin of error (Schwankungsbreite) on win rates and similar stats, right on the page.

A win rate of 53.1% over 412 games could plausibly be anything from about 48% to 58%. This extension makes that visible.

Work in progress. The full specification is in [docs/SPEC.md](docs/SPEC.md).

## Development

No build step: load this folder directly.

- Chrome: `chrome://extensions` → Developer mode → Load unpacked → pick this folder.
- Firefox: `about:debugging` → This Firefox → Load Temporary Add-on → pick `manifest.json`.

```bash
npm install
npm test               # unit tests (Node)
npm run test:browser   # loads the extension in headless Chrome and Firefox
npm run lint           # web-ext lint
npm run icons          # redraws icons/ from scripts/make-icons.js
```

Node 22.2 or newer. `npm run test:browser` uses the Chrome for Testing and Firefox builds that puppeteer downloads to `~/.cache/puppeteer`. Install Firefox with `npx puppeteer browsers install firefox`.
