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
