# Manual test checklist

The automated tests cover detection, the popup, teach mode, live updates and reloads in headless browsers. These are the things worth checking by hand before a release, in a normal (headed) Chrome and Firefox, ideally on a light and a dark site.

Setup: `npm run package`, then load `dist/…-chrome-….zip` (unzipped) in Chrome and `dist/…-firefox-….zip` as a temporary add-on in Firefox. Run `npm run playground` for the fixture page.

## First run

- [ ] The toolbar icon is legible on a light and a dark toolbar.
- [ ] On a new tab or the browser's settings page the popup says "Can't run on this page" and the switch is disabled.

## Per-site switch

- [ ] On the playground, switching on shows the browser's permission prompt once; after allowing, values are underlined without a reload and the popup says "39 values found".
- [ ] The badge shows the count; it clears when navigating to another page.
- [ ] Reloading the page marks it again without opening the popup.
- [ ] Alt+Shift+M toggles the site (Firefox may ask for the permission through the popup).
- [ ] Switching off removes every underline, dim and badge at once.

## Reading values

- [ ] Hovering a value shows `±…` after a short delay; moving to the next value switches at once; moving away hides it.
- [ ] The tooltip has a light look on a light page and a dark look on a dark page.
- [ ] *Detailed* shows the range, the bar, the verdict, the game count and, under 100 games, a sample warning.
- [ ] Dimmed values are the ones too close to call; turning dimming off restores them.
- [ ] Holding Alt shows a `±` badge on every visible value; scrolling keeps them in place; releasing Alt, pressing another key (Alt+Tab) or switching windows hides them.
- [ ] Typing in a text field while holding Alt shows nothing.
- [ ] Sorting the re-sort fixture's table and pressing *Update* keeps the marks on the right values.

## Teaching

- [ ] *Teach a value* on fixture 11 (WPA): the banner at the bottom guides through both clicks; links on the page don't open while picking; Escape cancels.
- [ ] Step 3 is prefilled with "WPA", "Change around 0" and "0"; the preview tooltip shows on the first value.
- [ ] Saving marks the whole column; the popup lists the rule, and *Edit* reopens step 3 with the live preview.
- [ ] Export from the options page, delete the rule, import the file: the rule is back and the values are marked again.

## Real sites (spot checks)

- [ ] A tier list on a League of Legends stats site (table with win rate, pick rate, ban rate, games): only the win-rate column is marked.
- [ ] A site with card layouts (champion pages) marks the card's win rate.
- [ ] A shop page with "-20%" discounts and a page with progress bars: nothing is marked.
- [ ] A German page writes `51,2 %` and the tooltip uses German number formatting.

## Updates

- [ ] With a site switched on and a page open, reload the extension (`chrome://extensions` → reload): the page doesn't show doubled underlines, and hovering still works.
