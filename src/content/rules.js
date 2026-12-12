(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FBAD = Object.assign(root.FBAD || {}, api);
})(globalThis, function () {
  const SPONSORED = ['贊助', '赞助', 'Sponsored'];
  const FOLLOW_BUTTONS = ['追蹤', '加入', '关注', 'Follow', 'Join'];
  const SUGGESTED_LINES = ['為你推薦', '建議貼文', '建議的貼文', '推薦貼文', '为你推荐', 'Suggested for you', 'Suggested post'];
  const CTA = ['瞭解詳情', '了解详情', '立即購', '立即購買', '來去逛逛', '立即下載', '立即註冊', '註冊', '安裝應用程式', '傳送訊息', '立即預訂', 'Learn More', 'Shop Now', 'Sign Up', 'Download', 'Install Now', 'Book Now', 'Send Message'];
  const MAX_DEPTH = 50;

  /** 去掉 FB 用來干擾比對的零寬字元。 */
  const normalize = (s) =>
    String(s || '').replace(/[\u00AD\u034F\u200B-\u200F\u2060\uFEFF]/g, '').trim();

  /** FB 用多層 <svg><use href="#id"> 藏標籤文字；沿參照鏈找到第一段文字。 */
  function resolveLabel(node, getById) {
    let el = node;
    const seen = new Set();
    for (let i = 0; i <= MAX_DEPTH && el; i++) {
      const isUse = String(el.tagName).toLowerCase() === 'use';
      if (!isUse) {
        const text = normalize(el.textContent);
        if (text) return text;
      }
      const use = isUse ? el : el.querySelector('use');
      if (!use) return '';
      const href = use.getAttribute('xlink:href') || use.getAttribute('href') || '';
      if (!href.startsWith('#') || seen.has(href)) return '';
      seen.add(href);
      el = getById(href.slice(1));
    }
    return '';
  }

  const isSponsoredLabel = (s) => SPONSORED.includes(normalize(s));
  const has = (list, values) => (values || []).some((v) => list.includes(normalize(v)));

  /** 回傳第一個命中且啟用的類別，否則 null。 */
  function classifyLocal(signals, categories) {
    const matches = {
      sponsored: () => has(SPONSORED, signals.labels),
      reels: () => Boolean(signals.hasReelLink || signals.hasReelHeading),
      suggested: () => has(FOLLOW_BUTTONS, signals.headerButtons) || has(SUGGESTED_LINES, signals.headerLines),
    };
    return Object.keys(matches).find((c) => categories[c].enabled && matches[c]()) || null;
  }

  const isSuspicious = (signals) =>
    (signals.domains || []).length > 0 || has(CTA, signals.labels) || has(CTA, signals.actionTexts);

  /** FNV-1a，只用來當快取 key。 */
  function hashText(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  return { normalize, resolveLabel, isSponsoredLabel, classifyLocal, isSuspicious, hashText };
});
