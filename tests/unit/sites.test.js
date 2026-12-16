// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const sites = require('../../shared/sites.js');

test('a site is scheme + host name, without port or path', () => {
  assert.equal(sites.sitePatternFor('https://lolalytics.com/lol/tierlist/?lane=top'), 'https://lolalytics.com/*');
  assert.equal(sites.sitePatternFor('http://localhost:8080/tests/playground.html'), 'http://localhost/*');
  assert.equal(sites.sitePatternFor('https://www.u.gg/'), 'https://www.u.gg/*');
});

test('pages extensions cannot run on have no site', () => {
  for (const url of ['chrome://extensions', 'about:addons', 'file:///home/x.html', 'moz-extension://abc/popup.html', '', undefined, 'not a url']) {
    assert.equal(sites.sitePatternFor(url), null, String(url));
  }
});

test('only single-site patterns get a registration', () => {
  assert.equal(sites.isSitePattern('https://u.gg/*'), true);
  assert.equal(sites.isSitePattern('*://*/*'), false);
  assert.equal(sites.isSitePattern('https://*.u.gg/*'), false);
  assert.equal(sites.hostOfPattern('https://u.gg/*'), 'u.gg');
  assert.equal(sites.isOurRegistration(sites.registrationIdFor('https://u.gg/*')), true);
});

test('badge text', () => {
  assert.equal(sites.badgeText(0), '');
  assert.equal(sites.badgeText(28), '28');
  assert.equal(sites.badgeText(999), '999');
  assert.equal(sites.badgeText(1000), '999+');
  assert.equal(sites.badgeText(NaN), '');
});
