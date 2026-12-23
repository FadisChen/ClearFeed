const F = globalThis.FBAD;
const $ = (id) => document.getElementById(id);

/** 總開關、今日統計與最近錯誤，不論在哪個頁面都顯示。 */
async function showStatus() {
  const { settings, stats, lastError } = await chrome.storage.local.get(['settings', 'stats', 'lastError']);
  const status = F.describeStatus(stats, lastError);
  $('enabled').checked = F.mergeSettings(settings).enabled;
  $('stats').textContent = `今日：${status.stats}`;
  $('lastError').hidden = !status.error;
  $('lastError').textContent = status.error;
}

async function saveEnabled() {
  const enabled = $('enabled').checked;
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...F.mergeSettings(settings), enabled } });
}

async function init() {
  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('enabled').addEventListener('change', saveEnabled);
  chrome.storage.onChanged.addListener(showStatus);
  showStatus();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const origin = F.siteOrigin(tab?.url);
  if (!origin) {
    $('site').textContent = '這個頁面';
    $('note').textContent = '通用隱藏廣告只用於 https 網站；Facebook 與 YouTube 由專用功能處理。';
    return;
  }

  $('site').textContent = new URL(origin).hostname;
  $('row').hidden = false;
  const permission = { origins: [`${origin}/*`] };
  const [{ site }, granted] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'getAdSite', origin }),
    chrome.permissions.contains(permission),
  ]);

  const show = (on, blocked) => {
    $('toggle').checked = on;
    $('retry').hidden = !(on && blocked);
    $('note').textContent = on && blocked
      ? '偵測到這個網站的擋廣告提示，已暫停隱藏。重新整理頁面即可正常瀏覽。'
      : '只用 CSS 隱藏常見廣告版位，不攔截網路請求。';
  };
  show(Boolean(site) && granted, site?.blocked);

  const save = (on) => chrome.runtime.sendMessage({ type: 'setAdSite', origin, on, tabId: tab.id });
  $('toggle').addEventListener('change', async () => {
    const on = $('toggle').checked;
    // permissions.request 必須直接在點擊事件裡呼叫；授權視窗可能關掉 popup，
    // 所以同時先把意圖交給 background，授權成立時由它完成註冊。
    const request = on ? chrome.permissions.request(permission) : null;
    const saved = save(on);
    const ok = request ? await request : true;
    await saved;
    if (!ok) await save(false);
    show(on && ok, false);
  });
  $('retry').addEventListener('click', async () => {
    await save(true);
    show(true, false);
  });
}

init();
