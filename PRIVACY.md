# Privacy

Margin of Error Overlay collects nothing.

- **No network requests.** The extension never contacts a server: not ours, not anyone's. It has no analytics, no error reporting and no update checks of its own (browser stores update extensions themselves).
- **No remote code.** Everything it runs ships inside the extension package.
- **What it reads:** the text of pages on sites you switch it on for, or a page where you press *Scan once* or *Teach a value*. It reads them only to find numbers, in your browser, and keeps nothing from them.
- **What it stores, in your browser only:**
  - your settings (confidence level, comparison value, tooltip style, dimming, peek key, theme, decimals, sample warning, uncertain matches), in the browser's extension storage. If you are signed in to your browser with sync turned on, the browser syncs these few settings between your devices.
  - rules you teach it: the site's host name, a page path pattern, CSS selectors and the name you gave the value. These stay on this device unless you export them yourself.
- **Permissions:**
  - *storage*: for the settings and rules above.
  - *activeTab* and *scripting*: to scan the current tab when you ask, through the popup or the keyboard shortcut.
  - *Access to a site* (asked for site by site, only when you switch a site on): to scan that site's pages when you open them. Switching the site off removes the permission.

Firefox's data-collection declaration for this add-on is "none".

Questions: open an issue in the repository.
