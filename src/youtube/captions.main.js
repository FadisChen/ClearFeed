// 跑在頁面環境（world: "MAIN"），只有這裡碰得到播放器 API。
// 只回傳影片資訊與字幕網址，抓取與判斷都在 content script。
(() => {
  const PREFERENCE_KEYS = ['yt-player-caption-persistence', 'yt-player-caption-sticky-language'];
  const TIMEOUT_MS = 3000;

  const player = () => document.getElementById('movie_player');
  const ccOn = () => document.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') === 'true';

  function info() {
    const response = player()?.getPlayerResponse?.();
    const list = response?.captions?.playerCaptionsTracklistRenderer;
    const tracks = list?.captionTracks || [];
    const audio = list?.audioTracks?.[list.defaultAudioTrackIndex || 0];
    const track = tracks[audio?.defaultCaptionTrackIndex ?? audio?.captionTrackIndices?.[0] ?? 0];
    return {
      videoId: response?.videoDetails?.videoId || null,
      ad: Boolean(player()?.classList.contains('ad-showing')),
      description: (response?.videoDetails?.shortDescription || '').slice(0, 3000),
      duration: Number(response?.videoDetails?.lengthSeconds) || 0,
      track: track ? { languageCode: track.languageCode, kind: track.kind } : null,
    };
  }

  /** 讓播放器載入一次字幕，取得帶 token 的網址，然後還原使用者的字幕偏好。 */
  async function load(videoId) {
    const p = player();
    const { track, videoId: current } = info();
    // 字幕開著時播放器自己會抓；這時 unloadModule 會把使用者的字幕關掉。
    if (!track || current !== videoId || ccOn()) return { url: null };

    const saved = PREFERENCE_KEYS.map((key) => localStorage.getItem(key));
    let url = null;
    const observer = new PerformanceObserver((list) => {
      for (const { name } of list.getEntries()) {
        if (name.includes('/api/timedtext') && name.includes('pot=') && name.includes(`v=${videoId}`)) url = name;
      }
    });
    observer.observe({ type: 'resource' });
    try {
      p.loadModule('captions');
      p.setOption('captions', 'track', track);
      for (const start = Date.now(); !url && Date.now() - start < TIMEOUT_MS;) {
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      observer.disconnect();
      p.unloadModule('captions');
      PREFERENCE_KEYS.forEach((key, i) => {
        if (saved[i] === null) localStorage.removeItem(key);
        else localStorage.setItem(key, saved[i]);
      });
    }
    return { url };
  }

  addEventListener('message', async (event) => {
    const { fbad, id, videoId } = event.data || {};
    if (event.source !== window || (fbad !== 'info' && fbad !== 'load')) return;
    let result = {};
    try {
      result = fbad === 'info' ? info() : await load(videoId);
    } catch (e) {
      console.warn('FBAD captions', e.message);
    }
    postMessage({ fbad: 'reply', id, result }, location.origin);
  });
})();
