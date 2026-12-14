const test = require('node:test');
const assert = require('node:assert');
const { buildRequest, parseResponse, shouldHide, describeShape } = require('../src/background/decisions.js');
const { mergeSettings } = require('../src/shared/settings.js');

test('buildRequest：每則一題，選項只含啟用的類別', () => {
  const settings = mergeSettings({ categories: { reels: { enabled: false } }, instructions: '團購也算廣告' });
  const req = buildRequest([{ text: 'A'.repeat(1000), author: '甲', domains: ['x.com'] }, { text: 'B' }], settings);
  assert.equal(req.model, 'gemini-decision-1');
  assert.deepEqual(Object.keys(req.questions), ['p1', 'p2']);
  assert.equal(req.questions.p1.type, 'choice');
  assert.deepEqual(Object.keys(req.questions.p1.criteria), ['normal', 'sponsored', 'suggested']);
  assert.match(req.questions.p2.instructions, /\[POST 2\].*團購也算廣告/);
  assert.match(req.input, /\[POST 1\][\s\S]*x\.com[\s\S]*\[POST 2\]/);
  assert.ok(!req.input.includes('A'.repeat(601)));
});

test('parseResponse：取出機率，缺欄位時丟出明確錯誤', () => {
  const json = { answers: { p1: { probabilities: { normal: 1 } } } };
  assert.deepEqual(parseResponse(json, 1), [{ normal: 1 }]);
  assert.throws(() => parseResponse(json, 2), /answers\.p2\.probabilities/);
  assert.throws(() => parseResponse({}, 1), /answers\.p1/);
});

test('shouldHide：依門檻與啟用狀態', () => {
  const settings = mergeSettings({ categories: { sponsored: { threshold: 0.6 }, suggested: { enabled: false } } });
  assert.deepEqual(shouldHide({ sponsored: 0.7, suggested: 0.99 }, settings), { category: 'sponsored', probability: 0.7 });
  assert.equal(shouldHide({ sponsored: 0.5, reels: 0.79 }, settings), null);
});

test('describeShape 不帶任何值', () => {
  assert.deepEqual(describeShape({ a: 'secret', b: [{ c: 1 }], d: null }), { a: 'string', b: [{ c: 'number' }], d: 'null' });
});

const { judge, isInterestPost } = require('../src/background/decisions.js');
const withInterest = mergeSettings({ interests: '攝影、程式設計', dislikes: '政治' });

test('isInterestPost：有填興趣且本地規則判為推薦才算', () => {
  assert.equal(isInterestPost('suggested', withInterest), true);
  assert.equal(isInterestPost('sponsored', withInterest), false);
  assert.equal(isInterestPost('suggested', mergeSettings()), false);
  assert.equal(isInterestPost('suggested', mergeSettings({ interests: '  ' })), false);
});

test('buildRequest：推薦貼文改問興趣，可與一般貼文同批', () => {
  const req = buildRequest([{ text: 'A', kind: 'recommended' }, { text: 'B' }], withInterest);
  assert.deepEqual(Object.keys(req.questions.p1.criteria), ['relevant', 'suggested', 'sponsored']);
  assert.match(req.questions.p1.instructions, /攝影、程式設計.*政治/);
  assert.deepEqual(Object.keys(req.questions.p2.criteria), ['normal', 'sponsored', 'suggested', 'reels']);
  assert.ok(!req.questions.p2.instructions.includes('攝影'));
});

test('judge：推薦貼文等待中摺疊，相關展開，不相關摺疊', () => {
  assert.deepEqual(judge('suggested', {}, withInterest), { category: 'suggested', pending: true });
  assert.equal(judge('suggested', { probabilities: { relevant: 0.6, suggested: 0.4 } }, withInterest), null);
  assert.deepEqual(judge('suggested', { probabilities: { relevant: 0.1, suggested: 0.9 } }, withInterest),
    { category: 'suggested', probability: 0.9, source: 'LLM' });
});

test('judge：無法判斷時照舊摺疊', () => {
  const local = { category: 'suggested', source: '本地' };
  assert.deepEqual(judge('suggested', { error: '沒有金鑰' }, withInterest), local);
  assert.deepEqual(judge('suggested', {}, mergeSettings({ interests: 'x', llm: false })), local);
  assert.deepEqual(judge('suggested', { noText: true }, withInterest), local);
});

test('judge：其他情況維持原行為', () => {
  assert.deepEqual(judge('sponsored', {}, withInterest), { category: 'sponsored', source: '本地' });
  assert.deepEqual(judge('suggested', {}, mergeSettings()), { category: 'suggested', source: '本地' });
  assert.equal(judge(null, {}, mergeSettings()), null);
  assert.equal(judge(null, { probabilities: { sponsored: 0.95 } }, mergeSettings({ llm: false })), null);
  assert.equal(judge(null, { probabilities: { sponsored: 0.95 } }, mergeSettings()).source, 'LLM');
});

test('興趣改變要重新判斷', () => {
  const { llmSignature } = require('../src/shared/settings.js');
  assert.notEqual(llmSignature(withInterest), llmSignature(mergeSettings()));
});
