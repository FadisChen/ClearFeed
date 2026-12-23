// 通用隱藏廣告的網站清單。由 sw.js 以 importScripts 載入。
// storage.local.adSites = { [origin]: { blocked?: true } }；有權限且在清單裡才註冊 content script。
const AD_FILES = { js: ['src/shared/settings.js', 'src/generic/site.js', 'src/generic/ads.js'], css: ['src/generic/ads.css'] };
const scriptId = (origin) => `ads:${origin}`;
const pendingTabs = new Map();
let adChain = Promise.resolve();

const readAdSites = async () => (await chrome.storage.local.get('adSites')).adSites || {};

/** 清單的讀寫與註冊排隊執行，避免互相覆蓋。 */
function queueAds(task) {
  adChain = adChain.then(task).catch((e) => console.error('ads', e));
  return adChain;
}

async function reconcile() {
  const sites = await readAdSites();
  const registered = (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id).filter((id) => id.startsWith('ads:'));
  const wanted = [];
  for (const origin of Object.keys(sites)) {
    if (await chrome.permissions.contains({ origins: [`${origin}/*`] })) wanted.push(origin);
  }
  const stale = registered.filter((id) => !wanted.some((origin) => scriptId(origin) === id));
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  for (const origin of wanted) {
    // 一個網站失敗（例如分頁已關閉）不能擋住其他網站。
    try {
      await enableSite(origin, registered.includes(scriptId(origin)));
    } catch (e) {
      console.warn('ads', origin, e.message);
    }
  }
}

async function enableSite(origin, registered) {
  if (!registered) {
    await chrome.scripting.registerContentScripts([{
      id: scriptId(origin), matches: [`${origin}/*`], runAt: 'document_start', persistAcrossSessions: true, ...AD_FILES,
    }]);
  }
  // 剛啟用的分頁直接注入，不必重新整理。
  const tabId = pendingTabs.get(origin);
  if (tabId === undefined) return;
  pendingTabs.delete(origin);
  await chrome.scripting.insertCSS({ target: { tabId }, files: AD_FILES.css });
  await chrome.scripting.executeScript({ target: { tabId }, files: AD_FILES.js });
  await sendAdMode(tabId, origin);
}

async function modeFor(origin) {
  const site = (await readAdSites())[origin];
  return site && !site.blocked ? F.adMode(await getSettings()) : '';
}

async function sendAdMode(tabId, origin) {
  chrome.tabs.sendMessage(tabId, { type: 'adMode', mode: await modeFor(origin) }).catch(() => {});
}

async function pushAdMode(only) {
  for (const origin of only ? [only] : Object.keys(await readAdSites())) {
    for (const tab of await chrome.tabs.query({ url: `${origin}/*` })) await sendAdMode(tab.id, origin);
  }
}

const getAdMode = async (sender) => ({ mode: await modeFor(F.siteOrigin(sender.url)) });

async function setAdSite(origin, on, tabId) {
  if (F.siteOrigin(origin) !== origin) return { error: '不支援的網站' };
  await queueAds(async () => {
    const sites = await readAdSites();
    if (on) {
      sites[origin] = {};
      pendingTabs.set(origin, tabId);
    } else {
      delete sites[origin];
    }
    await chrome.storage.local.set({ adSites: sites });
    await reconcile();
    await pushAdMode(origin);
    // 停用時把權限一併收回。
    if (!on) await chrome.permissions.remove({ origins: [`${origin}/*`] });
  });
  return {};
}

async function blockAdSite(sender) {
  const origin = F.siteOrigin(sender.url);
  await queueAds(async () => {
    const sites = await readAdSites();
    if (!sites[origin]) return;
    sites[origin] = { blocked: true };
    await chrome.storage.local.set({ adSites: sites });
  });
  return {};
}

chrome.permissions.onAdded.addListener(() => queueAds(reconcile));
chrome.permissions.onRemoved.addListener(() => queueAds(reconcile));
chrome.runtime.onInstalled.addListener(() => queueAds(reconcile));
