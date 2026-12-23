(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FBAD = Object.assign(root.FBAD || {}, api);
})(globalThis, function () {
  const CATEGORIES = ['sponsored', 'suggested', 'reels'];
  const CATEGORY_LABELS = { sponsored: '贊助', suggested: '推薦', reels: 'Reels' };
  const ACTIONS = ['collapse', 'remove', 'mark'];
  const SCOPES = ['suspicious', 'all'];
  const SPONSOR_MODES = ['off', 'mark', 'skip'];

  const DEFAULTS = {
    enabled: true,
    categories: {
      sponsored: { enabled: true, threshold: 0.8 },
      suggested: { enabled: true, threshold: 0.8 },
      reels: { enabled: true, threshold: 0.8 },
    },
    action: 'collapse',
    localRules: true,
    llm: true,
    llmScope: 'suspicious',
    instructions: '',
    interests: '',
    dislikes: '',
    descriptions: {
      normal: '朋友、家人、社團成員或已追蹤專頁的一般分享',
      sponsored: '付費廣告、業配或以銷售、導購、招生、下載為目的的推銷內容',
      suggested: '平台推薦的、使用者沒有追蹤的內容農場或吸引點擊的貼文',
      reels: '短影片或 Reels 內容',
    },
    dailyLimit: 8000,
    debug: false,
    youtube: true,
    youtubeShorts: false,
    youtubeShelves: false,
    youtubeSponsor: 'mark',
  };

  const clamp = (n, min, max, fallback) =>
    Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
  const str = (v, fallback) => (typeof v === 'string' ? v : fallback);

  function mergeSettings(stored) {
    const s = stored || {};
    const categories = {};
    for (const c of CATEGORIES) {
      const d = DEFAULTS.categories[c];
      const v = (s.categories && s.categories[c]) || {};
      categories[c] = {
        enabled: bool(v.enabled, d.enabled),
        threshold: clamp(v.threshold, 0.5, 0.99, d.threshold),
      };
    }
    const descriptions = {};
    for (const [k, d] of Object.entries(DEFAULTS.descriptions)) {
      descriptions[k] = str(s.descriptions && s.descriptions[k], d) || d;
    }
    return {
      enabled: bool(s.enabled, DEFAULTS.enabled),
      categories,
      action: ACTIONS.includes(s.action) ? s.action : DEFAULTS.action,
      localRules: bool(s.localRules, DEFAULTS.localRules),
      llm: bool(s.llm, DEFAULTS.llm),
      llmScope: SCOPES.includes(s.llmScope) ? s.llmScope : DEFAULTS.llmScope,
      instructions: str(s.instructions, DEFAULTS.instructions),
      interests: str(s.interests, DEFAULTS.interests),
      dislikes: str(s.dislikes, DEFAULTS.dislikes),
      descriptions,
      dailyLimit: Math.floor(clamp(s.dailyLimit, 0, 1000000, DEFAULTS.dailyLimit)),
      debug: bool(s.debug, DEFAULTS.debug),
      youtube: bool(s.youtube, DEFAULTS.youtube),
      youtubeShorts: bool(s.youtubeShorts, DEFAULTS.youtubeShorts),
      youtubeShelves: bool(s.youtubeShelves, DEFAULTS.youtubeShelves),
      youtubeSponsor: SPONSOR_MODES.includes(s.youtubeSponsor) ? s.youtubeSponsor : DEFAULTS.youtubeSponsor,
    };
  }

  const enabledCategories = (settings) => CATEGORIES.filter((c) => settings.categories[c].enabled);

  /** 影響 LLM 回答的設定；改了就要重新判斷。 */
  const llmSignature = (settings) =>
    JSON.stringify([
    enabledCategories(settings), settings.instructions, settings.descriptions, settings.interests, settings.dislikes,
  ]);

  /**
   * YouTube 各項隱藏開關。贊助卡片在格狀版面裡，摺疊列會留下怪異空格，所以摺疊視同移除；
   * Shorts 與推薦區塊是版面偏好，不受處置方式影響。
   */
  const youtubeFlags = (settings) => ({
    yt: settings.enabled && settings.youtube ? (settings.action === 'mark' ? 'mark' : 'remove') : '',
    shorts: settings.enabled && settings.youtubeShorts,
    shelves: settings.enabled && settings.youtubeShelves,
  });

  /** 通用隱藏廣告的處置；和 YouTube 一樣，摺疊視同移除。 */
  const adMode = (settings) => (settings.enabled ? (settings.action === 'mark' ? 'mark' : 'hide') : '');

  /** 現在能不能送資料給 LLM。 */
  const llmActive = (settings) => settings.enabled && settings.llm;

  /** 口播業配要靠 LLM，所以 LLM 關閉時也停用。 */
  const youtubeSponsorMode = (settings) => (llmActive(settings) ? settings.youtubeSponsor : 'off');

  /** Gemini 的每日額度在太平洋時間午夜重置。 */
  const pacificDay = (date = new Date()) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(date);

  /** 設定頁與 popup 共用的今日統計與最近錯誤文字；沒有錯誤時 error 是空字串。 */
  function describeStatus(stats, lastError) {
    const s = stats && stats.day === pacificDay() ? stats : { hidden: 0, requests: 0, tokens: 0 };
    return {
      stats: `隱藏 ${s.hidden} 則・API 呼叫 ${s.requests} 次・token ${s.tokens}`,
      error: lastError
        ? `最近的錯誤（${new Date(lastError.at).toLocaleTimeString()}）：${lastError.status || ''} ${lastError.message}`
          + (lastError.blocking ? '（已暫停呼叫，修改設定或金鑰後恢復）' : '')
        : '',
    };
  }

  return {
    CATEGORIES, CATEGORY_LABELS, DEFAULTS,
    mergeSettings, enabledCategories, llmSignature, llmActive, pacificDay, youtubeFlags, youtubeSponsorMode, adMode, describeStatus,
  };
});
