const test = require('node:test');
const assert = require('node:assert');
const { mergeSettings, pacificDay, llmSignature, youtubeMode, DEFAULTS } = require('../src/shared/settings.js');

test('空值得到預設值', () => {
  assert.deepEqual(mergeSettings(undefined), DEFAULTS);
});

test('不合法的值回到預設或夾在範圍內', () => {
  const s = mergeSettings({ action: 'nope', dailyLimit: -5, categories: { reels: { threshold: 2 } } });
  assert.equal(s.action, 'collapse');
  assert.equal(s.dailyLimit, 0);
  assert.equal(s.categories.reels.threshold, 0.99);
});

test('門檻改變不影響 llmSignature，指示改變才影響', () => {
  const base = llmSignature(mergeSettings());
  assert.equal(llmSignature(mergeSettings({ categories: { sponsored: { threshold: 0.6 } } })), base);
  assert.notEqual(llmSignature(mergeSettings({ instructions: 'x' })), base);
});

test('pacificDay 以太平洋時間換日', () => {
  assert.equal(pacificDay(new Date('2026-01-02T07:59:00Z')), '2026-01-01');
  assert.equal(pacificDay(new Date('2026-01-02T08:00:00Z')), '2026-01-02');
});

test('youtubeMode：摺疊視同移除，可單獨關閉', () => {
  assert.equal(youtubeMode(mergeSettings()), 'remove');
  assert.equal(youtubeMode(mergeSettings({ action: 'mark' })), 'mark');
  assert.equal(youtubeMode(mergeSettings({ youtube: false })), '');
  assert.equal(youtubeMode(mergeSettings({ enabled: false })), '');
});
