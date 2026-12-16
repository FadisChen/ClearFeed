const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const BACKGROUND = path.join(__dirname, '../src/background');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const event = () => {
  const listeners = [];
  return { listeners, addListener: (fn) => listeners.push(fn) };
};

/** 把 sw.js 載入到隔離環境；chrome 與 fetch 是假的。 */
function loadWorker({ respond, tabsQuery } = {}) {
  const changed = event();
  const messages = event();
  const sent = [];
  const requests = [];

  const area = (name) => {
    const data = {};
    return {
      data,
      get: async (keys) => structuredClone(Object.fromEntries(
        [].concat(keys).filter((k) => k in data).map((k) => [k, data[k]]),
      )),
      set: async (items) => {
        Object.assign(data, structuredClone(items));
        const changes = Object.fromEntries(Object.keys(items).map((k) => [k, {}]));
        queueMicrotask(() => changed.listeners.forEach((fn) => fn(changes, name)));
      },
      remove: async (key) => { delete data[key]; },
    };
  };
  const local = area('local');
  const session = area('session');
  local.data.apiKey = 'test-key';

  const chrome = {
    storage: { local, session, onChanged: changed },
    runtime: { id: 'ext', onMessage: messages, onInstalled: event(), getURL: (p) => `chrome-extension://ext/${p}` },
    action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async () => {} },
    permissions: { onAdded: event(), onRemoved: event(), contains: async () => false },
    tabs: {
      query: tabsQuery || (async () => [{ id: 1 }]),
      sendMessage: async (_id, message) => { sent.push(message); },
    },
  };

  const answer = (body) => ({
    ok: true,
    status: 200,
    json: async () => ({
      answers: Object.fromEntries(Object.keys(body.questions).map((k) => [k, { probabilities: { normal: 1 } }])),
    }),
  });

  const context = vm.createContext({
    chrome, console, setTimeout, clearTimeout, AbortSignal, URL,
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      return respond ? respond(body, requests.length, answer) : answer(body);
    },
  });
  const load = (file) => vm.runInContext(fs.readFileSync(path.resolve(BACKGROUND, file), 'utf8'), context);
  context.importScripts = (...files) => files.forEach(load);
  load('sw.js');

  const send = (message) => new Promise((resolve) => {
    messages.listeners[0](message, { id: 'ext' }, resolve);
  });
  const save = (settings) => local.set({ settings });

  return { send, save, local, session, sent, requests };
}

const post = { key: 'k1', text: '限時優惠', author: '甲', domains: [], kind: 'normal' };

test('排隊中關掉 LLM：不呼叫 API', async () => {
  const sw = loadWorker();
  const response = sw.send({ type: 'classify', post });
  await sleep(20);
  await sw.save({ llm: false });
  assert.equal((await response).stale, true);
  assert.equal(sw.requests.length, 0);
});

test('排隊中改興趣：不送出，也不寫進舊設定的快取', async () => {
  const sw = loadWorker();
  const response = sw.send({ type: 'classify', post });
  await sleep(20);
  await sw.save({ interests: '露營' });
  assert.equal((await response).stale, true);
  assert.equal(sw.requests.length, 0);
  assert.equal(Object.keys(sw.session.data).length, 0);
});

test('口播業配分批途中關掉 LLM：剩下的批次不送', async () => {
  const sw = loadWorker({
    respond: async (body, count, answer) => {
      if (count === 1) await sw.save({ llm: false });
      return answer(body);
    },
  });
  const windows = Array.from({ length: 15 }, (_, i) => ({ text: `第 ${i} 段` }));
  const response = await sw.send({ type: 'segments', videoId: 'v1', windows });
  assert.ok(response.error);
  assert.equal(sw.requests.length, 1);
  assert.equal(sw.local.data.segmentCache, undefined);
});

test('429 等待重試時關掉 LLM：不再重送，也不記成 API 錯誤', async () => {
  const sw = loadWorker({
    respond: async () => ({ ok: false, status: 429, json: async () => null }),
  });
  const response = sw.send({ type: 'classify', post });
  await sleep(600);
  await sw.save({ llm: false });
  assert.equal((await response).stale, true);
  assert.equal(sw.requests.length, 1);
  assert.equal(sw.local.data.lastError, undefined);
});

test('快速關再開：分頁最後收到的是最新設定', async () => {
  let queries = 0;
  const sw = loadWorker({
    tabsQuery: async () => {
      if (++queries === 1) await sleep(50);
      return [{ id: 1 }];
    },
  });
  await sw.save({ llm: false });
  await sleep(10);
  await sw.save({ llm: true });
  await sleep(150);
  assert.equal(sw.sent.at(-1).settings.llm, true);
});

test('換模型後不沿用舊的口播業配快取', async () => {
  const sw = loadWorker();
  const old = { at: 1, probabilities: [{ content: 0, sponsor: 1 }] };
  sw.local.data.segmentCache = { '1:v1': old };
  await sw.send({ type: 'segments', videoId: 'v1', windows: [{ text: '片段' }] });
  assert.equal(sw.requests.length, 1);
  assert.equal(sw.requests[0].model, 'gemini-decision-2');
});
