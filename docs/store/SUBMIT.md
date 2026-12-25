# Submitting 1.0.0 to the stores

Everything you need is ready. You upload one file per store and copy texts from this folder.

The steps follow the stores' documentation as read on 25 December 2026. A label on the real form may read a little differently; where the documentation didn't name a field, it says so here.

## Before you start

1. Merge the pull request `release-1.0` into `main`. The privacy policy link below points at `main`.
2. In the repository folder run `npm ci` and `npm run package`. You get:
   - `dist/margin-of-error-overlay-chrome-1.0.0.zip`
   - `dist/margin-of-error-overlay-firefox-1.0.0.zip`
3. Pictures: `docs/store/images/en`, `docs/store/images/de` and `docs/store/images/promo-440x280.png`.
4. Texts: `listing-en.md` and `listing-de.md`.

Links used in both stores:

| Field | Value |
| --- | --- |
| Homepage | `https://github.com/TwipleK/margin-of-error-overlay` |
| Support | `https://github.com/TwipleK/margin-of-error-overlay/issues` |
| Privacy policy | `https://github.com/TwipleK/margin-of-error-overlay/blob/main/PRIVACY.md` |

## Chrome Web Store

### Account (once)

1. Open https://chrome.google.com/webstore/devconsole and sign in. The email of the account can't be changed later, so choose the Google account you want to keep.
2. Accept the agreement and pay the one-time registration fee.
3. On the *Account* page enter a publisher name (it's shown on the store page), enter a contact email and click the link in the mail you get.
4. Declare whether you are a trader. A trader acts for "trade, business, craft or profession". For a free hobby project "non-trader" is the usual answer, but it's your declaration.

### Upload

1. *Add new item* → choose `margin-of-error-overlay-chrome-1.0.0.zip`.

### Store listing

1. Language: English. Paste the description from `listing-en.md`. Name and summary are already there from the package.
2. Category: the one closest to a tool for reading web pages (for example *Tools*).
3. Store icon: `icons/icon-128.png`.
4. Screenshots: all five from `docs/store/images/en`, in order.
5. Small promo tile: `docs/store/images/promo-440x280.png`. Marquee tile and video: leave empty.
6. Homepage and support URL: from the table above. *Official URL* and *Mature content*: leave as they are.
7. Switch the language to German, paste the description from `listing-de.md` and upload the five pictures from `docs/store/images/de`.

### Privacy

**Single purpose**

> Shows the statistical margin of error next to win rates and similar statistics on web pages the user chooses.

**Permission justifications**

| Permission | Text |
| --- | --- |
| `storage` | Saves the user's settings (confidence level, theme and similar) and the rules they create for finding values on a page. |
| `activeTab` | Lets the user scan the current page once, or teach the extension a value on it, by pressing a button in the popup. No lasting access is needed for this. |
| `scripting` | Injects the extension's own content scripts, which find the numbers and draw the overlay, into the current tab after a click and into sites the user has switched on. |
| Host permissions (`*://*/*`, optional) | Statistics appear on many different sites, so the extension can't list them in advance. Nothing is granted at install. When the user switches the extension on for a site, it asks for that one site only. Switching it off removes the permission. |

**Remote code:** No, I am not using remote code. (Everything is inside the package.)

**Data usage:** tick no data type. The extension reads numbers on the page inside the browser and sends nothing anywhere. If there is a box *I do not collect any user data*, tick it (Google announced it for January 2027). Then tick the certifications below, after reading them: the extension sells and transfers no data and uses none for anything else.

**Privacy policy:** the link from the table. From January 2027 it's required even if nothing is collected.

### Distribution

Free, *Public*, all regions.

### Test instructions

No login is needed. If you like, paste:

> Open a page with win rates and numbers of games, for example the standings on https://en.wikipedia.org/wiki/2023%E2%80%9324_NBA_season. Click the toolbar button and press "Scan once", then point at an underlined value.

### Submit

*Submit for review*. In the dialog you can choose to publish yourself after the review; you then have 30 days. Google says most reviews take a few days, some a few weeks. The optional `*://*/*` can make it longer.

## Firefox (addons.mozilla.org)

### Account (once)

1. Open https://addons.mozilla.org/developers/ and sign in with a Mozilla account. Be ready to turn on two-step sign-in if it asks for it.

### Upload

1. *Submit a New Add-on* → *On this site*.
2. Choose `margin-of-error-overlay-firefox-1.0.0.zip` and wait for the validation. What it may show is listed under "Known validation messages" below.
3. Platform: Firefox for desktop only. **Not** Android: the overlay needs a mouse and a keyboard.
4. *Do you need to submit source code?* **No.** The files in the package are the original source, not minified and not generated.

### Describe the add-on

1. Name and summary: already filled in. Add-on URL: `margin-of-error-overlay`.
2. Description: from `listing-en.md`. Then add German and paste `listing-de.md`.
3. Not experimental, needs no payment.
4. Category: up to two. *Games & Entertainment* and *Other* fit, if they are offered.
5. Support website: from the table. Support email: optional; it's shown publicly.
6. License: MIT.
7. Privacy policy: only required if data leaves the device, which it doesn't. You can still paste the text of `PRIVACY.md`.
8. Notes for reviewers:

> Plain JavaScript, no build step, no minified code, no dependencies, no network requests. To test: open a page with win rates and numbers of games, for example the standings on https://en.wikipedia.org/wiki/2023%E2%80%9324_NBA_season, click the toolbar button and press "Scan once". Host permissions are optional and asked for one site at a time.

9. *Submit version*. After that, open the add-on's page in the Developer Hub and add the five pictures from `docs/store/images/en` with the captions from the listing files.

### The add-on ID

The package already contains the ID `margin-of-error-overlay@twiplek.github.io` (in `manifest.json`). It only looks like an email address; no mailbox is needed. Firefox recognises the add-on by it, so **it stays fixed after the first submission**: with another ID, an update would count as a different add-on.

### Known validation messages

One warning, no errors: `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`. It says Firefox for *Android* understands the data-collection key only from version 142, while the package allows 140. The extension isn't offered for Android, and 140 is the long-term support version (ESR), so it stays as it is.

## After both are live

- Put the two store links into the README under *Install*.
- For the next version: raise `version` in `manifest.json` and `package.json`, run the tests and `npm run package`, and upload the new zips to the same items.
