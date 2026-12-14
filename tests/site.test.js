const test = require('node:test');
const assert = require('node:assert');
const { siteOrigin, looksLikeAdWall } = require('../src/generic/site.js');
const { adMode, mergeSettings } = require('../src/shared/settings.js');

test('siteOrigin：只接受 https，排除有專用功能的網站', () => {
  assert.equal(siteOrigin('https://news.example.com/a?b=1'), 'https://news.example.com');
  for (const url of ['http://example.com', 'chrome://extensions', 'https://www.facebook.com/', 'https://m.youtube.com/', 'not a url', undefined]) {
    assert.equal(siteOrigin(url), null);
  }
});

test('looksLikeAdWall：提到擋廣告才算，一般彈窗不算', () => {
  assert.equal(looksLikeAdWall('偵測到您使用廣告攔截器，請關閉後繼續閱讀'), true);
  assert.equal(looksLikeAdWall('Please disable your Ad Blocker'), true);
  assert.equal(looksLikeAdWall('Please allow ads on our site'), true);
  assert.equal(looksLikeAdWall('我們使用 cookie 投放個人化廣告'), false);
  assert.equal(looksLikeAdWall('訂閱電子報'), false);
  assert.equal(looksLikeAdWall('You can turn off personalised advertising at any time'), false);
  assert.equal(looksLikeAdWall('Turn off your ads blocker'), true);
});

test('adMode：摺疊視同移除，總開關關閉時停用', () => {
  assert.equal(adMode(mergeSettings()), 'hide');
  assert.equal(adMode(mergeSettings({ action: 'mark' })), 'mark');
  assert.equal(adMode(mergeSettings({ enabled: false })), '');
});
