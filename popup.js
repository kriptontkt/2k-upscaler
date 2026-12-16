const $ = id => document.getElementById(id);
const D = { on: true, target: '1440', engine: 'fsr', sharp: 70, sharpNN: 20, split: false, off: [], card: 'auto' };
let gpu = '';
for (const k in YT2K_CARDS) $('card').add(new Option(YT2K_CARDS[k], k));
// у FSR и нейронки своя резкость
const key = () => $('engine').value === 'fsr' ? 'sharp' : 'sharpNN';
const cur = { ...D };
function slider() { $('sharp').disabled = $('engine').value === 'rtx'; $('sharp').value = cur[key()]; $('sv').textContent = cur[key()]; }
chrome.storage.local.get(D).then(s => {
  Object.assign(cur, s);
  $('on').checked = s.on; $('split').checked = s.split; $('target').value = s.target;
  $('engine').value = s.engine; $('card').value = s.card; slider();
});
$('card').onchange = e => chrome.storage.local.set({ card: e.target.value });
for (const kind of ['live', 'anime']) $(kind).onclick = () => {
  const p = yt2kPreset($('card').value, kind, gpu);
  Object.assign(cur, p);
  $('engine').value = p.engine; slider();
  chrome.storage.local.set(p);
};
$('on').onchange = e => chrome.storage.local.set({ on: e.target.checked });
$('split').onchange = e => chrome.storage.local.set({ split: e.target.checked });
$('target').onchange = e => chrome.storage.local.set({ target: e.target.value });
$('engine').onchange = e => { slider(); chrome.storage.local.set({ engine: e.target.value }); };
$('sharp').oninput = e => { const k = key(); cur[k] = +e.target.value; $('sv').textContent = cur[k]; chrome.storage.local.set({ [k]: cur[k] }); };
let host = '';
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!/^https?:/.test(tab?.url || '')) return;
  host = new URL(tab.url).hostname;
  $('host').textContent = 'На ' + host;
  chrome.storage.local.get(D).then(s => { $('site').checked = !s.off.includes(host); $('site').disabled = false; });
});
$('site').onchange = async e => {
  const { off } = await chrome.storage.local.get(D);
  const rest = off.filter(x => x !== host);
  chrome.storage.local.set({ off: e.target.checked ? rest : [...rest, host] });
};
async function status() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const r = await chrome.tabs.sendMessage(tab.id, 'status');
    if (!r) throw 0;
    gpu = r.gpu;
    $('card').options[0].text = 'Авто: ' + (yt2kDetect(gpu).name || 'не узнал');
    $('st').textContent = `${r.state}\n${r.fps} из ${r.shownFps} кадр/с\n${r.gpu}`;
    $('st').style.whiteSpace = 'pre-line';
  } catch { $('st').textContent = 'Не вижу тут видео. Запусти его, а если уже играет, обнови страницу (F5).'; }
}
status(); setInterval(status, 1000);
