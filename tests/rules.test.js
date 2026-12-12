const test = require('node:test');
const assert = require('node:assert');
const { resolveLabel, classifyLocal, isSuspicious, normalize, hashText } = require('../src/content/rules.js');
const { mergeSettings } = require('../src/shared/settings.js');

const use = (id) => ({ tagName: 'use', textContent: '', getAttribute: (n) => (n === 'xlink:href' ? `#${id}` : null) });
const svg = (child, textContent = '') => ({ tagName: 'svg', textContent, querySelector: () => child });
const lookup = (map) => (id) => map[id] || null;

test('沿多層 use 參照鏈取得文字', () => {
  const map = {};
  for (let i = 0; i < 12; i++) map[`a${i}`] = svg(use(`a${i + 1}`));
  map.a12 = { tagName: 'text', textContent: '贊⁠助', querySelector: () => null };
  assert.equal(resolveLabel(use('a0'), lookup(map)), '贊助');
});

test('參照鏈循環或斷掉時回傳空字串', () => {
  assert.equal(resolveLabel(use('a'), lookup({ a: svg(use('b')), b: svg(use('a')) })), '');
  assert.equal(resolveLabel(use('missing'), lookup({})), '');
  assert.equal(resolveLabel(use('a'), lookup({ a: svg(null) })), '');
});

const categories = mergeSettings().categories;

test('本地規則：贊助、Reels、推薦', () => {
  assert.equal(classifyLocal({ labels: ['贊助​'] }, categories), 'sponsored');
  assert.equal(classifyLocal({ hasReelLink: true }, categories), 'reels');
  assert.equal(classifyLocal({ headerButtons: ['追蹤'] }, categories), 'suggested');
  assert.equal(classifyLocal({ headerLines: ['為你推薦'] }, categories), 'suggested');
});

test('本地規則：一般貼文不命中', () => {
  const signals = { labels: ['3天'], headerButtons: [], headerLines: ['王小明', '今天好想追蹤一下贊助'] };
  assert.equal(classifyLocal(signals, categories), null);
});

test('本地規則：停用的類別略過，改看下一個', () => {
  const off = mergeSettings({ categories: { sponsored: { enabled: false } } }).categories;
  assert.equal(classifyLocal({ labels: ['贊助'], headerButtons: ['追蹤'] }, off), 'suggested');
});

test('可疑貼文：外部連結或 CTA', () => {
  assert.equal(isSuspicious({ domains: ['example.com'] }), true);
  assert.equal(isSuspicious({ labels: ['瞭解詳情'] }), true);
  assert.equal(isSuspicious({ actionTexts: ['Shop Now'] }), true);
  assert.equal(isSuspicious({ domains: [], labels: ['3天'], actionTexts: ['讚', '留言'] }), false);
});

test('normalize 與 hashText', () => {
  assert.equal(normalize('⁠贊​助﻿ '), '贊助');
  assert.equal(hashText('abc'), hashText('abc'));
  assert.notEqual(hashText('abc'), hashText('abd'));
});
