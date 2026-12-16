// Что ставить на какую карту. Граница HQ взята из инструкции Anime4K:
// тяжёлые сети советуют от RTX 2070 / RTX 3060 / RX 5700 XT / RX 6600 XT.
const YT2K_CARDS = {
  auto: 'Авто',
  rtx20: 'RTX 20xx', rtx30: 'RTX 30xx', rtx40: 'RTX 40xx', rtx50: 'RTX 50xx',
  other: 'Другая'
};
function yt2kDetect(gpu) {
  let m = /RTX\s*([2-5])0(\d)0/i.exec(gpu || '');
  if (m) return { name: m[0], rtx: true, hq: +m[2] >= (m[1] === '2' ? 7 : 6) };
  m = /RX\s*(\d)(\d)\d0/i.exec(gpu || '');
  if (m) return { name: m[0], rtx: false, hq: m[1] === '9' || (+m[1] >= 5 && +m[2] >= (m[1] === '5' ? 7 : 6)) };
  return { name: '', rtx: false, hq: false };
}
function yt2kPreset(card, kind, gpu) {
  const found = yt2kDetect(gpu);
  const c = card === 'auto' ? found
    : card === 'other' ? { rtx: false, hq: false }
    : { rtx: true, hq: found.rtx && 'rtx' + found.name.match(/\d\d/)[0] === card ? found.hq : card !== 'rtx20' };
  if (kind === 'live') return c.rtx ? { engine: 'rtx' } : { engine: 'fsr', sharp: 70 };
  return { engine: c.hq ? 'animehq' : 'anime', sharpNN: 20 };
}
