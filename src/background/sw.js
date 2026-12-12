importScripts('../shared/settings.js', '../content/rules.js', 'decisions.js');

const F = globalThis.FBAD;
const BATCH_SIZE = 10;
const DEBOUNCE_MS = 300;
const RETRIES_429 = 3;
const MAX_BAD_REQUESTS = 3;

let pending = [];
let timer = null;
let badRequests = 0;
const inFlight = new Map();
const hiddenKeys = new Set();

// content script 只透過訊息拿設定，碰不到 storage 裡的 API key。
try {
  chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
    ?.catch((e) => console.warn('setAccessLevel', e.message));
} catch (e) {
  console.warn('setAccessLevel', e.message);
}

const getSettings = async () => F.mergeSettings((await chrome.storage.local.get('settings')).settings);

// --- 統計與 badge ---
let statsChain = Promise.resolve();

async function readStats() {
  const { stats } = await chrome.storage.local.get('stats');
  const day = F.pacificDay();
  return stats && stats.day === day ? stats : { day, requests: 0, tokens: 0, hidden: 0 };
}

function updateStats(change) {
  statsChain = statsChain.then(async () => {
    const stats = await readStats();
    change(stats);
    await chrome.storage.local.set({ stats });
    await updateBadge(stats);
  }).catch((e) => console.error('stats', e));
  return statsChain;
}

async function updateBadge(stats) {
  const { lastError } = await chrome.storage.local.get('lastError');
  await chrome.action.setBadgeBackgroundColor({ color: lastError ? '#c62828' : '#455a64' });
  await chrome.action.setBadgeText({ text: lastError ? '!' : String((stats || await readStats()).hidden || '') });
}

async function setError(status, message, blocking) {
  await chrome.storage.local.set({ lastError: { status, message, blocking, at: Date.now() } });
  await updateBadge();
}

async function clearError() {
  badRequests = 0;
  await chrome.storage.local.remove('lastError');
  await updateBadge();
}

// --- API ---
async function post(apiKey, body) {
  const res = await fetch(F.ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => null);
  await updateStats((s) => {
    s.requests += 1;
    s.tokens += json?.usage?.total_tokens || 0;
  });
  if (res.ok) return json;
  const error = new Error(json?.error?.message || `HTTP ${res.status}`);
  error.status = res.status;
  throw error;
}

async function callWithRetry(apiKey, body) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await post(apiKey, body);
    } catch (e) {
      if (e.status !== 429 || attempt >= RETRIES_429) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function recordFailure(e) {
  if (!e.status) return setError(0, e.message, false);
  if (e.status === 400) badRequests += 1;
  // 單次 400 可能只是某則內容被安全機制擋下，不能因此停掉全部。
  const blocking = e.status === 401 || e.status === 403
    || (e.status === 400 && (/api.?key/i.test(e.message) || badRequests >= MAX_BAD_REQUESTS));
  return setError(e.status, e.message, blocking);
}

async function runBatch(batch) {
  const settings = await getSettings();
  const { apiKey, lastError } = await chrome.storage.local.get(['apiKey', 'lastError']);
  const fail = (error) => batch.forEach((item) => item.resolve({ error }));

  if (!apiKey) return fail('尚未設定 API key');
  if (lastError?.blocking) return fail(lastError.message);
  if (!F.enabledCategories(settings).length) return fail('沒有啟用任何類別');
  if ((await readStats()).requests >= settings.dailyLimit) return fail('已達每日 request 上限');

  try {
    const json = await callWithRetry(apiKey, F.buildRequest(batch.map((i) => i.post), settings));
    const results = F.parseResponse(json, batch.length);
    badRequests = 0;
    if (lastError) await clearError();
    await chrome.storage.session.set(Object.fromEntries(batch.map((item, i) => [item.cacheKey, results[i]])));
    batch.forEach((item, i) => item.resolve({ probabilities: results[i] }));
  } catch (e) {
    await recordFailure(e);
    fail(e.message);
  }
}

function flush() {
  clearTimeout(timer);
  timer = null;
  if (pending.length) runBatch(pending.splice(0, BATCH_SIZE));
  if (pending.length) timer = setTimeout(flush, DEBOUNCE_MS);
}

async function classify(post) {
  const signature = F.llmSignature(await getSettings());
  const cacheKey = `c:${F.hashText(`${signature}|${post.key}`)}`;
  const cached = (await chrome.storage.session.get(cacheKey))[cacheKey];
  if (cached) return { probabilities: cached };
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

  const promise = new Promise((resolve) => {
    pending.push({ post, cacheKey, resolve });
    if (pending.length >= BATCH_SIZE) flush();
    else timer ??= setTimeout(flush, DEBOUNCE_MS);
  }).finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, promise);
  return promise;
}

async function testKey() {
  const { apiKey } = await chrome.storage.local.get('apiKey');
  if (!apiKey) return { ok: false, message: '尚未填入 API key' };
  try {
    const json = await post(apiKey, {
      model: F.MODEL,
      input: '測試',
      questions: { p1: { type: 'choice', instructions: '選 a', criteria: { a: 'a', b: 'b' } } },
    });
    await clearError();
    F.parseResponse(json, 1);
    return { ok: true, shape: F.describeShape(json) };
  } catch (e) {
    return { ok: false, status: e.status, message: e.message };
  }
}

// --- 事件 ---
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const handlers = {
    getSettings,
    classify: () => classify(message.post),
    hidden: async () => {
      if (!hiddenKeys.has(message.key)) {
        hiddenKeys.add(message.key);
        await updateStats((s) => { s.hidden += 1; });
      }
      return {};
    },
    testKey: () => (sender.url?.startsWith(chrome.runtime.getURL('src/options/'))
      ? testKey()
      : Promise.resolve({ ok: false, message: '不允許的來源' })),
  };
  const handler = handlers[message?.type];
  if (!handler) return false;
  handler().then(sendResponse, (e) => sendResponse({ error: e.message }));
  return true;
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes.settings || changes.apiKey)) return;
  await clearError();
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({ url: ['https://www.facebook.com/*', 'https://www.youtube.com/*'] });
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'settings', settings }).catch(() => {});
  }
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
