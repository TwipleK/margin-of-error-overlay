// @ts-check
/**
 * Background script. Chrome runs it as a service worker and Firefox as an event
 * page (both are listed under "background" in manifest.json), so it may only use
 * APIs that exist in both.
 *
 * Per-site activation, "Scan this page once" and the toolbar badge are added in
 * milestones 2 and 3.
 */
'use strict';
