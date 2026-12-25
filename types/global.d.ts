// Types shared between the content scripts, and the namespace they attach to.
// The extension runs the .js files as they are; this file only helps the type checker.

type NumberToken = import('../content/parse.js').NumberToken;
type Metric = import('../content/stats.js').Metric;
type Scale = import('../content/stats.js').Scale;
type Analysis = import('../content/stats.js').Analysis;
type ConfidenceLevel = import('../content/stats.js').ConfidenceLevel;
type Settings = import('../shared/settings.js').Settings;
type TextPosition = import('../content/detect/text.js').TextPosition;
type Notation = import('../content/format.js').Notation;
type Candidate = import('../content/detect/index.js').Candidate;
type Annotation = import('../content/annotate.js').Annotation;
type Rule = import('../shared/rules.js').Rule;

// The namespace every content script attaches to (see content/namespace.js).
// Each module also assigns module.exports when Node loads it, which is what lets
// TypeScript see its API here.
interface MarginOverlayNamespace {
  started?: boolean;
  parse: typeof import('../content/parse.js');
  stats: typeof import('../content/stats.js');
  format: typeof import('../content/format.js');
  keywords: typeof import('../shared/keywords.js');
  settings: typeof import('../shared/settings.js');
  i18n: typeof import('../shared/i18n.js');
  messages: typeof import('../shared/messages.js');
  contentFiles: typeof import('../shared/content-files.js');
  sites: typeof import('../shared/sites.js');
  text: typeof import('../content/detect/text.js');
  noise: typeof import('../content/detect/noise.js');
  tables: typeof import('../content/detect/tables.js');
  proximity: typeof import('../content/detect/proximity.js');
  taught: typeof import('../content/detect/taught.js');
  rules: typeof import('../shared/rules.js');
  detect: typeof import('../content/detect/index.js');
  overlay: typeof import('../content/overlay.js');
  tooltip: typeof import('../content/tooltip.js');
  annotate: typeof import('../content/annotate.js');
  peek: typeof import('../content/peek.js');
  teach: typeof import('../content/teach.js');
}

declare var MarginOverlay: MarginOverlayNamespace;

// Chrome runs background.js as a service worker, where importScripts exists; Firefox runs it as a page.
declare function importScripts(...urls: string[]): void;
