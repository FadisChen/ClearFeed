const F = globalThis.FBAD;
const $ = (id) => document.getElementById(id);
const form = $('form');
const DESCRIPTION_LABELS = { normal: '一般', ...F.CATEGORY_LABELS };

function buildFields() {
  for (const c of F.CATEGORIES) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `
      <label><input type="checkbox" name="${c}.enabled"> ${F.CATEGORY_LABELS[c]}</label>
      <label class="grow">LLM 門檻 <input type="range" name="${c}.threshold" min="0.5" max="0.99" step="0.01"> <output></output></label>`;
    $('categories').append(row);
  }
  for (const [key, label] of Object.entries(DESCRIPTION_LABELS)) {
    const wrap = document.createElement('label');
    wrap.textContent = `「${label}」的定義`;
    const input = document.createElement('textarea');
    input.name = `desc.${key}`;
    input.rows = 2;
    wrap.append(input);
    $('descriptions').append(wrap);
  }
}

const field = (name) => form.elements.namedItem(name);

function showThresholds() {
  for (const range of form.querySelectorAll('input[type="range"]')) {
    range.nextElementSibling.textContent = range.value;
  }
}

function fill(settings) {
  for (const name of ['enabled', 'youtube', 'youtubeShorts', 'youtubeShelves', 'localRules', 'llm', 'debug']) field(name).checked = settings[name];
  for (const name of ['action', 'llmScope', 'dailyLimit', 'instructions', 'interests', 'dislikes', 'youtubeSponsor']) field(name).value = settings[name];
  for (const c of F.CATEGORIES) {
    field(`${c}.enabled`).checked = settings.categories[c].enabled;
    field(`${c}.threshold`).value = settings.categories[c].threshold;
  }
  for (const key of Object.keys(DESCRIPTION_LABELS)) field(`desc.${key}`).value = settings.descriptions[key];
  showThresholds();
}

function collect() {
  return F.mergeSettings({
    enabled: field('enabled').checked,
    localRules: field('localRules').checked,
    llm: field('llm').checked,
    debug: field('debug').checked,
    youtube: field('youtube').checked,
    youtubeShorts: field('youtubeShorts').checked,
    youtubeShelves: field('youtubeShelves').checked,
    youtubeSponsor: field('youtubeSponsor').value,
    action: field('action').value,
    llmScope: field('llmScope').value,
    dailyLimit: field('dailyLimit').valueAsNumber,
    instructions: field('instructions').value,
    interests: field('interests').value,
    dislikes: field('dislikes').value,
    categories: Object.fromEntries(F.CATEGORIES.map((c) => [c, {
      enabled: field(`${c}.enabled`).checked,
      threshold: Number(field(`${c}.threshold`).value),
    }])),
    descriptions: Object.fromEntries(Object.keys(DESCRIPTION_LABELS).map((k) => [k, field(`desc.${k}`).value])),
  });
}

async function showStatus() {
  const { stats, lastError } = await chrome.storage.local.get(['stats', 'lastError']);
  const s = stats?.day === F.pacificDay() ? stats : { hidden: 0, requests: 0, tokens: 0 };
  $('stats').textContent = `隱藏 ${s.hidden} 則・API 呼叫 ${s.requests} 次・token ${s.tokens}`;
  $('lastError').hidden = !lastError;
  if (lastError) {
    $('lastError').textContent = `最近的錯誤（${new Date(lastError.at).toLocaleTimeString()}）：`
      + `${lastError.status || ''} ${lastError.message}${lastError.blocking ? '（已暫停呼叫，修改設定或金鑰後恢復）' : ''}`;
  }
}

const saveKey = () => chrome.storage.local.set({ apiKey: $('apiKey').value.trim() });

async function init() {
  buildFields();
  const { settings, apiKey } = await chrome.storage.local.get(['settings', 'apiKey']);
  fill(F.mergeSettings(settings));
  $('apiKey').value = apiKey || '';

  form.addEventListener('input', showThresholds);
  form.addEventListener('change', () => chrome.storage.local.set({ settings: collect() }));
  form.addEventListener('submit', (e) => e.preventDefault());
  $('apiKey').addEventListener('change', saveKey);
  $('reset').addEventListener('click', () => {
    fill(F.mergeSettings());
    chrome.storage.local.set({ settings: collect() });
  });
  $('test').addEventListener('click', async () => {
    const result = $('testResult');
    result.hidden = false;
    result.textContent = '測試中…';
    await saveKey();
    const r = await chrome.runtime.sendMessage({ type: 'testKey' });
    // 只含欄位名稱與型別，用來確認 API 回應格式。
    console.log('testKey', JSON.stringify(r));
    result.textContent = r.ok
      ? `成功。回應格式：\n${JSON.stringify(r.shape, null, 2)}`
      : `失敗：${r.status || ''} ${r.message || r.error}`;
  });
  chrome.storage.onChanged.addListener(showStatus);
  showStatus();
}

init();
