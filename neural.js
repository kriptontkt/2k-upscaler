// Запускает шейдеры Anime4K (формат mpv) на WebGL2.
class YT2K_Neural {
  constructor(gl, names) {
    this.gl = gl;
    this.tex = new Map();
    this.fbo = gl.createFramebuffer();
    this.par = gl.getExtension('KHR_parallel_shader_compile');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('видеокарта не умеет рисовать в float-текстуры');
    this.nets = names.map(n => this.parse(YT2K_A4K[n]));
    this.ok = false;
  }
  parse(text) {
    return text.split(/^(?=\/\/!DESC )/m).filter(s => s.trim()).map(part => {
      const tag = k => [...part.matchAll(new RegExp(`^//!${k} (.+)$`, 'gm'))].map(m => m[1].trim());
      const binds = tag('BIND'), save = tag('SAVE')[0] || 'MAIN';
      const x2 = /\s2 \*$/.test((tag('WIDTH')[0] || ''));
      const decl = binds.map(b => `
uniform sampler2D ${b}_raw;
uniform vec2 ${b}_size;
#define ${b}_pos uv
#define ${b}_pt (1.0 / ${b}_size)
#define ${b}_tex(p) texture(${b}_raw, p)
#define ${b}_texOff(o) texture(${b}_raw, uv + (o) * ${b}_pt)`).join('');
      const fs = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec2 dst;
out vec4 frag;
vec2 uv;${decl}
${part.replace(/^\/\/!.*$/gm, '')}
void main(){ uv = gl_FragCoord.xy / dst; frag = hook(); }`;
      return { binds, save, x2, ...this.compile(fs) };
    });
  }
  compile(fs) {
    const gl = this.gl, p = gl.createProgram(), sh = [];
    for (const [type, text] of [[gl.VERTEX_SHADER, YT2K_VERT], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); sh.push(s);
    }
    gl.linkProgram(p);
    return { p, sh };
  }
  // true, когда драйвер закончил собирать шейдеры; до этого плеер не подвисает
  ready() {
    if (this.ok) return true;
    const gl = this.gl, all = this.nets.flat();
    if (this.par && !all.every(s => gl.getProgramParameter(s.p, this.par.COMPLETION_STATUS_KHR))) return false;
    for (const s of all) {
      if (!gl.getProgramParameter(s.p, gl.LINK_STATUS)) {
        if (gl.isContextLost()) return false;
        throw new Error(s.sh.map(x => gl.getShaderInfoLog(x)).join(' ') + gl.getProgramInfoLog(s.p));
      }
      s.dst = gl.getUniformLocation(s.p, 'dst');
      s.u = s.binds.map(b => [gl.getUniformLocation(s.p, b + '_raw'), gl.getUniformLocation(s.p, b + '_size')]);
      s.sh.forEach(x => gl.deleteShader(x));
    }
    return this.ok = true;
  }
  target(key, w, h) {
    const gl = this.gl;
    key += `:${w}x${h}`;
    let t = this.tex.get(key);
    if (!t) {
      t = { t: gl.createTexture(), w, h };
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      this.tex.set(key, t);
    }
    return t;
  }
  runNet(net, main, stage) {
    const gl = this.gl, named = { MAIN: main };
    for (const s of net) {
      const base = named[s.binds[s.binds.length - 1]], k = s.x2 ? 2 : 1;
      const out = this.target(s.save === 'MAIN' ? 'MAIN' + stage : s.save, base.w * k, base.h * k);
      gl.useProgram(s.p);
      s.binds.forEach((b, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, named[b].t);
        gl.uniform1i(s.u[i][0], i);
        gl.uniform2f(s.u[i][1], named[b].w, named[b].h);
      });
      gl.uniform2f(s.dst, out.w, out.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out.t, 0);
      gl.viewport(0, 0, out.w, out.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      named[s.save] = out;
    }
    gl.activeTexture(gl.TEXTURE0);
    return named.MAIN;
  }
  // restore, затем x2 (и ещё раз x2, если исходник совсем мелкий)
  run(src, w, h, outW) {
    const key = w + 'x' + h;
    if (this.size !== key) { this.freeTextures(); this.size = key; }
    let cur = this.runNet(this.nets[0], { t: src, w, h }, 0);
    for (let i = 1; i <= 2 && outW / cur.w > 1.2; i++) cur = this.runNet(this.nets[1], cur, i);
    return cur;
  }
  freeTextures() { for (const t of this.tex.values()) this.gl.deleteTexture(t.t); this.tex.clear(); }
  dispose() {
    this.freeTextures();
    this.gl.deleteFramebuffer(this.fbo);
    for (const s of this.nets.flat()) this.gl.deleteProgram(s.p);
  }
}
const YT2K_SCALE = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform vec2 outSize;
out vec4 o;
void main(){ o = vec4(texture(src, gl_FragCoord.xy / outSize).rgb, 1.0); }`;
// Браузер иногда подмешивает мусорный цвет в последние столбцы/строки кадра: заменяем их соседними
const YT2K_EDGE = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D src;
uniform vec2 inSize;
out vec4 o;
void main(){ o = vec4(texelFetch(src, min(ivec2(gl_FragCoord.xy), ivec2(inSize) - 3), 0).rgb, 1.0); }`;
