(() => {
  const F = globalThis.FBAD;
  const UNIT = '[aria-posinset]';
  const MARGIN = 1500;
  const MAX_SCANS = 5;
  const RETRY_MS = 60000;
  const MAX_RETRIES = 3;

  let settings = null;
  let scanTimer = null;
  // 影響 LLM 的設定每改一次就加一，用來丟掉改之前送出的請求回應。
  let generation = 0;
  const states = new WeakMap();
  const revealed = new Set();

  const all = (node, selector) => [...node.querySelectorAll(selector)];
  const texts = (nodes) => nodes.map((n) => F.normalize(n.textContent)).filter((t) => t && t.length <= 30);
  const roleText = (unit, role) =>
    unit.querySelector(`[data-ad-rendering-role="${role}"]`)?.innerText || '';
  /** 單元的內容，不含我們自己插入的列。 */
  const ownContent = (unit) => [...unit.children].filter((c) => !/\bfbad-/.test(c.className));
  const byId = (id) => document.getElementById(id);

  function send(message) {
    // 擴充功能重新載入後，舊的 content script 會失去連線。
    if (!chrome.runtime?.id) return Promise.resolve(null);
    return chrome.runtime.sendMessage(message).catch(() => null);
  }

  // --- 抽取 ---
  function identity(unit) {
    const part = (role) => unit.querySelector(`[data-ad-rendering-role="${role}"]`)?.textContent || '';
    // 只取開頭：按「查看更多」後內文變長，身分不能跟著變。
    const id = `${part('profile_name')}|${part('story_message').slice(0, 40)}`;
    if (id !== '|') return F.hashText(id);
    const rest = ownContent(unit).map((c) => c.textContent).join('');
    return rest.length > 20 ? F.hashText(rest.slice(0, 300)) : null;
  }

  function externalDomains(unit) {
    const hosts = all(unit, 'a[href^="https://l.facebook.com/l.php"]').map((a) => {
      try {
        return new URL(new URL(a.href).searchParams.get('u')).hostname;
      } catch {
        return '';
      }
    });
    return [...new Set(hosts.filter(Boolean))];
  }

  function extractSignals(unit) {
    const visible = ownContent(unit).map((c) => c.innerText || '').join('\n');
    const useLabels = all(unit, 'svg use').map((u) => F.resolveLabel(u, byId)).filter((t) => t && t.length <= 30);
    const linkLabels = texts(all(unit, 'a[role="link"]')).filter(F.isSponsoredLabel);
    // 只看最上層的標頭，分享貼文內層的「追蹤」不算。
    const header = unit.querySelector('[data-ad-rendering-role="profile_name"]') || unit.querySelector('h2, h3, h4');
    const headerButtons = header ? texts(all(header.closest('h2, h3, h4') || header, '[role="button"]')) : [];
    return {
      labels: [...new Set([...useLabels, ...linkLabels])],
      headerButtons,
      headerLines: visible.split('\n').map(F.normalize).filter(Boolean).slice(0, 8),
      actionTexts: texts(all(unit, 'a[role="link"], [role="button"]')),
      hasReelLink: Boolean(unit.querySelector('a[href*="/reel/"]')),
      hasReelHeading: texts(all(unit, 'h2, h3, h4')).some((t) => /^Reels/.test(t)),
      domains: externalDomains(unit),
      author: F.normalize(roleText(unit, 'profile_name')).slice(0, 80),
      text: (roleText(unit, 'story_message') || visible).slice(0, 600),
    };
  }

  // --- 判定 ---
  const localCategory = (signals) =>
    (settings.localRules ? F.classifyLocal(signals, settings.categories) : null);
  /** 推薦貼文要依興趣交給 LLM 決定，本地命中還不算定案。 */
  const wantsInterest = (signals) => F.isInterestPost(localCategory(signals), settings);
  const isFinal = (signals) => Boolean(localCategory(signals)) && !wantsInterest(signals);

  function verdictOf(st) {
    const noText = !st.signals.text.trim();
    return F.judge(localCategory(st.signals), { probabilities: st.probabilities, error: st.error, noText }, settings);
  }

  async function askLlm(unit, st) {
    if (!settings.enabled || !settings.llm || !F.enabledCategories(settings).length) return;
    if (isFinal(st.signals)) return;
    // 追蹤按鈕可能晚出現：問題種類變了就重問。
    const kind = wantsInterest(st.signals) ? 'recommended' : 'normal';
    // 暫時性錯誤過一陣子再問。
    const retry = Boolean(st.retryAt) && Date.now() >= st.retryAt;
    if (st.requested === kind && !retry) return;
    if (kind === 'normal' && settings.llmScope === 'suspicious' && !F.isSuspicious(st.signals)) return;
    const { text, author, domains } = st.signals;
    if (!text.trim()) return;

    st.requested = kind;
    st.retryAt = null;
    st.probabilities = null;
    st.error = null;
    render(unit, st);
    const asked = generation;
    const response = await send({ type: 'classify', post: { key: st.id, text, author, domains, kind } });
    if (asked !== generation || states.get(unit) !== st || st.requested !== kind) return;
    // 背景的設定已經和送出時不同。分頁可能漏收廣播，主動拿一次最新設定，避免一直重問。
    if (response?.stale) {
      st.requested = false;
      const fresh = await send({ type: 'getSettings' });
      if (fresh && !fresh.error) applySettings(fresh);
      return;
    }
    st.probabilities = response?.probabilities || null;
    st.error = response?.error || (response ? null : '無法連線背景程式');
    if (response?.transient && (st.retries || 0) < MAX_RETRIES) {
      st.retries = (st.retries || 0) + 1;
      st.retryAt = Date.now() + RETRY_MS;
    }
    render(unit, st);
  }

  // --- 處置 ---
  function setChild(unit, className, text) {
    let node = unit.querySelector(`:scope > .${className}`);
    if (!text) return node?.remove();
    if (!node) {
      node = document.createElement('div');
      node.className = className;
      unit.prepend(node);
    }
    if (node.dataset.text !== text) {
      node.dataset.text = text;
      node.textContent = text;
    }
    return node;
  }

  function setMode(unit, mode) {
    if (!mode) unit.removeAttribute('data-fbad');
    else if (unit.getAttribute('data-fbad') !== mode) unit.setAttribute('data-fbad', mode);
  }

  const percent = (p) => `${Math.round(p * 100)}%`;

  function debugText(st, verdict) {
    if (verdict?.source === '本地' && !st.error) return `本地：${F.CATEGORY_LABELS[verdict.category]}`;
    if (st.probabilities) {
      const name = (k) => F.CATEGORY_LABELS[k] || (k === 'relevant' ? '相關' : '一般');
      return `LLM：${Object.entries(st.probabilities).map(([k, p]) => `${name(k)} ${percent(p)}`).join('・')}`;
    }
    if (st.error) return `LLM 錯誤：${st.error}`;
    return st.requested ? 'LLM 判斷中' : '未命中本地規則，未送 LLM';
  }

  /** 可重複呼叫：FB 重畫貼文時會把我們的節點洗掉，需要補回去。 */
  function render(unit, st) {
    const verdict = settings.enabled ? verdictOf(st) : null;
    const hide = verdict && !revealed.has(st.id);
    setMode(unit, hide ? settings.action : null);

    let bar = '';
    if (hide && settings.action !== 'remove' && verdict.pending) {
      bar = settings.action === 'collapse' ? '推薦判斷中・顯示' : '推薦判斷中';
    } else if (hide && settings.action !== 'remove') {
      const score = verdict.source === '本地' ? '本地' : percent(verdict.probability);
      const label = `${F.CATEGORY_LABELS[verdict.category]}內容（${score}）`;
      bar = settings.action === 'collapse' ? `已隱藏：${label}・顯示` : `偵測到${label}`;
    }
    const node = setChild(unit, 'fbad-bar', bar);
    if (node) {
      node.onclick = settings.action === 'collapse'
        ? () => { revealed.add(st.id); render(unit, st); }
        : null;
    }
    setChild(unit, 'fbad-debug', settings.enabled && settings.debug ? debugText(st, verdict) : '');

    if (hide && !verdict.pending && settings.action !== 'mark' && !st.counted) {
      st.counted = true;
      send({ type: 'hidden', key: st.id });
    }
  }

  function processUnit(unit) {
    let st = states.get(unit);
    const id = identity(unit);
    // 內容被 FB 清空時保留原狀態，避免版面跳動。
    if (!id) return st && render(unit, st);
    if (!st || st.id !== id) {
      // FB 可能重用節點給另一則貼文：先解除隱藏，才讀得到新內容。
      setMode(unit, null);
      setChild(unit, 'fbad-bar', '');
      st = { id, scans: 0 };
      states.set(unit, st);
    }
    // 標籤與按鈕可能晚渲染：本地規則未定案時，前幾次掃描或元素數量有變就重抽，
    // 即使已經送了 LLM 也一樣。
    const size = unit.getElementsByTagName('*').length;
    if (!st.signals || (!isFinal(st.signals) && (st.scans < MAX_SCANS || size !== st.size))) {
      const next = extractSignals(unit);
      // 摺疊中的單元讀不到內文與標頭文字，已認出的推薦貼文只有改判成其他類別時才換掉。
      const category = localCategory(next);
      if (!st.signals || !wantsInterest(st.signals) || (category && category !== 'suggested')) st.signals = next;
      st.scans += 1;
      st.size = size;
    }
    render(unit, st);
    askLlm(unit, st);
  }

  function renderSidebar() {
    const side = document.querySelector('[role="complementary"]');
    if (!side) return;
    const active = settings.enabled && settings.localRules && settings.categories.sponsored.enabled;
    for (const heading of side.querySelectorAll('h3')) {
      if (!F.isSponsoredLabel(heading.textContent)) continue;
      let box = heading;
      while (box !== side && !box.querySelector('a[href^="https://l.facebook.com"]')) box = box.parentElement;
      // 爬到整欄或包到別的區塊就放棄，寧可不藏。
      if (box === side || box.querySelectorAll('h3').length > 1) continue;
      const hide = active && !box.dataset.fbadRevealed;
      setMode(box, hide ? settings.action : null);
      const collapsed = settings.action === 'collapse';
      const bar = setChild(box, 'fbad-bar', !hide || settings.action === 'remove' ? ''
        : collapsed ? '已隱藏：右欄贊助・顯示' : '偵測到右欄贊助');
      if (bar) {
        bar.onclick = collapsed ? () => { box.dataset.fbadRevealed = '1'; renderSidebar(); } : null;
      }
    }
  }

  function scan() {
    scanTimer = null;
    for (const unit of document.querySelectorAll(UNIT)) {
      const rect = unit.getBoundingClientRect();
      if (rect.bottom > -MARGIN && rect.top < innerHeight + MARGIN) processUnit(unit);
    }
    renderSidebar();
  }

  const scheduleScan = () => { scanTimer ??= setTimeout(scan, 150); };

  function applySettings(next) {
    const llmChanged = F.llmSignature(settings) !== F.llmSignature(next)
      || F.llmActive(settings) !== F.llmActive(next);
    settings = next;
    if (llmChanged) generation += 1;
    for (const unit of document.querySelectorAll(UNIT)) {
      const st = states.get(unit);
      if (!st) continue;
      if (llmChanged || st.error) {
        st.requested = false;
        st.probabilities = null;
        st.error = null;
        st.retries = 0;
      }
      st.scans = 0;
      render(unit, st);
    }
    scheduleScan();
  }

  async function start() {
    // 先監聽再讀設定：讀取途中的廣播不能漏掉，也不能被較舊的回覆蓋掉。
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== 'settings') return;
      if (settings) applySettings(message.settings);
      else settings = message.settings;
    });
    const response = await send({ type: 'getSettings' });
    if (!settings) {
      if (!response || response.error) return;
      settings = response;
    }
    new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
    addEventListener('scroll', scheduleScan, { passive: true, capture: true });
    scan();
  }

  start();
})();
