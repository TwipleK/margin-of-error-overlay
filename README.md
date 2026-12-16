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
npm test               # unit tests (Node + jsdom)
npm run typecheck      # tsc over every // @ts-check file
npm run test:browser   # runs the extension in headless Chrome and Firefox
npm run lint           # web-ext lint
npm run icons          # redraws icons/ from scripts/make-icons.js
npm run playground     # serves tests/playground.html on http://localhost:8080
```

To try it by hand: run `npm run playground`, open http://localhost:8080/tests/playground.html, click the extension's toolbar button and press "Scan this page once".

Node 22.2 or newer. `npm run test:browser` uses the Chrome for Testing and Firefox builds that puppeteer downloads to `~/.cache/puppeteer`. Install Firefox with `npx puppeteer browsers install firefox`. The Firefox 145 test (the oldest underline path) runs only if that version is there too:

```bash
npx @puppeteer/browsers install firefox@stable_145.0 --path ~/.cache/puppeteer
```

The browser tests write tooltip screenshots to `tests/browser/output/`.
