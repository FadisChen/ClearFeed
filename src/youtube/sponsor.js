// 口播業配段落：取得字幕 → 預先過濾 → 交給 background 判斷 → 在進度條標記或跳過。
(() => {
  const F = globalThis.FBAD;
  const POLL_MS = 1000;
  const MAX_EMPTY_POLLS = 8;
  const TOAST_MS = 6000;

  let settings = null;
  let video = null; // { id, windows, probabilities, segments, skipped }
  let run = 0;
  const captionUrls = new Map();
  const replies = new Map();
  let nextId = 0;

  const mode = () => (settings ? F.youtubeSponsorMode(settings) : 'off');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const currentVideoId = () => (location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null);
  const playerVideo = () => document.querySelector('#movie_player video');

  function captionUrl(value) {
    try {
      const url = new URL(value);
      const valid = url.origin === location.origin && url.pathname === '/api/timedtext' && url.searchParams.has('pot');
      return valid ? url : null;
    } catch {
      return null;
    }
  }

  // 播放器自己發出的字幕請求。要持續記錄：YouTube 會清掉 performance 的紀錄。
  new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      const url = name.includes('/api/timedtext') && captionUrl(name);
      if (url) captionUrls.set(url.searchParams.get('v'), url.href);
    }
  }).observe({ type: 'resource', buffered: true });

  // --- 與 captions.main.js 溝通 ---
  function askPage(type, videoId) {
    const id = ++nextId;
    return new Promise((resolve) => {
      replies.set(id, resolve);
      setTimeout(() => { if (replies.delete(id)) resolve({}); }, 8000);
      postMessage({ fbad: type, id, videoId }, location.origin);
    });
  }

  addEventListener('message', (event) => {
    if (event.source !== window || event.data?.fbad !== 'reply') return;
    replies.get(event.data.id)?.(event.data.result || {});
    replies.delete(event.data.id);
  });

  /** 等播放器換到這部影片且廣告結束。沒有字幕軌回傳 null。 */
  async function waitForInfo(videoId, token) {
    for (let empty = 0; empty < MAX_EMPTY_POLLS && token === run;) {
      const info = await askPage('info');
      if (info.videoId === videoId && !info.ad && info.track) return info;
      if (!info.ad) empty += 1;
      await sleep(POLL_MS);
    }
    return null;
  }

  async function fetchCues(videoId) {
    let value = captionUrls.get(videoId);
    for (let attempt = 0; !value && attempt < 2; attempt++) {
      value = (await askPage('load', videoId)).url || captionUrls.get(videoId);
      if (!value) await sleep(POLL_MS * 2);
    }
    const url = value && captionUrl(value);
    if (!url) return [];
    url.searchParams.set('fmt', 'json3');
    url.searchParams.delete('tlang');
    const response = await fetch(url);
    return response.ok ? F.parseCues(await response.json()) : [];
  }

  async function analyze(videoId, token) {
    // 沒有金鑰、已暫停或額度用完時不讀字幕，不打擾播放器。
    const status = await chrome.runtime.sendMessage({ type: 'segmentsReady', videoId });
    if (!status?.ready || token !== run) return;
    const info = await waitForInfo(videoId, token);
    if (!info || token !== run) return;
    const cues = await fetchCues(videoId);
    if (token !== run) return;
    const windows = F.chunkTranscript(cues);
    if (!F.hasSponsorHint(cues.map((c) => c.text).join(' '), info.description)) return;
    const response = await chrome.runtime.sendMessage({
      type: 'segments', videoId, windows: windows.map(({ text }) => ({ text })),
    });
    if (token !== run || !response?.probabilities) return;
    video.windows = windows;
    video.duration = info.duration;
    video.probabilities = response.probabilities;
    render();
  }

  function start() {
    const id = mode() === 'off' ? null : currentVideoId();
    if (video && video.id === id && video.probabilities) return render();
    if (video && video.id === id && video.busy) return;
    run += 1;
    clear();
    video = id && { id, skipped: [], segments: [], busy: true };
    if (!video) return;
    const current = video;
    analyze(id, run)
      .catch((e) => console.warn('FBAD sponsor', e.message))
      .finally(() => { current.busy = false; });
  }

  // --- 呈現 ---
  function clear() {
    for (const node of document.querySelectorAll('.fbad-yt-marks, .fbad-yt-toast')) node.remove();
  }

  function render() {
    if (mode() === 'off' || !video?.probabilities) return;
    video.segments = F.mergeSegments(video.windows, video.probabilities, settings.categories.sponsored.threshold);
    document.querySelector('.fbad-yt-marks')?.remove();
    drawMarks();
  }

  /** 播放器可能重畫進度條，所以播放中每次都確認標記還在。 */
  function drawMarks() {
    const bar = document.querySelector('#movie_player .ytp-progress-bar');
    // 用影片資訊的長度：廣告播放中 <video> 的長度是廣告的。
    const { duration } = video;
    if (!bar || !duration || !video.segments.length || bar.querySelector('.fbad-yt-marks')) return;
    const marks = document.createElement('div');
    marks.className = 'fbad-yt-marks';
    for (const { start: from, end } of video.segments) {
      const mark = document.createElement('div');
      mark.className = 'fbad-yt-mark';
      mark.style.left = `${(from / duration) * 100}%`;
      mark.style.width = `${((Math.min(end, duration) - from) / duration) * 100}%`;
      marks.append(mark);
    }
    bar.append(marks);
  }

  function showToast(media, from) {
    document.querySelector('.fbad-yt-toast')?.remove();
    const toast = document.createElement('button');
    toast.type = 'button';
    toast.className = 'fbad-yt-toast';
    toast.textContent = '已跳過業配・復原';
    toast.onclick = (event) => {
      event.stopPropagation();
      media.currentTime = from;
      toast.remove();
    };
    document.getElementById('movie_player').append(toast);
    setTimeout(() => toast.remove(), TOAST_MS);
  }

  function onTimeUpdate(event) {
    const media = event.target;
    if (mode() === 'off' || !video?.segments.length || media !== playerVideo()) return;
    if (document.getElementById('movie_player').classList.contains('ad-showing')) return;
    if (video.id !== currentVideoId()) return;
    drawMarks();
    if (mode() !== 'skip') return;
    const time = media.currentTime;
    const segment = video.segments.find((s) => time >= s.start && time < s.end - 0.5);
    // 每段只跳一次：使用者復原或往回拖就代表想看。記時間而不是索引，改門檻後段落會重算。
    if (!segment || video.skipped.some((s) => segment.start < s.end && segment.end > s.start)) return;
    video.skipped.push(segment);
    const from = time;
    media.currentTime = segment.end;
    showToast(media, from);
  }

  function apply(next) {
    settings = next;
    start();
  }

  document.addEventListener('timeupdate', onTimeUpdate, true);
  document.addEventListener('yt-navigate-start', clear);
  document.addEventListener('yt-navigate-finish', start);
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'settings') apply(message.settings);
  });
  chrome.runtime.sendMessage({ type: 'getSettings' })
    .then((response) => { if (response && !response.error) apply(response); })
    .catch(() => {});
})();
