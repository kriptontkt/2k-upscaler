(() => {
  'use strict';
  if (globalThis.YT2K_LOADED) return;
  globalThis.YT2K_LOADED = true;
  const YOUTUBE = /(^|\.)youtube\.com$/.test(location.hostname);
  // адрес сайта во вкладке, даже если плеер сидит во вложенном фрейме
  const SITE = (() => {
    const a = location.ancestorOrigins;
    try { return new URL(a && a.length ? a[a.length - 1] : location.href).hostname; } catch { return location.hostname; }
  })();
  const DEFAULTS = { on: true, target: '1440', engine: 'fsr', sharp: 70, sharpNN: 20, split: false, off: [], kind: '', gpuPref: 'high-performance' };
  const ENGINES = { fsr: 'FSR', anime: 'Anime4K', animehq: 'Anime4K HQ', rtx: 'RTX Video' };
  const NETS = { anime: ['restoreM', 'upscaleM'], animehq: ['restoreVL', 'upscaleVL'] };
  const BOX = { '1440': [2560, 1440], '2160': [3840, 2160] };
  const cfg = { ...DEFAULTS };
  // режим подбирается под карту, пока человек не выбрал «Вручную»
  function pickEngine() {
    const kind = yt2kKind(cfg);
    if (kind !== 'manual') cfg.engine = yt2kPreset(kind, gpu);
  }

  let video = null, canvas = null, line = null, tags = [], gl = null, R = null;
  let rvfc = 0, frames = 0, fps = 0, fpsT = performance.now(), state = 'ищу видео', gpu = '';
  let limit = '', slow = 0, slowKey = '';  // автоспуск, если карта не тянет режим
  let nn = null, nnEngine = '', nnError = '', shown = 0, shownPrev = 0, shownFps = 0, engineNow = 'FSR', info = null;

  // ---------- WebGL ----------
  function program(fs) {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, YT2K_VERT], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (const n of ['src', 'inSize', 'outSize', 'sharp']) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }
  function texture() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return t;
  }
  function initGL() {
    R = { easu: program(YT2K_EASU), rcas: program(YT2K_RCAS), scale: program(YT2K_SCALE), edge: program(YT2K_EDGE), clean: texture(), cfbo: gl.createFramebuffer(), key: '', src: texture(), mid: texture(), fbo: gl.createFramebuffer(), w: 0, h: 0 };
    gl.bindVertexArray(gl.createVertexArray());
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  }
  function makeCanvas() {
    const self = canvas = document.createElement('canvas');
    canvas.id = 'yt2k-canvas';
    canvas.style.cssText = 'position:absolute;pointer-events:none;display:none;margin:0;padding:0;border:0;max-width:none;max-height:none;min-width:0;min-height:0;';
    line = document.createElement('div');
    line.style.cssText = 'position:absolute;width:2px;background:#fff;opacity:.8;pointer-events:none;display:none;';
    tags = ['Оригинал', 'Апскейл'].map(text => {
      const d = document.createElement('div');
      d.className = 'yt2k-tag';
      d.textContent = text;
      d.style.cssText = 'position:absolute;display:none;pointer-events:none;white-space:nowrap;padding:2px 7px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;font:500 12px/16px Roboto,Arial,sans-serif;';
      return d;
    });
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: cfg.gpuPref });
    if (!gl) throw new Error('WebGL2 недоступен: включи аппаратное ускорение в браузере');
    canvas.addEventListener('webglcontextlost', e => { if (self !== canvas) return; e.preventDefault(); R = null; nn = null; nnEngine = ''; hide('видеокарта сбросилась, жду'); });
    canvas.addEventListener('webglcontextrestored', () => { if (self !== canvas) return; initGL(); draw(); });
    initGL();
    pickEngine();
  }
  // выбрали другую карту: рисуем на новом холсте
  function rebuild() {
    const old = gl;
    for (const el of [canvas, line, ...tags]) if (el) el.remove();
    R = null; nn = null; nnEngine = ''; limit = ''; place.key = ''; canvas = null;
    if (old) old.getExtension('WEBGL_lose_context')?.loseContext();
    try { makeCanvas(); } catch (e) { state = e.message; return; }
    attach();
  }

  // ---------- геометрия ----------
  function outputSize() {
    const vw = video.videoWidth, vh = video.videoHeight;
    let box;
    if (cfg.target === 'auto') {
      const d = window.devicePixelRatio || 1;
      box = [video.offsetWidth * d, video.offsetHeight * d];
    } else {
      box = BOX[cfg.target] || BOX['1440'];
      if (vh > vw) box = [box[1], box[0]];
    }
    const s = Math.min(box[0] / vw, box[1] / vh);
    return s > 1.001 ? [Math.round(vw * s), Math.round(vh * s)] : null;
  }
  function place() {
    let l = video.offsetLeft, t = video.offsetTop, w = video.offsetWidth, h = video.offsetHeight;
    const cs = getComputedStyle(video);
    // у родного плеера браузера кнопки внутри видео: не закрываем их, пока он на паузе или водят мышкой
    const bar = video.controls && (video.paused || performance.now() - mouseAt < 3000) ? Math.min(80, h / 3) : 0;
    const key = [l, t, w, h, cfg.split, bar, cs.transform, cs.objectFit, cs.objectPosition, cs.zIndex, !!document.fullscreenElement].join();
    if (place.key !== key) {
      place.key = key;
      Object.assign(canvas.style, {
        left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px', display: 'block',
        objectFit: cs.objectFit, objectPosition: cs.objectPosition, zIndex: cs.zIndex,
        transform: cs.transform, transformOrigin: cs.transformOrigin,
        clipPath: `inset(0 0 ${bar}px ${cfg.split ? '50%' : '0'})`
      });
      // на разных сайтах разная вёрстка: сверяемся с реальным положением видео и доводим
      const a = video.getBoundingClientRect(), b = canvas.getBoundingClientRect();
      l += a.left - b.left; t += a.top - b.top;
      canvas.style.left = l + 'px'; canvas.style.top = t + 'px';
      const box = canvas.getBoundingClientRect();
      if (cs.transform !== 'none') { // подписи и линия без transform: берём видимые координаты
        line.style.cssText += ';display:block;left:0;top:0';
        const z = line.getBoundingClientRect();
        l = box.left - z.left; t = box.top - z.top; w = box.width; h = box.height;
      }
      for (const d of [line, ...tags]) d.style.zIndex = cs.zIndex;
      Object.assign(line.style, { left: l + w / 2 - 1 + 'px', top: t + 'px', height: h + 'px' });
      // подписи по обе стороны от линии, с отступом под название видео в фуллскрине
      const top = t + (document.fullscreenElement ? 64 : 10) + 'px';
      Object.assign(tags[0].style, { left: l + w / 2 - 10 + 'px', top, transform: 'translateX(-100%)' });
      Object.assign(tags[1].style, { left: l + w / 2 + 10 + 'px', top });
    }
    tags[1].textContent = `${engineNow} ${R.w}×${R.h}`;
    tags[0].textContent = `Оригинал ${video.videoWidth}×${video.videoHeight}`;
    for (const d of tags) d.style.display = cfg.split ? 'block' : 'none';
    if (canvas.style.display !== 'block') canvas.style.display = 'block';
    line.style.display = cfg.split ? 'block' : 'none';
  }
  function hide(why) {
    if (why) state = why;
    info = null;
    if (canvas) { canvas.style.display = 'none'; line.style.display = 'none'; for (const d of tags) d.style.display = 'none'; }
  }

  // ---------- нейронка ----------
  // Возвращает готовую сеть или null: тогда кадр рисует FSR
  function neural() {
    const engine = limit || cfg.engine;
    if (engine !== nnEngine) {
      if (nn) nn.dispose();
      nn = null; nnError = ''; nnEngine = engine;
      if (NETS[nnEngine]) {
        try { nn = new YT2K_Neural(gl, NETS[nnEngine]); } catch (e) { nnError = e.message; console.error('[YT 2K]', e); }
      }
    }
    if (!nn) return null;
    try { return nn.ready() ? nn : null; }
    catch (e) { nnError = e.message; nn = null; console.error('[YT 2K]', e); return null; }
  }

  // ---------- видео с другого сервера ----------
  // Браузер не отдаёт пиксели чужого видео, пока оно не загружено с CORS.
  // Если сервер CORS разрешает, перезапускаем видео с ним с того же места.
  let blocked = '', blockedWhy = '';
  async function tryCors(v) {
    const src = v.currentSrc;
    blocked = src; blockedWhy = 'проверяю, отдаст ли сервер кадры';
    hide(blockedWhy);
    const no = 'сервер видео запрещает читать кадры (нет CORS), апскейл тут невозможен';
    if (v.crossOrigin !== null) { blockedWhy = state = no; return; }
    const stop = new AbortController();
    try {
      const a = await fetch(src, { mode: 'cors', credentials: 'omit', headers: { Range: 'bytes=0-1' }, signal: stop.signal });
      if (!a.ok) throw 0;
    } catch { blockedWhy = state = no; return; } finally { stop.abort(); }
    if (v.currentSrc !== src) return;
    const at = v.currentTime, rate = v.playbackRate, play = !v.paused;
    const back = () => { v.currentTime = at; v.playbackRate = rate; if (play) v.play().catch(() => {}); };
    const fail = () => {
      v.removeEventListener('loadedmetadata', back);
      v.crossOrigin = null; blockedWhy = state = no;
      v.addEventListener('loadedmetadata', back, { once: true });
      v.load();
    };
    v.addEventListener('loadedmetadata', () => { v.removeEventListener('error', fail); blocked = ''; }, { once: true });
    v.addEventListener('loadedmetadata', back, { once: true });
    v.addEventListener('error', fail, { once: true });
    v.crossOrigin = 'anonymous';
    v.load();
  }

  // ---------- кадр ----------
  function draw() {
    if (!video || !R) return;
    if (!cfg.on) return hide('выключено');
    if (cfg.off.includes(SITE)) return hide('выключено на этом сайте');
    if (blocked && blocked === video.currentSrc) return hide(blockedWhy);
    if (document.fullscreenElement === video) return hide('сайт разворачивает голое видео, поверх него в фуллскрине не нарисовать');
    if (!video.videoWidth || video.readyState < 2) return hide('жду кадр');
    if (video.mediaKeys) return hide('видео с DRM, браузер не отдаёт кадры');
    if (cfg.engine === 'rtx') { neural(); return hide('RTX Video: апскейлит драйвер, расширение не мешает. Super Resolution должно быть включено в NVIDIA App.'); }
    const size = outputSize();
    if (!size) return hide(`исходник ${video.videoWidth}×${video.videoHeight} уже не меньше цели, апскейл не нужен`);
    const [w, h] = size;
    if (R.w !== w || R.h !== h) {
      canvas.width = w; canvas.height = h; R.w = w; R.h = h;
      gl.bindTexture(gl.TEXTURE_2D, R.mid);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, R.mid, 0);
    }
    gl.viewport(0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, R.src);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch (e) {
      if (e.name === 'SecurityError') return tryCors(video);
      return hide('браузер не отдал кадр: ' + e.message);
    }

    const vw = video.videoWidth, vh = video.videoHeight;
    if (R.key !== vw + 'x' + vh) {
      R.key = vw + 'x' + vh;
      gl.bindTexture(gl.TEXTURE_2D, R.clean);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, vw, vh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.cfbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, R.clean, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.cfbo);
    gl.viewport(0, 0, vw, vh);
    gl.bindTexture(gl.TEXTURE_2D, R.src);
    gl.useProgram(R.edge.p);
    gl.uniform2f(R.edge.u.inSize, vw, vh);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const net = neural();
    const pass = net ? R.scale : R.easu;
    const input = net ? net.run(R.clean, vw, vh, w).t : R.clean;
    gl.viewport(0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.useProgram(pass.p);
    gl.uniform2f(pass.u.inSize, video.videoWidth, video.videoHeight);
    gl.uniform2f(pass.u.outSize, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, R.mid);
    gl.useProgram(R.rcas.p);
    gl.uniform2f(R.rcas.u.outSize, w, h);
    gl.uniform1f(R.rcas.u.sharp, (net ? cfg.sharpNN : cfg.sharp) / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    engineNow = net ? ENGINES[nnEngine] : 'FSR';
    place();
    frames++;
    state = `${video.videoWidth}×${video.videoHeight} → ${w}×${h}, ${engineNow}`;
    info = { from: [video.videoWidth, video.videoHeight], to: [w, h], engine: engineNow, note: '' };
    if (nnError) state += `\nНейронка не завелась: ${nnError}`;
    else if (limit) state += `\n${ENGINES[cfg.engine]} карта не вывозит, сбавил до ${ENGINES[limit]}`;
    else if (!net && NETS[cfg.engine]) state += '\nСобираю нейронку, пока работает FSR';
  }
  function loop(v) {
    rvfc = v.requestVideoFrameCallback((_t, meta) => {
      if (v !== video) return;
      shown = meta.presentedFrames;
      loop(v);
      draw();
    });
  }

  // Режим не успевает 5 секунд подряд: спускаемся на ступень ниже
  function guard() {
    const key = [cfg.engine, video && video.videoWidth, video && video.videoHeight].join();
    if (key !== slowKey) { slowKey = key; slow = 0; limit = ''; return; }
    const now = limit || cfg.engine;
    if (!NETS[now] || !nn || !nn.ok || document.hidden || !video || video.paused || video.seeking) { slow = 0; return; }
    slow = shownFps >= 15 && fps < shownFps * 0.85 ? slow + 1 : 0;
    if (slow >= 5) { slow = 0; limit = now === 'animehq' ? 'anime' : 'fsr'; toast(`${ENGINES[now]} не тянет, сбавил до ${ENGINES[limit]}`); }
  }

  // ---------- привязка к плееру ----------
  let mouseAt = 0;
  addEventListener('mousemove', () => { mouseAt = performance.now(); }, { capture: true, passive: true });
  function suitable(v) {
    if (v.offsetWidth < 320 || v.offsetHeight < 180) return false;  // превьюшки и мелочь
    if (v.srcObject instanceof MediaStream) return false;           // камера и созвоны
    return !(v.muted && v.loop && !v.controls);                     // фоновые гифки и баннеры
  }
  function findVideo() {
    const list = YOUTUBE
      ? document.querySelectorAll('#movie_player video, #shorts-player video')
      : [...document.querySelectorAll('video')].filter(suitable);
    let best = null, score = 0;
    for (const v of list) {
      const a = v.offsetWidth * v.offsetHeight * (v.paused ? 1 : 4);
      if (a > score) { score = a; best = v; }
    }
    return best;
  }
  function attach() {
    if (!canvas) return;
    const v = findVideo();
    if (!v) { if (video && (!video.isConnected || !video.offsetWidth)) { video = null; hide('ищу видео'); } return; }
    if (v !== video) {
      if (video && rvfc) video.cancelVideoFrameCallback(rvfc);
      video = v;
      resize.disconnect(); resize.observe(v);
      loop(v);
    }
    if (canvas.parentNode !== v.parentNode) { v.after(canvas, line, ...tags); place.key = ''; draw(); }
  }
  const resize = new ResizeObserver(() => draw());

  function toast(text) {
    const host = document.fullscreenElement || document.body;
    const d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = 'position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;border-radius:8px;background:rgba(0,0,0,.85);color:#fff;font:500 15px Roboto,Arial,sans-serif;pointer-events:none';
    host.append(d);
    setTimeout(() => d.remove(), 1400);
  }

  // ---------- управление ----------
  addEventListener('keydown', e => {
    if (!video || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.code === 'KeyU') { chrome.storage.local.set({ on: !cfg.on }); toast(cfg.on ? 'Апскейл выключен' : 'Апскейл включён'); }
    else if (e.code === 'KeyC') { chrome.storage.local.set({ split: !cfg.split }); toast(cfg.split ? 'Сравнение выключено' : 'Слева оригинал, справа апскейл'); }
    else if (e.code === 'KeyM') {
      const list = Object.keys(ENGINES).filter(k => k !== 'rtx' || /RTX/i.test(gpu)), next = list[(list.indexOf(cfg.engine) + 1) % list.length];
      chrome.storage.local.set({ engine: next, kind: 'manual' }); toast('Режим: ' + ENGINES[next]);
    }
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  chrome.storage.onChanged.addListener(ch => {
    for (const k in ch) if (k in cfg) cfg[k] = ch[k].newValue ?? DEFAULTS[k];
    pickEngine();
    if ('gpuPref' in ch && canvas) return rebuild();
    draw();
  });
  chrome.runtime.onMessage.addListener((m, _s, reply) => { if (m === 'status' && video) {
    const note = !info ? state : state.split('\n').slice(1).join(' ');
    reply({ info, note, gpu, fps, shownFps });
  } });

  chrome.storage.local.get(DEFAULTS).then(s => {
    Object.assign(cfg, s);
    try { makeCanvas(); } catch (e) { state = e.message; console.error('[YT 2K]', e); return; }
    attach();
    setInterval(() => {
      attach();
      const now = performance.now();
      fps = Math.round(frames * 1000 / (now - fpsT)); frames = 0; fpsT = now;
      shownFps = Math.max(0, shown - shownPrev); shownPrev = shown;
      guard();
    }, 1000);
  });
})();
