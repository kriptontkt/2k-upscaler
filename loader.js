// Лёгкий сторож: ждёт появления видео и только тогда зовёт тяжёлую часть
(() => {
  const events = ['loadeddata', 'play', 'playing'];
  function check(e) {
    if (!(e && e.target instanceof HTMLVideoElement) && !document.querySelector('video')) return;
    for (const n of events) document.removeEventListener(n, check, true);
    chrome.runtime.sendMessage('inject').catch(() => {});
  }
  for (const n of events) document.addEventListener(n, check, true);
  check();
})();
