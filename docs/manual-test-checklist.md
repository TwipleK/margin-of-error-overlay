# Test checklist

Last gone through on 2026-12-25 for 1.0.0, with the packaged files, in fresh headed Chrome 160 and Firefox windows driven with a real mouse and keyboard.

- **Auto** means an automated test covers it (`npm run test:browser`, file in brackets). Nothing to do by hand.
- **By hand** means only a real window shows it. Repeat these before a release.

Setup for the manual part: `npm run package`, then load the unzipped `dist/…-chrome-….zip` in Chrome (developer mode on, or Chrome disables it again) and `dist/…-firefox-….zip` as a temporary add-on in Firefox. `npm run playground` serves the fixture page, which has 63 values.

## First run

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | The welcome page opens after installing, with three marked numbers | Auto (options), by hand | Chrome and Firefox |
| [x] | The toolbar icon is legible on a light and a dark toolbar | By hand | On a dark toolbar the square blends in, the white ± stays clear |
| [x] | On a browser page the popup says "Can't run on this page" and the switch is disabled | By hand | Chrome |

## Per-site switch

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | Switching on shows the browser's permission prompt, for this site only | By hand | Chrome and Firefox |
| [x] | After allowing, 63 values are underlined without a reload and the popup says so | By hand | Chrome and Firefox |
| [x] | The badge shows the count and clears on another page | Auto (options, site) | |
| [x] | A reload marks the page again | Auto (site) | |
| [x] | Alt+Shift+M switches an active site off. On an inactive site it opens the popup, because browsers only show the permission prompt from there | By hand | Chrome and Firefox |
| [x] | Switching off removes every underline, dim and badge at once; switching on again doesn't ask again | Auto (site), by hand | |

## Reading values

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | Hovering shows `±…`; moving away, or out of the page, hides it | Auto (options), by hand | |
| [x] | The tooltip is light on light sections and dark on dark ones | Auto pictures (scan), by hand | |
| [x] | *Detailed* shows range, bar, verdict, games and the small-sample warning | Auto (options, scan pictures) | |
| [x] | Dimming can be turned off and on | Auto (site) | |
| [x] | Holding Alt shows a badge on every visible value, and scrolling keeps them in place | Auto (options), by hand | Firefox: the wheel went back a page while Alt was held; fixed |
| [x] | Letting go of Alt, or pressing another key, hides the badges | Auto (options), by hand | Firefox: letting go opened the menu bar; fixed |
| [x] | Rows covered by a transparent link or button: tooltip and badges work, and the click still reaches the site | Auto (options), by hand | coachless.gg/champions |
| [x] | Values behind a menu or cookie banner show neither tooltip nor badge | Auto (options), by hand | lolalytics |
| [x] | Alt in a text field shows nothing | Auto (options) | |
| [x] | Sorting and *Update* in fixture 10 keep the marks on the right values | Auto (site) | |

## Teaching

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | The banner guides through both clicks; links on the page don't open; Escape cancels | Auto (teach, options), by hand | Firefox |
| [x] | Step 3 is prefilled with "WPA", "Change around 0" and "0", with a preview | Auto (teach), by hand | Firefox |
| [x] | Values in covered rows can be picked | Auto (options), by hand | coachless.gg/champions |
| [x] | Saving marks the column; *Edit* opens step 3 again | Auto (teach, options) | |
| [x] | Export, delete, import brings the rule and its marks back | Auto (options) | |

## Options

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | Confidence, decimals and minimum games change an open page at once | Auto (options) | |
| [x] | Reset, and Undo after it | Auto (options) | |
| [x] | Popup, options and welcome page in German and English, light and dark, at 1280 and 375 px | By hand (pictures), German also auto | |

## Real sites

Numbers change with every visit; compare a few with the page.

| | Site | Result on 2026-12-25 |
|---|---|---|
| [x] | lolalytics.com, tier list and champion page | 40 and 19 values: win rates and their change, not pick or ban rate |
| [x] | coachless.gg, champion page | 32 values |
| [x] | coachless.gg, champion list | 562 values, each row covered by a transparent button |
| [x] | coachless.gg, rune page (WPA) | Nothing by itself, on purpose. After teaching: compared with 0 |
| [x] | op.gg, tier list | Nothing: the page shows no game counts, so there is no margin to compute |
| [x] | play.limitlesstcg.com, aoestats.io, an NBA season on Wikipedia | 156, 11 and 60 values |
| [x] | Weather page, shop page with discounts | Nothing marked |
| [ ] | u.gg, leagueofgraphs.com | **Not checked:** both refuse automated browsers. Open a tier list, press *Scan once* and compare a few values |

## Updates

| | Check | How | Result for 1.0.0 |
|---|---|---|---|
| [x] | Reloading the extension with a page open leaves one copy, and hovering still works | Auto (perf), by hand | Chrome |
