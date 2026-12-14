(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FBAD = Object.assign(root.FBAD || {}, api);
})(globalThis, function () {
  const OWN_SITES = /(^|\.)(facebook|youtube)\.com$/;
  const AD_WALL = /ad.?block|廣告(攔截|阻擋|封鎖|過濾)|(擋|阻擋|封鎖)廣告|(disable|turn off|pause).{0,30}\bads?\b|allow ads|whitelist/i;

  /** 可以啟用通用隱藏的網站回傳 origin，否則 null。 */
  function siteOrigin(url) {
    try {
      const { protocol, hostname, origin } = new URL(url);
      return protocol === 'https:' && !OWN_SITES.test(hostname) ? origin : null;
    } catch {
      return null;
    }
  }

  /** 遮住整頁的東西是不是在要求使用者關掉擋廣告。 */
  const looksLikeAdWall = (text) => AD_WALL.test(String(text || ''));

  return { siteOrigin, looksLikeAdWall };
});
