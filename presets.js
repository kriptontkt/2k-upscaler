// Узнаёт видеокарту по строке браузера и подбирает под неё режим.
// Граница HQ взята из инструкции Anime4K: тяжёлые сети советуют
// от RTX 2070 / RTX 3060 / RX 5700 XT / RX 6600 XT и от Apple M Pro / Max / Ultra.
function yt2kCard(gpu) {
  gpu = gpu || '';
  const inner = /^ANGLE \([^,]+, (.+)$/.exec(gpu);
  const name = (inner ? inner[1] : gpu)
    .replace(/^ANGLE Metal Renderer: /, '')
    .replace(/( \(0x| Direct3D|, | OpenGL| \(LLVM).*$/, '')
    .replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').replace(/^Vulkan [\d.]+ \((.+)$/, '$1').trim();
  let type = 'discrete';
  if (!gpu) type = 'unknown';
  else if (/SwiftShader|Basic Render|llvmpipe/i.test(gpu)) type = 'software';
  else if (/Apple/i.test(name)) type = 'apple';
  else if (/Intel/i.test(name) && !/Arc\s+(Pro\s+)?[AB]\d{2,3}/i.test(name)) type = 'integrated';
  else if (/Radeon\s+(Graphics|Vega \d+ Graphics|\d{3}M|R\d Graphics)/i.test(name)) type = 'integrated';

  let m = /RTX\s*([2-5])0(\d)0/i.exec(name), rtx = false, hq = false;
  if (m) { rtx = true; hq = +m[2] >= (m[1] === '2' ? 7 : 6); }
  else if ((m = /RX\s*(\d)(\d)\d0/i.exec(name))) hq = m[1] === '9' || (+m[1] >= 5 && +m[2] >= (m[1] === '5' ? 7 : 6));
  else if (type === 'apple') hq = /\bM\d+ (Pro|Max|Ultra)\b/i.test(name);
  return { name, type, rtx, hq };
}
// kind: live (фильмы, стримы) или anime
function yt2kPreset(kind, gpu) {
  const c = yt2kCard(gpu);
  if (kind === 'anime') return c.hq ? 'animehq' : 'anime';
  return c.rtx ? 'rtx' : 'fsr';
}
// у настроек из старых версий нет kind: выводим его из выбранного режима
function yt2kKind(s) {
  return s.kind || (/^anime/.test(s.engine || '') ? 'anime' : 'live');
}
