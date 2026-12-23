(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FBAD = Object.assign(root.FBAD || {}, api);
})(globalThis, function () {
  const WINDOW_SECONDS = 30;
  const OVERLAP_SECONDS = 5;
  const HINTS = [
    '贊助', '赞助', '業配', '业配', '優惠碼', '优惠码', '折扣碼', '折扣码', '專屬優惠', '資訊欄', '說明欄',
    'sponsor', 'promo code', 'discount code', 'coupon', 'use code', 'link in the description', 'affiliate',
    'partnering', 'brought to you by',
  ];
  // 說明欄常放「商業合作請洽」，這類詞只看轉錄稿。
  const TRANSCRIPT_HINTS = ['合作'];

  /** YouTube 的 json3 字幕 → [{ start, end, text }]（秒）。 */
  function parseCues(json) {
    return ((json && json.events) || []).flatMap((e) => {
      const text = (e.segs || []).map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
      if (!text) return [];
      const start = (e.tStartMs || 0) / 1000;
      return [{ start, end: start + (e.dDurationMs || 0) / 1000, text }];
    });
  }

  function chunkTranscript(cues) {
    const windows = [];
    if (!cues.length) return windows;
    const last = Math.max(...cues.map((c) => c.end));
    for (let from = 0; from < last; from += WINDOW_SECONDS - OVERLAP_SECONDS) {
      const to = from + WINDOW_SECONDS;
      const inside = cues.filter((c) => c.start >= from && c.start < to);
      if (inside.length) {
        windows.push({ start: from, end: Math.min(to, last), text: inside.map((c) => c.text).join(' ') });
      }
      if (to >= last) break;
    }
    return windows;
  }

  /** 沒有任何業配字樣的影片不送 LLM，節省額度。 */
  function hasSponsorHint(text, description) {
    const haystack = `${text || ''}\n${description || ''}`.toLowerCase();
    return HINTS.some((hint) => haystack.includes(hint))
      || TRANSCRIPT_HINTS.some((hint) => String(text || '').includes(hint));
  }

  /** 業配窗和相鄰的非業配窗重疊的部分裁掉，避免跳過正片。沒有結果的鄰窗不當依據。 */
  function mergeSegments(windows, probabilities, threshold) {
    const isSponsor = (i) => probabilities[i]?.sponsor >= threshold;
    const isContent = (i) => Boolean(windows[i] && probabilities[i]) && !isSponsor(i);
    const segments = [];
    windows.forEach((w, i) => {
      if (!isSponsor(i)) return;
      const start = isContent(i - 1) ? Math.max(w.start, windows[i - 1].end) : w.start;
      const end = isContent(i + 1) ? Math.min(w.end, windows[i + 1].start) : w.end;
      const previous = segments[segments.length - 1];
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else segments.push({ start, end });
    });
    return segments;
  }

  return { parseCues, chunkTranscript, hasSponsorHint, mergeSegments };
});
