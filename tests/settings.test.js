const test = require('node:test');
const assert = require('node:assert');
const { mergeSettings, pacificDay, llmSignature, youtubeFlags, DEFAULTS } = require('../src/shared/settings.js');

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

test('youtubeFlags：贊助卡片摺疊視同移除，可單獨關閉', () => {
  assert.equal(youtubeFlags(mergeSettings()).yt, 'remove');
  assert.equal(youtubeFlags(mergeSettings({ action: 'mark' })).yt, 'mark');
  assert.equal(youtubeFlags(mergeSettings({ youtube: false })).yt, '');
});

test('youtubeFlags：Shorts 與推薦區塊預設關閉，不受處置方式與贊助開關影響', () => {
  assert.deepEqual(youtubeFlags(mergeSettings()), { yt: 'remove', shorts: false, shelves: false });
  assert.deepEqual(
    youtubeFlags(mergeSettings({ action: 'mark', youtube: false, youtubeShorts: true, youtubeShelves: true })),
    { yt: '', shorts: true, shelves: true },
  );
  assert.equal(mergeSettings({ youtubeShorts: 'yes' }).youtubeShorts, false);
});

test('youtubeFlags：總開關關閉時全部停用', () => {
  const settings = mergeSettings({ enabled: false, youtubeShorts: true, youtubeShelves: true });
  assert.deepEqual(youtubeFlags(settings), { yt: '', shorts: false, shelves: false });
});

test('youtubeSponsorMode：預設只標記；總開關或 LLM 關閉時停用', () => {
  const { youtubeSponsorMode } = require('../src/shared/settings.js');
  assert.equal(youtubeSponsorMode(mergeSettings()), 'mark');
  assert.equal(youtubeSponsorMode(mergeSettings({ youtubeSponsor: 'skip' })), 'skip');
  assert.equal(youtubeSponsorMode(mergeSettings({ youtubeSponsor: 'nope' })), 'mark');
  assert.equal(youtubeSponsorMode(mergeSettings({ enabled: false })), 'off');
  assert.equal(youtubeSponsorMode(mergeSettings({ llm: false })), 'off');
});
