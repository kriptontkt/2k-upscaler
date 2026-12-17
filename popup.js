const $ = id => document.getElementById(id);
const D = { on: true, target: '1440', engine: 'fsr', sharp: 70, sharpNN: 20, split: false, off: [], kind: '', gpuPref: 'high-performance' };
const cfg = { ...D };
let gpu = '', host = '';
const save = o => { Object.assign(cfg, o); chrome.storage.local.set(o); render(); };

function segment(id, items, pick) {
  $(id).replaceChildren(...items.map(([value, text, title]) => {
    const l = document.createElement('label'), i = document.createElement('input'), s = document.createElement('span');
    Object.assign(i, { type: 'radio', name: id, value });
    i.onchange = () => pick(value);
    s.textContent = text; if (title) l.title = title;
    l.append(i, s);
    return l;
  }));
}
const choose = (id, value) => { for (const i of $(id).querySelectorAll('input')) i.checked = i.value === value; };

const MAC = /Mac/.test(navigator.platform);
if (MAC) for (const k of document.querySelectorAll('kbd')) k.textContent = k.textContent.replace('Alt+', '\u2325');

// ---------- видеокарта ----------
function probe(powerPreference) {
  const gl = document.createElement('canvas').getContext('webgl2', { powerPreference });
  if (!gl) return '';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}
const cards = { 'high-performance': probe('high-performance'), 'low-power': probe('low-power') };
const two = cards['high-performance'] && cards['low-power'] && yt2kCard(cards['high-performance']).name !== yt2kCard(cards['low-power']).name;

function renderCard() {
  const c = yt2kCard(gpu);
  $('gpuName').textContent = c.name || 'Видеокарта не найдена';
  $('gpuType').textContent = {
    discrete: 'Видео обрабатывает эта карта',
    apple: 'Видео обрабатывает графика чипа Apple',
    integrated: 'Это встройка процессора, тяжёлые режимы может не вытянуть',
    software: 'Видеокарта не работает: включи аппаратное ускорение в настройках браузера',
    unknown: 'Включи аппаратное ускорение в настройках браузера'
  }[c.type];
  $('dot').className = 'dot ' + (c.type === 'discrete' || c.type === 'apple' ? 'good' : 'warn');
  $('gpuPick').hidden = !two;
  $('gpuHelp').hidden = !!two || MAC;  // совет про Windows, на маке он ни к чему
}

// ---------- отрисовка настроек ----------
const NN = e => e === 'anime' || e === 'animehq';
function render() {
  const kind = yt2kKind(cfg);
  const engine = kind === 'manual' ? cfg.engine : yt2kPreset(kind, gpu);
  $('on').checked = cfg.on; $('split').checked = cfg.split;
  choose('kind', kind); choose('engine', engine); choose('target', cfg.target); choose('gpuPick', cfg.gpuPref);
  $('engineRow').hidden = kind !== 'manual';
  $('sharpRow').hidden = engine === 'rtx';
  $('sharp').dataset.key = NN(engine) ? 'sharpNN' : 'sharp';
  $('sharp').value = cfg[$('sharp').dataset.key];
  $('sv').textContent = $('sharp').value + '%';
  if (host) { $('site').checked = !cfg.off.includes(host); $('site').disabled = false; $('host').textContent = 'Работать на ' + host; }
  renderCard();
}

// ---------- состояние плеера ----------
const label = ([w, h]) => Math.min(w, h) >= 2160 ? '4K' : Math.min(w, h) === 1440 ? '2K' : Math.min(w, h) + 'p';
function show(r) {
  const i = r && r.info;
  document.body.classList.toggle('live', !!i);
  $('source').style.width = i ? Math.round(i.from[0] / i.to[0] * 100) + '%' : '0';
  $('source').style.height = i ? Math.round(i.from[1] / i.to[1] * 100) + '%' : '0';
  $('size').textContent = i ? `${label(i.from)} в ${label(i.to)}` : !r ? 'Нет видео' : /^RTX Video/.test(r.note) ? 'RTX Video' : 'Без апскейла';
  $('engineNow').textContent = i ? i.engine : r ? '' : 'Запусти видео. Если уже играет, обнови страницу.';
  $('fps').textContent = i ? `${r.fps} из ${r.shownFps} кадров в секунду` : '';
  const note = r ? r.note : '';
  $('note').textContent = note; $('note').hidden = !note;
}
// Файлы на диске уже новые, а браузер ещё держит прошлую версию: предлагаем перезапуск
let stale = false;
async function checkVersion() {
  try {
    const disk = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    stale = disk.version !== chrome.runtime.getManifest().version;
  } catch {}
}
$('restart').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await chrome.storage.local.set({ reloadTab: tab.id });
  chrome.runtime.reload();
};
async function status() {
  let r = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    r = await chrome.tabs.sendMessage(tab.id, 'status');
  } catch {}
  if (r && r.gpu && r.gpu !== gpu) { gpu = r.gpu; render(); }
  // старый скрипт на странице отвечает в другом формате
  const old = stale || (r && r.info === undefined);
  document.body.classList.toggle('old', !!old);
  $('update').hidden = !old;
  show(old ? null : r);
  if (old) { $('size').textContent = 'Вышло обновление'; $('engineNow').textContent = 'Осталось его запустить'; }
}

// ---------- запуск ----------
segment('kind', [['live', 'Фильмы, стримы'], ['anime', 'Аниме'], ['manual', 'Вручную']], kind =>
  save(kind === 'manual' ? { kind, engine: yt2kKind(cfg) === 'manual' ? cfg.engine : yt2kPreset(yt2kKind(cfg), gpu) } : { kind }));
segment('target', [['1440', '2K'], ['2160', '4K'], ['auto', 'По размеру плеера']], target => save({ target }));
segment('gpuPick', Object.entries(cards).map(([k, v]) => [k, yt2kCard(v).name]), gpuPref => { gpu = cards[gpuPref]; save({ gpuPref }); });
$('on').onchange = e => save({ on: e.target.checked });
$('split').onchange = e => save({ split: e.target.checked });
$('sharp').oninput = e => save({ [e.target.dataset.key]: +e.target.value });
$('site').onchange = e => {
  const rest = cfg.off.filter(x => x !== host);
  save({ off: e.target.checked ? rest : [...rest, host] });
};
$('flag').onclick = () => chrome.tabs.create({ url: 'chrome://flags/#force-high-performance-gpu' });
chrome.storage.onChanged.addListener(ch => { for (const k in ch) if (k in cfg) cfg[k] = ch[k].newValue ?? D[k]; render(); });

(async () => {
  Object.assign(cfg, await chrome.storage.local.get(D));
  gpu = cards[cfg.gpuPref] || cards['high-performance'];
  const engines = [['fsr', 'FSR'], ['anime', 'Anime4K'], ['animehq', 'Anime4K HQ']];
  if (yt2kCard(gpu).rtx || cfg.engine === 'rtx') engines.push(['rtx', 'RTX Video']);
  segment('engine', engines, engine => save({ engine }));
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (/^https?:/.test(tab?.url || '')) host = new URL(tab.url).hostname;
  } catch {}
  render();
  await checkVersion();
  status(); setInterval(status, 1000);
})();
