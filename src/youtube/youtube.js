(() => {
  const F = globalThis.FBAD;

  // 實際的隱藏交給 CSS；這裡只把設定反映到 <html> 上。
  function apply(settings) {
    const { yt, shorts, shelves } = F.youtubeFlags(settings);
    const root = document.documentElement;
    const set = (name, value) => {
      if (value) root.setAttribute(name, value);
      else root.removeAttribute(name);
    };
    set('data-fbad-yt', yt);
    set('data-fbad-yt-shorts', shorts ? 'hide' : '');
    set('data-fbad-yt-shelves', shelves ? 'hide' : '');
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'settings') apply(message.settings);
  });
  chrome.runtime.sendMessage({ type: 'getSettings' })
    .then((settings) => { if (settings && !settings.error) apply(settings); })
    .catch(() => {});
})();
