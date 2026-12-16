// Грузит апскейлер только в тот фрейм, где реально есть видео
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m !== 'inject' || !sender.tab) return;
  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
    files: ['presets.js', 'shaders.js', 'anime4k.js', 'neural.js', 'content.js']
  }).catch(e => console.warn('[2K]', e.message));
});
