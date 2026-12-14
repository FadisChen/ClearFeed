// 通用隱藏廣告：只把狀態寫到 <html>，實際隱藏交給 ads.css；另外盯著擋廣告提示。
(() => {
  // 啟用網站時可能對同一頁注入第二次。
  if (globalThis.FBAD_ADS) return;
  globalThis.FBAD_ADS = true;

  const { looksLikeAdWall } = globalThis.FBAD;
  let mode = '';
  let timer = null;

  function apply(next) {
    mode = next;
    if (mode) document.documentElement.setAttribute('data-fbad-ads', mode);
    else document.documentElement.removeAttribute('data-fbad-ads');
    scheduleCheck();
  }

  const locked = () => [document.documentElement, document.body]
    .some((node) => node && /hidden|clip/.test(getComputedStyle(node).overflowY));

  function coversViewport(node) {
    const style = getComputedStyle(node);
    if (style.position !== 'fixed' || style.visibility === 'hidden' || style.display === 'none') return false;
    const rect = node.getBoundingClientRect();
    return rect.width >= innerWidth * 0.8 && rect.height >= innerHeight * 0.8;
  }

  /** 全螢幕固定遮罩＋頁面鎖捲動＋提到擋廣告，三者同時成立才算。提示本身不隱藏。 */
  function findAdWall() {
    if (!document.body || !locked()) return false;
    const covers = [...document.querySelectorAll('body > *, body > * > *')].filter(coversViewport);
    if (!covers.length) return false;
    // 提示文字可能在遮罩裡，也可能在旁邊的對話框。
    const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')];
    return [...covers, ...dialogs].some((node) => looksLikeAdWall(node.innerText));
  }

  function check() {
    timer = null;
    if (!mode || !findAdWall()) return;
    apply('');
    chrome.runtime.sendMessage({ type: 'adWall' }).catch(() => {});
  }

  function scheduleCheck() {
    if (mode) timer ??= setTimeout(check, 500);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'adMode') apply(message.mode);
  });
  new MutationObserver(scheduleCheck).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'],
  });
  chrome.runtime.sendMessage({ type: 'getAdMode' })
    .then((response) => { if (response && !response.error) apply(response.mode); })
    .catch(() => {});
})();
