(() => {
  const F = globalThis.FBAD;

  // 實際的隱藏交給 CSS；這裡只把設定反映到 <html> 上。
  function apply(settings) {
    const mode = F.youtubeMode(settings);
    if (mode) document.documentElement.setAttribute('data-fbad-yt', mode);
    else document.documentElement.removeAttribute('data-fbad-yt');
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'settings') apply(message.settings);
  });
  chrome.runtime.sendMessage({ type: 'getSettings' })
    .then((settings) => { if (settings && !settings.error) apply(settings); })
    .catch(() => {});
})();
