// Алгоритмы EASU и RCAS взяты из AMD FidelityFX Super Resolution 1.0 (перенос на WebGL2).
// Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
// Текст лицензии MIT лежит в LICENSE-FSR.txt.
const YT2K_VERT = `#version 300 es
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// Проход 1: увеличение с учётом направления контуров
const YT2K_EASU = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D src;
uniform vec2 inSize, outSize;
out vec4 o;

vec3 px(ivec2 p){ return texelFetch(src, clamp(p, ivec2(0), ivec2(inSize) - 1), 0).rgb; }
float luma(vec3 c){ return c.b * 0.5 + (c.r * 0.5 + c.g); }

void edge(inout vec2 dir, inout float len, float w, float a, float b, float c, float d, float e){
  float m = max(abs(d - c), abs(c - b));
  float dx = d - b;
  dir.x += dx * w;
  float l = m > 0.0 ? clamp(abs(dx) / m, 0.0, 1.0) : 0.0;
  len += l * l * w;
  m = max(abs(e - c), abs(c - a));
  float dy = e - a;
  dir.y += dy * w;
  l = m > 0.0 ? clamp(abs(dy) / m, 0.0, 1.0) : 0.0;
  len += l * l * w;
}

void tap(inout vec3 sum, inout float sw, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c){
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clp);
  float wb = 0.4 * d2 - 1.0;
  float wa = lob * d2 - 1.0;
  wb *= wb; wa *= wa;
  wb = 1.5625 * wb - 0.5625;
  float w = wb * wa;
  sum += c * w; sw += w;
}

void main(){
  vec2 pp = gl_FragCoord.xy * inSize / outSize - 0.5;
  vec2 fp = floor(pp);
  pp -= fp;
  ivec2 q = ivec2(fp);
  vec3 b = px(q + ivec2( 0,-1)), c = px(q + ivec2(1,-1));
  vec3 e = px(q + ivec2(-1, 0)), f = px(q), g = px(q + ivec2(1, 0)), h = px(q + ivec2(2, 0));
  vec3 i = px(q + ivec2(-1, 1)), j = px(q + ivec2(0, 1)), k = px(q + ivec2(1, 1)), l = px(q + ivec2(2, 1));
  vec3 n = px(q + ivec2( 0, 2)), r = px(q + ivec2(1, 2));
  float bL = luma(b), cL = luma(c), eL = luma(e), fL = luma(f), gL = luma(g), hL = luma(h);
  float iL = luma(i), jL = luma(j), kL = luma(k), lL = luma(l), nL = luma(n), rL = luma(r);

  vec2 dir = vec2(0.0);
  float len = 0.0;
  edge(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
  edge(dir, len, pp.x * (1.0 - pp.y),         cL, fL, gL, hL, kL);
  edge(dir, len, (1.0 - pp.x) * pp.y,         fL, iL, jL, kL, nL);
  edge(dir, len, pp.x * pp.y,                 gL, jL, kL, lL, rL);

  float d2 = dot(dir, dir);
  dir = d2 < 1.0 / 32768.0 ? vec2(1.0, 0.0) : dir * inversesqrt(d2);
  len = len * 0.5; len *= len;
  float stretch = 1.0 / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + (0.21 - 0.5) * len;
  float clp = 1.0 / lob;

  vec3 s = vec3(0.0); float sw = 0.0;
  tap(s, sw, vec2( 0.0,-1.0) - pp, dir, len2, lob, clp, b);
  tap(s, sw, vec2( 1.0,-1.0) - pp, dir, len2, lob, clp, c);
  tap(s, sw, vec2(-1.0, 1.0) - pp, dir, len2, lob, clp, i);
  tap(s, sw, vec2( 0.0, 1.0) - pp, dir, len2, lob, clp, j);
  tap(s, sw, vec2( 0.0, 0.0) - pp, dir, len2, lob, clp, f);
  tap(s, sw, vec2(-1.0, 0.0) - pp, dir, len2, lob, clp, e);
  tap(s, sw, vec2( 1.0, 1.0) - pp, dir, len2, lob, clp, k);
  tap(s, sw, vec2( 2.0, 1.0) - pp, dir, len2, lob, clp, l);
  tap(s, sw, vec2( 2.0, 0.0) - pp, dir, len2, lob, clp, h);
  tap(s, sw, vec2( 1.0, 0.0) - pp, dir, len2, lob, clp, g);
  tap(s, sw, vec2( 1.0, 2.0) - pp, dir, len2, lob, clp, r);
  tap(s, sw, vec2( 0.0, 2.0) - pp, dir, len2, lob, clp, n);

  vec3 lo = min(min(f, g), min(j, k)), hi = max(max(f, g), max(j, k));
  o = vec4(clamp(s / sw, lo, hi), 1.0);
}`;

// Проход 2: резкость, с ослаблением на шуме (чтобы не точить мыло сжатия ютуба)
const YT2K_RCAS = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D src;
uniform vec2 outSize;
uniform float sharp;
out vec4 o;
vec3 px(ivec2 p){ return texelFetch(src, clamp(p, ivec2(0), ivec2(outSize) - 1), 0).rgb; }
float luma(vec3 c){ return c.b * 0.5 + (c.r * 0.5 + c.g); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.y = int(outSize.y) - 1 - p.y;
  vec3 e = px(p);
  if (sharp <= 0.0) { o = vec4(e, 1.0); return; }
  vec3 b = px(p + ivec2(0,-1)), d = px(p + ivec2(-1,0)), f = px(p + ivec2(1,0)), h = px(p + ivec2(0,1));
  float bL = luma(b), dL = luma(d), eL = luma(e), fL = luma(f), hL = luma(h);
  float range = max(max(max(bL, dL), max(fL, hL)), eL) - min(min(min(bL, dL), min(fL, hL)), eL);
  float nz = range > 0.0 ? clamp(abs(0.25 * (bL + dL + fL + hL) - eL) / range, 0.0, 1.0) : 0.0;
  nz = 1.0 - 0.5 * nz;
  vec3 mn = min(min(b, d), min(f, h)), mx = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn, e) / max(4.0 * mx, 1e-5);
  vec3 hitMax = (1.0 - max(mx, e)) / min(4.0 * mn - 4.0, -1e-5);
  vec3 L = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(L.r, max(L.g, L.b)), 0.0)) * sharp * nz;
  o = vec4(clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0), 1.0);
}`;
