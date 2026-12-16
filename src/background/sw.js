importScripts('../shared/settings.js', '../content/rules.js', 'decisions.js', '../generic/site.js', 'ads.js');

const F = globalThis.FBAD;
const BATCH_SIZE = 10;
const DEBOUNCE_MS = 300;
const RETRIES_429 = 3;
const MAX_BAD_REQUESTS = 3;
const MAX_CACHED_VIDEOS = 500;
const MAX_WINDOWS = 1000;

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

/** stillWanted 在每次送出前確認；排隊或等重試的期間，使用者可能已經關掉開關。 */
async function callWithRetry(apiKey, body, stillWanted) {
  for (let attempt = 0; ; attempt++) {
    if (!await stillWanted()) throw Object.assign(new Error('設定已變更'), { stale: true });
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

/** 能不能呼叫 API；不能時回傳原因。 */
async function checkQuota(settings) {
  const { apiKey, lastError } = await chrome.storage.local.get(['apiKey', 'lastError']);
  let blocked = null;
  if (!apiKey) blocked = '尚未設定 API key';
  else if (lastError?.blocking) blocked = lastError.message;
  else if ((await readStats()).requests >= settings.dailyLimit) blocked = '已達每日 request 上限';
  return { apiKey, lastError, blocked };
}

async function runBatch(batch) {
  const settings = await getSettings();
  const { apiKey, lastError, blocked } = await checkQuota(settings);
  const fail = (error) => batch.forEach((item) => item.resolve({ error }));
  // stale：判斷依據的設定已經過時，content script 丟掉這次回應、需要時重問。
  const discard = (items) => items.forEach((item) => item.resolve({ stale: true }));

  if (!F.llmActive(settings)) return discard(batch);
  if (blocked) return fail(blocked);
  if (!F.enabledCategories(settings).length) return fail('沒有啟用任何類別');

  // cacheKey 是排隊當下的設定算的；設定改過的項目不能用新提示詢問後寫進舊 key。
  const signature = F.llmSignature(settings);
  discard(batch.filter((item) => item.signature !== signature));
  batch = batch.filter((item) => item.signature === signature);
  if (!batch.length) return;

  try {
    const json = await callWithRetry(apiKey, F.buildRequest(batch.map((i) => i.post), settings),
      async () => F.llmActive(await getSettings()));
    const results = F.parseResponse(json, batch.length);
    badRequests = 0;
    if (lastError) await clearError();
    await chrome.storage.session.set(Object.fromEntries(batch.map((item, i) => [item.cacheKey, results[i]])));
    batch.forEach((item, i) => item.resolve({ probabilities: results[i] }));
  } catch (e) {
    if (e.stale) return discard(batch);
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
  const cacheKey = `c:${F.hashText(`${F.MODEL}|${signature}|${post.kind}|${post.key}`)}`;
  const cached = (await chrome.storage.session.get(cacheKey))[cacheKey];
  if (cached) return { probabilities: cached };
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

  const promise = new Promise((resolve) => {
    pending.push({ post, signature, cacheKey, resolve });
    if (pending.length >= BATCH_SIZE) flush();
    else timer ??= setTimeout(flush, DEBOUNCE_MS);
  }).finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, promise);
  return promise;
}

// --- YouTube 口播業配 ---
let cacheChain = Promise.resolve();

const readSegmentCache = async () => (await chrome.storage.local.get('segmentCache')).segmentCache || {};

function writeSegmentCache(key, probabilities) {
  cacheChain = cacheChain.then(async () => {
    const cache = await readSegmentCache();
    cache[key] = { at: Date.now(), probabilities };
    const keys = Object.keys(cache).sort((a, b) => cache[b].at - cache[a].at);
    for (const old of keys.slice(MAX_CACHED_VIDEOS)) delete cache[old];
    await chrome.storage.local.set({ segmentCache: cache });
  }).catch((e) => console.error('segmentCache', e));
  return cacheChain;
}

const segmentKey = (videoId) => `${F.MODEL}:${F.SEGMENT_PROMPT_VERSION}:${videoId}`;

/** content script 在碰播放器之前先問：拿到字幕後有沒有辦法判斷。 */
async function segmentsReady(videoId) {
  const settings = await getSettings();
  if (F.youtubeSponsorMode(settings) === 'off') return { ready: false };
  if ((await readSegmentCache())[segmentKey(videoId)]) return { ready: true };
  return { ready: !(await checkQuota(settings)).blocked };
}

async function judgeSegments(key, windows) {
  const wanted = async () => F.youtubeSponsorMode(await getSettings()) !== 'off';
  const off = { error: '口播業配偵測已關閉' };
  if (!await wanted()) return off;
  const cached = (await readSegmentCache())[key];
  if (cached?.probabilities.length === windows.length) return { probabilities: cached.probabilities };

  const probabilities = [];
  for (let i = 0; i < windows.length; i += BATCH_SIZE) {
    const { apiKey, lastError, blocked } = await checkQuota(await getSettings());
    if (blocked) return { error: blocked };
    const batch = windows.slice(i, i + BATCH_SIZE);
    try {
      const json = await callWithRetry(apiKey, F.buildSegmentRequest(batch), wanted);
      probabilities.push(...F.parseResponse(json, batch.length));
      badRequests = 0;
      if (lastError) await clearError();
    } catch (e) {
      if (e.stale) return off;
      await recordFailure(e);
      return { error: e.message };
    }
  }
  await writeSegmentCache(key, probabilities);
  return { probabilities };
}

function segments(videoId, windows) {
  if (!Array.isArray(windows) || !windows.length || windows.length > MAX_WINDOWS) {
    return Promise.resolve({ error: '時間窗數量不合理' });
  }
  const key = segmentKey(videoId);
  if (!inFlight.has(key)) {
    inFlight.set(key, judgeSegments(key, windows).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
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
    segments: () => segments(message.videoId, message.windows),
    segmentsReady: () => segmentsReady(message.videoId),
    getAdMode: () => getAdMode(sender),
    adWall: () => blockAdSite(sender),
    getAdSite: async () => ({ site: (await readAdSites())[message.origin] || null }),
    setAdSite: () => (sender.url?.startsWith(chrome.runtime.getURL('src/popup/'))
      ? setAdSite(message.origin, message.on, message.tabId)
      : Promise.resolve({ error: '不允許的來源' })),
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

// 廣播排隊執行：快速切換開關時，較早的一次不能比較晚的一次後送到分頁。
let settingsChain = Promise.resolve();

async function broadcastSettings() {
  await clearError();
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({ url: ['https://www.facebook.com/*', 'https://www.youtube.com/*'] });
  for (const tab of tabs) {
    chrome.tabs.sendMessage(tab.id, { type: 'settings', settings }).catch(() => {});
  }
  await pushAdMode();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.settings || changes.apiKey)) return;
  settingsChain = settingsChain.then(broadcastSettings).catch((e) => console.error('settings', e));
});
