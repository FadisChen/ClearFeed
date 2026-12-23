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
function loadWorker({ respond, tabsQuery, scripting } = {}) {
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
    permissions: { onAdded: event(), onRemoved: event(), contains: async () => Boolean(scripting) },
    scripting,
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

  return { send, save, local, session, sent, requests, reconcile: () => context.reconcile() };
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

const make = (key, text = key) => ({ ...post, key, text });
const httpError = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });
/** 內容含「壞」的批次一律回 400。 */
const rejectBad = async (body, _count, answer) => (body.input.includes('壞') ? httpError(400, 'blocked') : answer(body));
const classifyAll = (sw, posts) => Promise.all(posts.map((p) => sw.send({ type: 'classify', post: p })));

test('一則內容被 400 擋下：同批其他貼文仍有結果，也不算 API 錯誤', async () => {
  const sw = loadWorker({ respond: rejectBad });
  const results = await classifyAll(sw, ['a', 'b', '壞', 'd', 'e'].map((k) => make(k)));
  assert.deepEqual(results.map((r) => Boolean(r.probabilities)), [true, true, false, true, true]);
  assert.equal(results[2].error, 'blocked');
  assert.equal(sw.local.data.lastError, undefined);
});

test('整批都是 400：每批算一次，滿 3 批暫停', async () => {
  const sw = loadWorker({ respond: rejectBad });
  for (const n of [1, 2]) await classifyAll(sw, [make(`壞${n}a`), make(`壞${n}b`)]);
  assert.equal(sw.local.data.lastError.blocking, false);
  await classifyAll(sw, [make('壞3a'), make('壞3b')]);
  assert.equal(sw.local.data.lastError.blocking, true);
  const before = sw.requests.length;
  assert.ok((await classifyAll(sw, [make('ok')]))[0].error);
  assert.equal(sw.requests.length, before);
});

test('拆批重送不超過每日上限', async () => {
  const sw = loadWorker({ respond: rejectBad });
  sw.local.data.settings = { dailyLimit: 2 };
  await classifyAll(sw, ['a', 'b', 'c', '壞'].map((k) => make(k)));
  assert.equal(sw.requests.length, 2);
});

test('拆批途中關掉 LLM：剩下的不送', async () => {
  const sw = loadWorker({
    respond: async () => {
      await sw.save({ llm: false });
      return httpError(400, 'blocked');
    },
  });
  const results = await classifyAll(sw, [make('a'), make('b')]);
  assert.ok(results.every((r) => r.stale));
  assert.equal(sw.requests.length, 1);
});

test('金鑰無效的 400 不拆批，直接暫停', async () => {
  const sw = loadWorker({ respond: async () => httpError(400, 'API key not valid') });
  await classifyAll(sw, [make('a'), make('b')]);
  assert.equal(sw.requests.length, 1);
  assert.equal(sw.local.data.lastError.blocking, true);
});

test('404 直接暫停，不再呼叫', async () => {
  const sw = loadWorker({ respond: async () => httpError(404, 'model not found') });
  await classifyAll(sw, [make('a')]);
  await classifyAll(sw, [make('b')]);
  assert.equal(sw.requests.length, 1);
});

test('503 後重試成功', async () => {
  const sw = loadWorker({ respond: async (body, count, answer) => (count === 1 ? httpError(503, 'busy') : answer(body)) });
  assert.ok((await classifyAll(sw, [make('a')]))[0].probabilities);
  assert.equal(sw.local.data.lastError, undefined);
});

test('持續斷線：重試 2 次後回報為暫時性錯誤，不暫停', async () => {
  const sw = loadWorker({ respond: async () => { throw new TypeError('Failed to fetch'); } });
  const [result] = await classifyAll(sw, [make('a')]);
  assert.deepEqual({ ...result }, { error: 'Failed to fetch', transient: true });
  assert.equal(sw.requests.length, 3);
  assert.equal(sw.local.data.lastError.blocking, false);
});

test('回應缺一題：只有那題沒有結果，也不寫進快取', async () => {
  const sw = loadWorker({
    respond: async () => ({ ok: true, status: 200, json: async () => ({ answers: { p1: { probabilities: { normal: 1 } } } }) }),
  });
  const [a, b] = await classifyAll(sw, [make('a'), make('b')]);
  assert.ok(a.probabilities);
  assert.ok(b.error);
  assert.equal(Object.keys(sw.session.data).length, 1);
});

test('口播業配有時間窗沒結果：照樣回傳，但不寫進快取', async () => {
  const sw = loadWorker({ respond: rejectBad });
  const response = await sw.send({ type: 'segments', videoId: 'v1', windows: [{ text: 'a' }, { text: '壞' }] });
  assert.deepEqual(response.probabilities.map(Boolean), [true, false]);
  assert.equal(sw.local.data.segmentCache, undefined);
});

test('身分相同但內文不同的貼文不共用結果；完全相同才用快取', async () => {
  const sw = loadWorker();
  await classifyAll(sw, [make('same', '旅遊照片')]);
  await classifyAll(sw, [make('same', '限時特價')]);
  assert.equal(sw.requests.length, 2);
  await classifyAll(sw, [make('same', '限時特價')]);
  assert.equal(sw.requests.length, 2);
});

test('service worker 重啟後，同一則不重複計入隱藏數', async () => {
  const first = loadWorker();
  await Promise.all([1, 2].map(() => first.send({ type: 'hidden', key: 'k1' })));
  assert.equal(first.local.data.stats.hidden, 1);
  const second = loadWorker();
  Object.assign(second.session.data, first.session.data);
  await second.send({ type: 'hidden', key: 'k1' });
  await second.send({ type: 'hidden', key: 'k2' });
  assert.equal(second.local.data.stats.hidden, 1);
});

test('一個網站註冊失敗，不影響其他網站', async () => {
  const registered = [];
  const sw = loadWorker({
    scripting: {
      getRegisteredContentScripts: async () => [],
      unregisterContentScripts: async () => {},
      registerContentScripts: async ([script]) => {
        if (script.id.includes('bad')) throw new Error('測試用的註冊失敗');
        registered.push(script.id);
      },
    },
  });
  sw.local.data.adSites = { 'https://bad.example': {}, 'https://good.example': {} };
  await sw.reconcile();
  assert.deepEqual(registered, ['ads:https://good.example']);
});
