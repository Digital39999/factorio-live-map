// Live map renderer: one WebGL2 canvas. Far out it shows map colours, close in the real sprites.
const $ = q => document.querySelector(q), cv = $('#map'), gl = cv.getContext('webgl2', {alpha: false, antialias: false})
const SPRITES = `/sprites/${document.documentElement.dataset.sprites}/`      // changes with the graphics, so no browser or proxy keeps old ones
const S = await (await fetch(SPRITES + 'sprites.json')).json()
const REG = 16, UNITS = 12, mod = (a, n) => ((a % n) + n) % n
const near = z => z >= 4, hash = (x, y) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0 }

// what is shown: everybody's own choice from the layers menu, kept in the browser. An admin can take parts away for all with /livemap in the game
const BASE = {players: 1, trains: 1, enemies: 1, robots: 1, signals: 1, labels: 1, copper: 1, ghosts: 1, fluids: 1, screens: 1, panels: 1, aiming: 1, alerts: 1, drawn: 1, electric: 0, circuit: 0, pollution: 0, turret: 0, logistic: 0}, MAY = {players: 'players', trains: 'trains', enemies: 'enemies', robots: 'robots', labels: 'tags', alerts: 'alerts', drawn: 'drawn', electric: 'power', circuit: 'circuit', pollution: 'pollution', turret: 'cover', logistic: 'cover'}
let may = {}; const show = Object.fromEntries(Object.keys(BASE).map(k => [k, (localStorage['map-' + k] ?? String(BASE[k])) === '1'])), can = k => may[k] !== false, on = k => show[k] && can(MAY[k] ?? k)
function setShow(k, v) { show[k] = v; localStorage['map-' + k] = v ? '1' : '0'; if (k === 'ghosts') for (const a of areas.values()) a.v = 0; if (k === 'enemies' || k === 'robots' || k === 'signals') herd.length = 0 }

// ---- GL ----
const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o }
const prog = gl.createProgram()
gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
layout(location=0) in vec4 box; layout(location=1) in vec4 uv; layout(location=2) in vec4 tint; layout(location=3) in float pk;
uniform vec2 org, scr; uniform float zoom, tex; out vec2 t, q, w; flat out vec4 c; flat out int page, edge;
void main(){ vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1); w = box.xy + k * box.zw; vec2 p = org + w * zoom;
 gl_Position = vec4(p / scr * 2. - 1., 0, 1); gl_Position.y *= -1.; t = (uv.xy + k * uv.zw) / tex; q = k; c = tint; page = int(pk) & 31; edge = int(pk) >> 5; }`))
gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D s[${UNITS}]; in vec2 t, q, w; flat in vec4 c; flat in int page, edge; out vec4 o;
float n(vec2 p){ return sin(p.x*7.3+sin(p.y*5.1)*1.7)*.5 + sin(p.y*9.7+sin(p.x*4.3)*2.1)*.5; }
void main(){ vec4 v = vec4(1); vec2 dx = dFdx(t), dy = dFdy(t);
${[...Array(UNITS)].map((_, i) => ` ${i ? 'else ' : ''}if(page==${i}) v = textureGrad(s[${i}], t, dx, dy);`).join('\n')}
 o = v * vec4(c.rgb * c.a, c.a);
 if(edge == 9) o.a = 0.;      // light: added to what is below
 else if(edge > 0){ float d; vec2 r = 1. - q;
  if(edge==1) d=q.y; else if(edge==2) d=r.x; else if(edge==3) d=r.y; else if(edge==4) d=q.x;
  else if(edge==5) d=length(vec2(r.x,q.y)); else if(edge==6) d=length(r); else if(edge==7) d=length(vec2(q.x,r.y)); else d=length(q);
  o *= 1. - smoothstep(.12, .5, d + n(w) * .13); } }`))
gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog)); gl.useProgram(prog)
const U = n => gl.getUniformLocation(prog, n), u = {org: U('org'), scr: U('scr'), zoom: U('zoom'), tex: U('tex')}
gl.uniform1iv(U('s'), [...Array(UNITS).keys()]); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
// wires: each instance is one straight piece between two points
const wp = gl.createProgram()
gl.attachShader(wp, sh(gl.VERTEX_SHADER, `#version 300 es
layout(location=0) in vec4 ab; uniform vec2 org, scr; uniform float zoom, thick; out float e;
void main(){ vec2 a = ab.xy * zoom, b = ab.zw * zoom, n = normalize(vec2(a.y - b.y, b.x - a.x)); e = float(gl_VertexID & 1) * 2. - 1.;
 vec2 p = org + (gl_VertexID > 1 ? b : a) + n * e * thick; gl_Position = vec4(p / scr * 2. - 1., 0, 1); gl_Position.y *= -1.; }`))
gl.attachShader(wp, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision mediump float; uniform vec4 tone; in float e; out vec4 o; void main(){ float a = (1. - smoothstep(.4, 1., abs(e))) * tone.a; o = vec4(tone.rgb * a, a); }`))
gl.linkProgram(wp); const wu = Object.fromEntries(['org', 'scr', 'zoom', 'thick', 'tone'].map(n => [n, gl.getUniformLocation(wp, n)]))
const STRIDE = 13, BYTES = 52
function mesh() { const vao = gl.createVertexArray(), b = gl.createBuffer(); return {vao, b, runs: []} }
function bindAt(m, first) {
  gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.b)
  const at = (i, n, off) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, BYTES, first * BYTES + off); gl.vertexAttribDivisor(i, 1) }
  at(0, 4, 0); at(1, 4, 16); at(2, 4, 32); at(3, 1, 48)
}
// a run = instances that together use at most UNITS textures. The page slot is packed as page + edge * 32
// ---- textures, loaded when first seen ----
const tex = new Map()
// sprite sheets load at half size first (a quarter of the memory); full size only when zoomed in close
const uploads = []; let decoding = 0; const waiting = []
function next() { while (decoding < 6 && waiting.length) { decoding++; waiting.shift()().finally(() => { decoding--; next() }) } }
function sheet(p, close) {
  const url = pageUrl(p), half = texture(url.replace('.webp', 'h.webp'), 3)
  if (!close) return half
  const full = texture(url, 3); return full.ready ? full : half
}
function texture(url, mip) {
  let t = tex.get(url)
  if (!t) {
    tex.set(url, t = {ready: false, used: 0})
    const opt = {premultiplyAlpha: 'premultiply'}
    waiting.push(() => fetch(url).then(r => { if (!r.ok) throw r.status; return r.blob() }).then(b => createImageBitmap(b, opt)).then(b => { uploads.push(() => {
      t.o = gl.createTexture(); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t.o)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b); b.close()
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, mip); gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      t.ready = true
    }) }).catch(() => { setTimeout(() => tex.delete(url), 3000) })); next()
  }
  t.used = performance.now(); return t
}
const ITEMS = S.tilePages + S.pages
const pageUrl = p => p >= ITEMS ? `${SPRITES}i${p - ITEMS}.webp` : p < S.tilePages ? `${SPRITES}t${p}.webp` : `${SPRITES}e${p - S.tilePages}.webp`

class List {   // grows a flat instance array
  constructor(n = 256) { this.a = new Float32Array(n * STRIDE); this.n = 0; this.p = [] }
  add(x, y, w, h, u, v, uw, vh, r, g, b, a, page, edge = 0) {
    if ((this.n + 1) * STRIDE > this.a.length) { const o = this.a; this.a = new Float32Array(o.length * 2); this.a.set(o) }
    const o = this.a; let i = this.n * STRIDE
    o[i++] = x; o[i++] = y; o[i++] = w; o[i++] = h; o[i++] = u; o[i++] = v; o[i++] = uw; o[i++] = vh; o[i++] = r; o[i++] = g; o[i++] = b; o[i++] = a; o[i] = edge; this.p[this.n++] = page
  }
  clear() { this.n = 0; this.p.length = 0 }
}
function upload(m, l, usage) {   // splits into runs and writes slot numbers into the edge field
  m.runs = []; let run = null
  for (let i = 0; i < l.n; i++) {
    const p = l.p[i]; let slot = 31
    if (p >= 0) { slot = run ? run.pages.indexOf(p) : -1; if (slot < 0) { if (!run || run.pages.length >= UNITS) m.runs.push(run = {first: i, n: 0, pages: []}); slot = run.pages.push(p) - 1 } }
    else if (!run) m.runs.push(run = {first: i, n: 0, pages: []})
    l.a[i * STRIDE + 12] = slot + 32 * l.a[i * STRIDE + 12]; run.n++
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, m.b); gl.bufferData(gl.ARRAY_BUFFER, l.a.subarray(0, l.n * STRIDE), usage)
}
let closeUp = false, lacking = false
function draw(m, ox, oy) {
  if (!m.runs.length) return
  gl.uniform2f(u.org, ox, oy); gl.uniform1f(u.tex, S.page)
  for (const r of m.runs) {
    r.pages.forEach((p, i) => { gl.activeTexture(gl.TEXTURE0 + i); const t = sheet(p, closeUp); gl.bindTexture(gl.TEXTURE_2D, t.ready ? t.o : blank); if (!t.ready) lacking = true })
    bindAt(m, r.first); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.n)
  }
}
const blank = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, blank); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)

// ---- which picture an entity uses ----
const CURVE = {'1>0': 4, '0>1': 5, '3>0': 6, '0>3': 7, '2>1': 8, '1>2': 9, '2>3': 10, '3>2': 11}, STRAIGHT = [2, 0, 3, 1]
function keyOf(t, d, x, X, Y, v) {
  const q = (d >> 2) & 3
  switch (t) {
    case 'transport-belt': return x ? CURVE[`${(q + (x === 1 ? 3 : 1)) & 3}>${q}`] : STRAIGHT[q]
    case 'underground-belt': case 'loader': case 'loader-1x1': return `${x}.${q}`
    case 'linked-belt': return `0.${q}`
    case 'pipe': case 'infinity-pipe': case 'heat-pipe': return x
    case 'wall': return x & 14
    case 'cliff': return x
    case 'electric-pole': return (d >> 1) & 3
    case 'rail-signal': case 'rail-chain-signal': return d
    case 'rail-support': return (d >> 1) & 7
    case 'resource': { const f = Math.max(1, x / 400), st = Math.max(0, 7 - Math.floor(Math.log2(f) * 1.4)), h = hash(X, Y) % 8; return `${st}.${h}` in v ? `${st}.${h}` : `0.${h}` in v ? `0.${h}` : '0.0' }
    case 'tree': case 'plant': case 'simple-entity': case 'simple-entity-with-owner': case 'simple-entity-with-force': { const n = Object.keys(v).length; return mod(((x || 1) % 100) - 1, n) }
  }
  return q
}
const get = (e, k) => { let p = e.v[k]; if (typeof p === 'string') p = e.v[p]; return p }
const owners = new Map(), ORANGE = [.87, .5, .13]
const T0 = S.tilePages, L = {belt: 11, decal: 0, dec: 1, ore: 2, railA: 3, railB: 4, railC: 5, shadow: 6, low: 6.5, flat: 7, obj: 8, gun: 8.5, top: 9, ghost: 9.5, up: 10}
const put = (l, p, x, y, a = 1, c = [1, 1, 1]) => l.add(x + p[5], y + p[6], p[7], p[8], p[1], p[2], p[3], p[4], c[0], c[1], c[2], a, p[0] + T0)

// ---- chunks ----
let surf = 1, index = new Map(), chunks = new Map(), regions = new Map(), loading = 0
const K = (x, y) => x + ',' + y
// Rule: everything discovered on the open planet is loaded and stays loaded, whatever the zoom.
// Only small touch screens let go of far away parts, their browsers would crash otherwise.
const KEEP = matchMedia('(pointer: coarse) and (max-width: 900px)').matches ? 900 : 20000
let deadline = 0    // unpacking stops here in each frame, so loading never makes the page stutter
function unpack(c, d, rev) {
  const g = new Array(1024); let i = 0
  for (let j = 0; j < d.t.length; j += 2) g.fill(d.n[d.t[j]], i, i += d.t[j + 1])
  c.g = g; c.d = d; c.rev = rev; c.at = performance.now(); c.stale = c.old = true
  for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const o = chunks.get(K(c.cx + a, c.cy + b)); if (o?.g) o.stale = true }
}
function want(cx, cy, limit = 32) {
  const k = K(cx, cy), rev = index.get(k); if (rev === undefined) return null
  let c = chunks.get(k)
  if (!c) chunks.set(k, c = {cx, cy, rev: -1})
  c.used = performance.now()
  if (c.raw && c.used < deadline) { unpack(c, JSON.parse(c.raw), c.next); c.raw = null }
  if (!c.raw && c.rev !== rev && !c.busy && !(c.hold > c.used) && loading < limit) {
    c.busy = true; loading++; const sf = surf
    fetch(`/chunk/${sf}/${cx}/${cy}?v=${rev}`).then(r => { if (!r.ok) throw 0; return r.json() }).then(d => { if (sf === surf) unpack(c, d, rev) }).catch(() => { c.hold = performance.now() + 3000 }).finally(() => { c.busy = false; loading-- })
  }
  return c.g ? c : null
}
// a whole area in one request, much faster than chunk by chunk
let packs = 0
function pack(rx, ry, r) {
  packs++; r.busy = true; const sf = surf
  fetch(`/area/${sf}/${rx}/${ry}`).then(q => { if (!q.ok) throw 0; return q.text() }).then(t => {
    if (sf !== surf) return
    for (const line of t.split('\n')) {
      if (!line) continue; const a = line.indexOf(' '), b = line.indexOf(' ', a + 1), d = line.indexOf(' ', b + 1), cx = +line.slice(0, a), cy = +line.slice(a + 1, b), k = K(cx, cy)
      let c = chunks.get(k); if (!c) chunks.set(k, c = {cx, cy, rev: -1}); if (c.rev === -1 && !c.busy) { c.raw = line.slice(d + 1); c.next = +line.slice(b + 1, d) } c.used = performance.now()
    }
  }).catch(() => { r.hold = performance.now() + 3000 }).finally(() => { packs--; r.busy = false })
}
const N8 = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]]
const VOID = 'empty-space'
function ground(c) {
  const l = new List(1400), at = (x, y) => { const o = x >= 0 && y >= 0 && x < 32 && y < 32 ? c : chunks.get(K(c.cx + (x >> 5), c.cy + (y >> 5))); return o?.g?.[(y & 31) * 32 + (x & 31)] }
  const quad = (n, x, y, e) => {
    const t = S.tiles[n], s = t?.s, wx = c.cx * 32 + x, wy = c.cy * 32 + y
    if (!s) return l.add(x, y, 1, 1, 0, 0, 0, 0, ...(t?.c ?? [0, 0, 0]).map(v => v / 255), 1, -1, e)
    const vx = s[3] ? mod(wx, s[4]) : hash(wx, wy) % s[4], vy = s[3] ? mod(wy, s[5]) : 0
    l.add(x, y, 1, 1, s[1] + vx * 64, s[2] + vy * 64, 64, 64, 1, 1, 1, 1, s[0], e)
  }
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {      // the hull below the lower edge of a platform; space itself stays clear
    const u = at(x, y) === VOID && S.tiles[at(x, y - 1)]?.u; if (u) l.add(x, y, 1, u[4] / 64, u[1] + hash(c.cx * 32 + x, c.cy * 32 + y) % u[3] * 64, u[2], 64, u[4], 1, 1, 1, 1, u[0], 0)
  }
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const n = at(x, y); if (n !== VOID) quad(n, x, y, 0) }
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const n = at(x, y), t = S.tiles[n]; if (!t?.s || t.h) continue
    const near = N8.map(([a, b]) => at(x + a, y + b)); let over = []
    near.forEach((m, i) => { const o = S.tiles[m]; if (m && m !== n && o?.s && !o.h && o.l > t.l && !(i > 3 && (near[[0, 1, 2, 3][i - 4]] === m || near[[1, 2, 3, 0][i - 4]] === m))) over.push([o.l, m, i + 1]) })
    over.sort((a, b) => a[0] - b[0]).forEach(o => quad(o[1], x, y, o[2]))
  }
  c.ground ??= mesh(); upload(c.ground, l, gl.STATIC_DRAW)
}
const grids = new Map()      // power wires, a layer of their own above the map at every zoom
function things(c) {
  c.old = c.tint = false; if (!c.d) return
  const ls = {}, guns = c.guns = [], tanks = c.tanks = [], on = k => ls[k] ??= new List(64), ox = c.cx * 32, oy = c.cy * 32; 
  const es = (Array.isArray(c.d.e) ? c.d.e : []).map(e => ({n: c.d.n[e[0]], x: e[1], y: e[2], d: e[3], v: e[4], g: e[5], p: e[6]})).sort((a, b) => a.y - b.y || a.x - b.x)
  for (const e of es) {
    const s = S.ents[e.n], x = e.x - ox, y = e.y - oy
    if (!s) continue   // helper objects without a picture
    const t = s.t
    if (t === 'transport-belt' && !e.g) { const k = keyOf(t, e.d, e.v), p = get(s, k + '.0'); if (p?.b) put(on(L.belt), p.b, x, y); continue }
    if (!e.g && t.includes('rail') && !t.includes('signal') && t !== 'rail-support' && t !== 'rail-ramp') {
      const up = t.startsWith('elevated')
      for (const [q, z] of [['a', L.railA], ['b', L.railB], ['c', L.railC]]) { const p = get(s, (e.d & 14) + q); if (p?.b) put(on(up ? L.up : z), p.b, x, y) }
      continue
    }
    if (s.v.h0) {      // the gun sits on its own layer, so it can turn while it aims
      const q = (e.d >> 2) & 3, a = get(s, 'b' + q), b = get(s, 'i' + q), dye = e.p < 0 ? c.d.c[-e.p - 1] : (e.p && owners.get(e.p)) || (s.c ?? owners.get(0) ?? ORANGE); if (e.p >= 0) c.tint = true; if (e.g) { const p = get(s, q); if (p?.b) put(on(L.ghost), p.b, x, y, .45, [.55, .8, 1]); continue }
      for (const p of [a, b]) if (p?.s) put(on(L.shadow), p.s, x, y, .5)
      if (a?.b) put(on(L.obj), a.b, x, y); if (a?.m) put(on(L.obj), a.m, x, y, 1, dye); if (b?.b) put(on(L.gun), b.b, x, y); if (b?.m) put(on(L.gun), b.m, x, y, 1, dye); guns.push([e.x, e.y, s, q, dye]); continue
    }
    if (t === 'storage-tank' && !e.g && s.w) tanks.push([e.x, e.y, s])
    const k = keyOf(t, e.d, e.v, e.x, e.y, s.v), p = get(s, k) ?? get(s, 0) ?? get(s, Object.keys(s.v)[0]); if (!p) continue
    if (e.g) { if (p.b) put(on(L.ghost), p.b, x, y, .45, [.55, .8, 1]); continue }     // a blueprint that is not built yet
    if (p.s) put(on(t === 'pipe' ? L.low : L.shadow), p.s, x, y, .5)      // a pipe hides its own shadow
    if (p.b) put(on(t === 'resource' ? L.ore : t === 'pipe' || t === 'heat-pipe' ? L.flat : L.obj), p.b, x, y)
    if (p.m && !s.cs && e.p >= 0) c.tint = true       // wears a player's colour
    if (p.m) put(on(L.obj), p.m, x, y, 1, s.cs ? s.cs[Math.floor((e.v || 0) / 100) % s.cs.length] ?? s.cs[0] : e.p < 0 ? c.d.c[-e.p - 1] : (e.p && owners.get(e.p)) || (s.c ?? owners.get(0) ?? ORANGE))
    if (t === 'inserter') { const a = get(s, k + 't'); if (a?.b) put(on(L.top), a.b, x, y) }
  }
  c.poles = es.filter(e => !e.g && S.ents[e.n]?.t === 'electric-pole').map(e => [e.x, e.y])
  const D = arr(c.d.d); for (let i = 0; i < D.length; i += 4) {
    const s = S.ents[c.d.n[D[i]]]; if (!s) continue; const n = Object.keys(s.v).length, X = D[i + 1], Y = D[i + 2]
    for (let j = 0; j < Math.min(D[i + 3], 6); j++) { const h = hash(X * 9 + j, Y), p = get(s, h % n); if (!p) continue; const x = X - ox + ((h >> 8) & 255) / 255, y = Y - oy + ((h >> 16) & 255) / 255; if (p.s) put(on(L.dec), p.s, x, y, .5); if (p.b) put(on(s.flat ? L.decal : L.dec), p.b, x, y) }
  }
  const w = arr(c.d.w), v = []; for (let i = 0; i < w.length; i += 8) {
    const end = (x, y, n, d) => { const a = S.ents[c.d.n[n]]?.wp, o = a?.[((d >> 1) & 3) % a.length] ?? [0, -2]; return [x + o[0] - ox, y + o[1] - oy] }
    const a = end(...w.slice(i, i + 4)), b = end(...w.slice(i + 4, i + 8)), sag = Math.hypot(a[0] - b[0], a[1] - b[1]) * .07, N = 10; let q = a
    for (let j = 1; j <= N; j++) { const f = j / N, r = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + sag * 4 * f * (1 - f)]; v.push(...q, ...r); q = r }
  }
  const gk = K(c.cx, c.cy); c.wire = grids.get(gk); if (!c.wire) grids.set(gk, c.wire = {b: gl.createBuffer(), vao: gl.createVertexArray(), x: ox, y: oy}); c.wire.n = v.length / 4; gl.bindVertexArray(c.wire.vao); gl.bindBuffer(gl.ARRAY_BUFFER, c.wire.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(0, 1)
  c.m ??= {}
  for (const k in c.m) if (!ls[k]) c.m[k].runs = []
  for (const k in ls) upload(c.m[k] ??= mesh(), ls[k], gl.STATIC_DRAW)
  c.alt = plan(c); c.win = null; c.d = null      // it is all on the graphics card now
}
function drop(c) { for (const m of [c.ground, ...Object.values(c.m ?? {})]) if (m) { gl.deleteBuffer(m.b); gl.deleteVertexArray(m.vao) } }

// ---- camera ----
const cam = {x: 0, y: 0, z: 2, tz: 2, vx: 0, vy: 0, ax: 0, ay: 0}; let follow = null, W = 0, H = 0, R = 1
const saved = location.hash.slice(1).split('/'); if (saved.length === 4 && saved.every(v => isFinite(v))) { surf = +saved[0]; cam.x = +saved[1]; cam.y = +saved[2]; cam.z = cam.tz = +saved[3] }
const clampZ = z => Math.min(128, Math.max(.06, z))
const pts = new Map(); let pinch = 0, moved = 0, lastMove = 0
cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); cam.vx = cam.vy = 0; pinch = 0; moved = 0; cv.classList.add('drag') }
cv.onpointermove = e => {
  const p = pts.get(e.pointerId); if (!p) return
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy); const now = performance.now()
  if (moved > 4) { setFollow(null); X?.free() }
  if (pts.size === 1) { cam.x -= dx / cam.z; cam.y -= dy / cam.z; const dt = Math.max(8, now - lastMove); cam.vx = -dx / dt; cam.vy = -dy / dt }
  else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) { zoomAt(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); cam.z = cam.tz } pinch = d; cam.x -= dx / 2 / cam.z; cam.y -= dy / 2 / cam.z }
  lastMove = now
}
cv.onpointerup = cv.onpointercancel = e => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) cv.classList.remove('drag'); if (e.type === 'pointerup' && moved < 5 && !pts.size) tap(e.clientX, e.clientY); if (performance.now() - lastMove > 60) cam.vx = cam.vy = 0 }
function zoomAt(f, x, y) { cam.tz = clampZ(cam.tz * f); cam.ax = x - innerWidth / 2; cam.ay = y - innerHeight / 2 }
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0016)), e.clientX, e.clientY) }, {passive: false})
const keys = new Set(); onkeydown = e => { keys.add(e.key.toLowerCase()); if (e.key === '+' || e.key === '=') zoomAt(1.5, innerWidth / 2, innerHeight / 2); if (e.key === '-') zoomAt(1 / 1.5, innerWidth / 2, innerHeight / 2) }; onkeyup = e => keys.delete(e.key.toLowerCase()); onblur = () => keys.clear()

// ---- live things: drawn a moment behind so movement is smooth ----
const snaps = []; let DELAY = 400, gap = 230
let state = {players: [], trains: [], cars: []}
const arr = v => Array.isArray(v) ? v : []
function live() {
  const t = performance.now() - DELAY; while (snaps.length > 2 && snaps[1].at <= t) snaps.shift()
  const [a, b] = snaps; if (!a) return state; if (!b) return a
  const f = Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at)))
  const mix = (A, B, id) => { const m = new Map(A.map(o => [o[id], o])); return B.map(o => { const p = m.get(o[id]); if (!p || p.s !== o.s || Math.hypot(p.x - o.x, p.y - o.y) > 60) return o
    let r = o.o; if (o.o !== undefined) { let d = o.o - p.o; d -= Math.round(d); r = mod(p.o + d * f, 1) }
    return {...o, x: p.x + (o.x - p.x) * f, y: p.y + (o.y - p.y) * f, o: r, move: Math.hypot(o.x - p.x, o.y - p.y) > .05} }) }
  return {tick: a.tick + (b.tick - a.tick) * f, players: mix(a.players, b.players, 'id'), trains: mix(a.trains, b.trains, 'u'), cars: mix(a.cars, b.cars, 'u')}
}
const herd = []   // enemies and robots near the screen
function movers() {
  const t = performance.now() - 420; while (herd.length > 2 && herd[1].at <= t) herd.shift()
  const [a, b] = herd; if (!a || performance.now() - herd.at(-1).at > 4000) return []; if (!b) return [...a.m.values()]
  const f = Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at)))
  return [...b.m.values()].map(o => { const p = a.m.get(o[0]); return p && o[0] && Math.hypot(p[2] - o[2], p[3] - o[3]) < 40 ? [o[0], o[1], p[2] + (o[2] - p[2]) * f, p[3] + (o[3] - p[3]) * f, o[4], Math.hypot(p[2] - o[2], p[3] - o[3]) > .05] : o })
}
// ---- alt mode, like the Alt key in the game: recipes, contents, filters and modules ----
let extras = true      // the server can switch this off with EXTRAS=off
let altOn = localStorage.alt === '1'; const alts = new Map(), ab = $('#alt')
function setAlt(v) { altOn = v; localStorage.alt = v ? '1' : '0'; ab.setAttribute('aria-pressed', v) }
// switched on at a distance where it shows nothing: say so for a moment
const hint = (e, t) => { e.dataset.far = t; e.classList.add('hint'); clearTimeout(e.t); e.t = setTimeout(() => e.classList.remove('hint'), 2500) }
ab.onclick = () => { setAlt(!altOn); hint(ab, 'Zoom in to see it') }; setAlt(altOn)
// the game's own map view: one flat colour per tile once zoomed out. Off unless somebody wants it
const FLATZ = 6, fb = $('#flat'); let flatOn = localStorage.flat === '1'
function setFlat(v) { flatOn = v; localStorage.flat = v ? '1' : '0'; fb.setAttribute('aria-pressed', v) }
fb.onclick = () => { setFlat(!flatOn); hint(fb, 'Zoom out to see it') }; setFlat(flatOn)
// Alt alone switches it. Alt+Tab and other shortcuts do not, so it counts when the key is let go
let alone = false
addEventListener('keydown', e => { if (e.key !== 'Alt') alone = false; else { e.preventDefault(); if (!e.repeat) alone = true } })
addEventListener('keyup', e => { if (e.key === 'Alt') { e.preventDefault(); if (alone && extras) ab.click(); alone = false } })
addEventListener('blur', () => alone = false); addEventListener('pointerdown', () => alone = false)
const ALTZ = 6, altSeen = () => altOn && extras && cam.z >= ALTZ      // further out the icons would be specks
// What a chunk's buildings mean for alt mode, worked out once: what stands where, pipe shapes, and arrows that never change
const TURN = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]], COMB = {'arithmetic-combinator': 1, 'decider-combinator': 1, 'selector-combinator': 1}
function plan(c) {
  const o = {at: new Map(), pipe: new Map(), arrows: []}, d = c.d
  for (const [i, x, y, r, m] of Array.isArray(d.e) ? d.e : []) {
    const n = d.n[i], e = S.ents[n], q = (r >> 2) & 3, [A, B, C, D] = TURN[q]; o.at.set(K(x, y), [n, q])
    if (e?.t === 'pipe' || e?.t === 'infinity-pipe') o.pipe.set(K(Math.floor(x), Math.floor(y)), m)
    else if (e?.a?.o) { const [X, Y] = e.a.o, side = Math.abs(X) > Math.abs(Y) ? [Math.sign(X), 0] : [0, Math.sign(Y)], u = X - side[0] * .33, v = Y - side[1] * .33; o.arrows.push([x + A * u + B * v, y + C * u + D * v, `>${(q + (side[1] < 0 ? 0 : side[0] > 0 ? 1 : side[1] > 0 ? 2 : 3)) & 3}`]) }
    else if (COMB[e?.t]) for (const v of [-.75, .75]) o.arrows.push([x + B * v, y + D * v, `>${q}`])
  }
  return o
}
const planAt = (x, y) => chunks.get(K(Math.floor(x / 32), Math.floor(y / 32)))?.alt
// The game marks every bend, end and junction of a pipe, and every second straight piece that has straight pieces on both sides
const shape = (x, y) => planAt(x, y)?.pipe.get(K(x, y)), straight = m => m === 5 || m === 10
function dropAt(x, y, m) {
  if (!straight(m)) return true; if ((x + y) & 1) return false
  return m === 5 ? straight(shape(x, y - 1)) && straight(shape(x, y + 1)) : straight(shape(x - 1, y)) && straight(shape(x + 1, y))
}
const ICON = .94, INV = {crafter: '4', lab: '3', packs: '2', beacon: '1', drill: '2'}
function overlay(l, bx, by, X0, Y0, X1, Y1, trains) {
  const pic = (n, x, y, z, g = 1, a = 1) => { const s = S.items['d:' + n] ?? S.items[n]; if (s) l.add(x - z / 2, y - z / 2, z, z, s[1], s[2], 64, 64, g, g, g, a, s[0] + ITEMS) }
  const icon = (n, x, y, z) => { z *= ICON; if (z * cam.z > 9) { const o = Math.max(.03, z * .04); for (const [a, b] of [[-o, 0], [o, 0], [0, -o], [0, o]]) pic(n, x + a, y + b, z, 0, .5) } pic(n, x, y, z) }      // a thin dark edge, so it stands out on anything
  const many = (n, x, y, m) => { if (n.length === 1) return icon(n[0], x, y, m[0]); const w = m[1] / 2; n.forEach((q, i) => icon(q, x + (i % 2 - .5) * w, y + (n.length > 2 ? ((i >> 1) - .5) * w : 0), w)) }
  const rows = (n, x, y, g, w) => {     // icons in the order of their slots, empty ones leave a gap
    const [z, sep, sx, sy, max, up] = g, W = Math.min(n.length, max || w), last = n.findLastIndex(q => q), H = Math.floor(last / W) + 1, k = z * sep
    n.forEach((q, i) => { if (q) icon(q, x + sx + (i % W - (W - 1) / 2) * k, y + sy + (H > 1 ? up * (H - 1) : 0) + Math.floor(i / W) * k, z) })
  }
  for (let cy = Math.floor(Y0 / 32); cy <= Math.floor(Y1 / 32); cy++) for (let cx = Math.floor(X0 / 32); cx <= Math.floor(X1 / 32); cx++) for (const [x, y, n] of chunks.get(K(cx, cy))?.alt?.arrows ?? []) pic(n, x - bx, y - by, 1)
  for (const es of looks.values()) {
    const [cx, cy] = es.at; if (cx * 16 > X1 + 1 || cx * 16 + 16 < X0 - 1 || cy * 16 > Y1 + 1 || cy * 16 + 16 < Y0 - 1) continue
    for (const e of es) if (e[2] === 5) {
      const [x, y, , f, ...n] = e, now = performance.now(); if (!e.drops || now > e.until) { e.until = now + 2000; e.drops = []; for (const i of n) { const u = x + i % 16, v = y + (i >> 4), m = shape(u, v); if (m !== undefined && dropAt(u, v, m)) e.drops.push([u + .5, v + .5]) } }
      for (const [u, v] of e.drops) icon(f, u - bx, v - by, .5)
    }
  }
  const wagons = new Map()
  for (const es of alts.values()) {
    const [cx, cy] = es.at; for (const e of es) if (e[2] === 7) wagons.set(e[0], e)
    if (cx * 16 > X1 + 5 || cx * 16 + 16 < X0 - 5 || cy * 16 > Y1 + 5 || cy * 16 + 16 < Y0 - 5) continue
    for (const e of es) {
      const [x, y, kind, ...n] = e, X = x - bx, Y = y - by; if (kind === 7) continue
      if (kind === 4) { for (let i = 0; i < n.length; i += 5) { const [f, u, v, d, way] = n.slice(i, i + 5), k = way ? .45 : .55, dx = [0, 1, 0, -1][d], dy = [-1, 0, 1, 0][d]; if (f) icon(f, u - bx, v - by, .5); pic(way === 2 ? `=${d}` : `~${way ? d : (d + 2) & 3}`, u - bx + dx * k, v - by + dy * k, 1) } continue }
      const [name, q] = planAt(x, y)?.at.get(K(x, y)) ?? [], b = S.ents[name], a = b?.a ?? {}, m = a.m ?? [1, 1, 0, 0]
      if (!b) continue
      if (kind === 6) {
        const [A, B, C, D] = TURN[q], one = b.t === 'lane-splitter' ? .25 : .5, put = (n, u, v, z) => z ? icon(n, X + A * u + B * v, Y + C * u + D * v, z) : pic(n, X + A * u + B * v, Y + C * u + D * v, 1), side = s => s === 'left' ? -one : one
        if (n[1] !== 'none') put(`>${q}`, side(n[1]), .26); if (n[2] !== 'none') n[0] ? put(n[0], side(n[2]), 0, m[0]) : put(`>${q}`, side(n[2]), -.26); else if (n[0]) put(n[0], 0, 0, m[0])
      } else if (kind === 3) rows(n, X, Y, a.i?.[b.t === 'lab' ? INV.lab : b.t === 'beacon' ? INV.beacon : b.t === 'mining-drill' ? INV.drill : INV.crafter] ?? [.5, 1.1, 0, .7, 0, -.1], a.w ?? 4)
      else if (kind === 8) rows(n, X, Y, a.i?.[INV.packs] ?? [.5, 1.1, 0, 0, 0, -.1], a.w ?? 4)
      else if (!a.h || kind) many(n, X + m[2], Y + m[3], m)
    }
  }
  if (wagons.size) for (const v of trains) { const e = v.s === surf && wagons.get(v.u), m = S.ents[v.n]?.a?.m ?? [1, 1, 0, 0]; if (e) many(e.slice(3), v.x - bx + m[2], v.y - by + m[3], m) }
}
// ---- what is inside: fluid behind the windows of pipes and tanks, the screens of combinators ----
const looks = new Map(), fluidAt = (u, v) => looks.get(K(u >> 4, v >> 4))?.fl.get((u & 15) + 16 * (v & 15))
function look(x, y, l) { l.at = [x, y]; l.fl = new Map(); l.tank = new Map(); for (const e of l) if (e[2] === 5) for (const i of e.slice(4)) l.fl.set(i, e[3].slice(2)); else if (e[2] === 9) l.tank.set(K(e[0], e[1]), e); looks.set(K(x, y), l) }
function plumbing(l, vis, bx, by, now) {
  const flow = (f, x, y, w, h, s) => {      // the still colour, with the moving streaks over it
    const [a, b] = S.fluids[f] ?? [[.5, .5, .5], [.6, .6, .6]]; l.add(x, y, w, h, 0, 0, 0, 0, ...a.map(v => Math.min(1, v * 1.5)), 1, -1); const q = s && get(s, 'fl')?.b; if (!q) return
    const u = Math.min(q[3], w * 64), at = (now * .02) % Math.max(1, q[3] - u); l.add(x, y, w, h, q[1] + at, q[2], u, q[4], ...b, .75, q[0] + T0) }
  for (const c of vis) {
    if (!c.alt) continue
    if (!c.win && settled(c)) { c.win = []; for (const [k, m] of c.alt.pipe) if (straight(m)) { const [u, v] = k.split(',').map(Number); if (!dropAt(u, v, m)) c.win.push([u, v, m, S.ents[c.alt.at.get(K(u + .5, v + .5))?.[0]]]) } }
    for (const [u, v, m, s] of c.win ?? []) {
      const w = s && get(s, 'w' + m)?.b, g = s && get(s, 'g' + m)?.b, r = s?.w?.[m === 5 ? 0 : 1]; if (!w || !r) continue; const x = u + .5 - bx, y = v + .5 - by, f = fluidAt(u, v)
      if (g) put(l, g, x, y); if (f) flow(f, x + r[0], y + r[1], r[2] - r[0], r[3] - r[1], s); put(l, w, x, y)
    }
    for (const [x, y, s] of c.tanks ?? []) {
      const r = s.w[0], g = get(s, 'g')?.b, X = x - bx + r[0], Y = y - by + r[1], w = r[2] - r[0], h = r[3] - r[1]; if (g) l.add(X - .05, Y - .1, w + .1, h + .2, g[1], g[2], g[3], g[4], 1, 1, 1, 1, g[0] + T0); else continue
      const t = looks.get(K(Math.floor(x / 16), Math.floor(y / 16)))?.tank.get(K(x, y)); if (t) { const k = Math.min(1, t[4]); flow(t[3], X, Y + h * (1 - k), w, h * k) }
    }
  }
}
function screens(l, bx, by, X0, Y0, X1, Y1) {
  for (const es of looks.values()) { const [cx, cy] = es.at; if (cx * 16 > X1 || cx * 16 + 16 < X0 || cy * 16 > Y1 || cy * 16 + 16 < Y0) continue
    for (const e of es) if (e[2] === 10) { const [n, q] = planAt(e[0], e[1])?.at.get(K(e[0], e[1])) ?? [], p = S.ents[n] && get(S.ents[n], `y${e[3]}.${q}`); if (p?.b) put(l, p.b, e[0] - bx, e[1] - by) } }
}
// ---- red and green circuit wires, read square by square like alt mode ----
const circuits = new Map()
function tieAt(x, y, n, d, side) { const e = S.ents[n], l = e?.cw?.[side] ?? e?.cw?.[0]; if (!l?.length) return [x, y, x, y]; const p = l[(e.t === 'electric-pole' ? (d >> 1) & 3 : e.t.startsWith('rail') ? d : (d >> 2) & 3) % l.length]; return [x + p[0], y + p[1], x + p[2], y + p[3]] }
function knit(x, y, l) {
  const k = K(x, y), old = circuits.get(k), sig = JSON.stringify(l); if (old?.sig === sig) return; const v = [[], []]
  for (const q of l) { const i = q[10] - 1, a = tieAt(...q.slice(0, 5)).slice(i * 2, i * 2 + 2), b = tieAt(...q.slice(5, 10)).slice(i * 2, i * 2 + 2), sag = Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1]) * .08), N = 10; let o = [a[0] - x * 16, a[1] - y * 16]
    for (let j = 1; j <= N; j++) { const f = j / N, r = [a[0] + (b[0] - a[0]) * f - x * 16, a[1] + (b[1] - a[1]) * f + sag * 4 * f * (1 - f) - y * 16]; v[i].push(...o, ...r); o = r } }
  const c = old ?? {at: [x, y], m: [0, 1].map(() => ({vao: gl.createVertexArray(), b: gl.createBuffer(), n: 0}))}; c.sig = sig; c.ends = new Set(l.flatMap(q => [K(q[0], q[1]), K(q[5], q[6])])); v.forEach((q, i) => fillLines(c.m[i], q)); circuits.set(k, c)
}
function fillLines(m, seg, usage = gl.STATIC_DRAW) { m.n = seg.length / 4; gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(seg), usage); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(0, 1) }
function strokes(Z, list) {      // [mesh, x, y, colour, half width in pixels]
  if (!list.length) return; gl.useProgram(wp); gl.uniform2f(wu.scr, W, H); gl.uniform1f(wu.zoom, Z)
  for (const [m, x, y, tone, thick] of list) if (m.n) { gl.uniform4f(wu.tone, ...tone); gl.uniform1f(wu.thick, thick); gl.uniform2f(wu.org, x, y); gl.bindVertexArray(m.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, m.n) }
  gl.useProgram(prog)
}
const tied = (x, y) => [...circuits.values()].some(c => c.ends.has(K(x, y)))
// ---- turrets that aim and the arms of agricultural towers ----
const aims = new Map(), cranes = new Map(), rope = {vao: gl.createVertexArray(), b: gl.createBuffer(), n: 0}, TILT = Math.SQRT1_2; let beams = []
function turn(m) {
  const t = performance.now(); for (const [x, y, o] of arr(m.a)) { const q = aims.get(K(x, y)); if (q) { q.to = o; q.at = t } else aims.set(K(x, y), {o, to: o, at: t}) }
  for (const [x, y, a, b, z] of arr(m.k)) { const k = K(x, y), q = cranes.get(k); if (q) { q.to = [a, b, z]; q.at = t } else cranes.set(k, {x, y, p: [a, b, z], to: [a, b, z], at: t}) }
}
function guns(l, vis, bx, by, dt) {
  const t = performance.now(); for (const [k, a] of aims) { if (t - a.at > 3000) { aims.delete(k); continue } let d = a.to - a.o; d -= Math.round(d); a.o = mod(a.o + d * (1 - Math.exp(-dt / 120)), 1) }
  for (const c of vis) { c.aim = aims.size > 0 && !!c.guns?.some(g => aims.has(K(g[0], g[1]))); if (c.aim) for (const [x, y, s, q, dye] of c.guns) { const a = aims.get(K(x, y)), p = get(s, a ? 'h' + Math.round(a.o * 32) % 32 : 'i' + q); if (p?.b) put(l, p.b, x - bx, y - by); if (p?.m) put(l, p.m, x - bx, y - by, 1, dye) } }
}
function arms(l, bx, by, dt) {
  const t = performance.now(), seg = []; beams = []; for (const [k, c] of cranes) {
    if (t - c.at > 5000) { cranes.delete(k); continue } const f = 1 - Math.exp(-dt / 250); c.p = c.p.map((v, i) => v + (c.to[i] - v) * f)
    const n = planAt(c.x, c.y)?.at.get(K(c.x, c.y))?.[0], s = S.ents[n]; if (!s?.co) continue
    // the game looks at its 3D parts from half way up: depth and height are both shortened by the same amount
    const [a, b, z] = c.p, [ox, oy, oz] = s.co, x = c.x + ox - bx, y = c.y + oy - oz * TILT + .45 - by, X = a - bx, Y = -b * TILT - by, top = Y - (oz + 1.5) * TILT, mx = x + (X - x) * .45, my = y + (top - y) * .45 - .75
    const o = mod(Math.atan2(X - x, -(top + 1.5 * TILT - y)) / 2 / Math.PI, 1), hub = get(s, 'c' + Math.round(o * 32) % 32)?.b, claw = get(s, 'cg')?.b, part = q => get(s, q + Math.round(o * 16) % 16)?.b
    beams.push([part('m'), x, y - .2, mx, my], [part('o'), mx, my, X, top]); seg.push(X, top, X, Y - (z + .4) * TILT); if (hub) put(l, hub, x, y); if (claw) put(l, claw, X, Y - z * TILT)
  } fillLines(rope, seg, gl.STREAM_DRAW)
}
// ---- space around a platform: stars, and the planet it is parked at. The planet has a fixed place and size, like in the game ----
const SKY = {x: -75, y: 20, r: 45}, sp = gl.createProgram(); gl.attachShader(sp, sh(gl.VERTEX_SHADER, `#version 300 es
void main(){ gl_Position = vec4(float(gl_VertexID & 1) * 4. - 1., float(gl_VertexID >> 1) * 4. - 1., 0, 1); }`))
gl.attachShader(sp, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform vec2 scr, eye; uniform vec3 ball; uniform float px, spin, drift, lod; uniform ivec3 has; uniform sampler2D ground, cloud, glow; out vec4 o;
float h(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f *= f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.), f.x), f.y); }
float cloudy(vec2 p){ return n(p) * .5 + n(p * 2.1 + 7.) * .3 + n(p * 4.3 + 19.) * .2; }
vec2 onto(vec3 q, float turn){ return vec2(fract(.5 + atan(q.x, q.z) / 6.2831853 + turn), .5 - asin(clamp(q.y, -1., 1.)) / 3.1415927); }
void main(){
 vec2 p = vec2(gl_FragCoord.x, scr.y - gl_FragCoord.y) / px; vec3 c = vec3(0);
 for(int i = 0; i < 3; i++){ float k = float(i), s = 40. + k * 26.; vec2 q = (p + eye * (.6 + k * .7) - vec2(0, drift * (.4 + k * .5)) + k * 977.) / s, a = floor(q); float r = h(a), b = h(a + 71.);
  if(r > .45){ vec2 at = vec2(h(a + 13.), h(a + 37.)) * .8 + .1; float d = length((fract(q) - at) * s), z = .8 + b * b * .7; c += mix(vec3(1, .86, .72), vec3(.75, .86, 1), h(a + 5.)) * smoothstep(z + .7, z - .5, d) * (.55 + .45 * b); } }
 vec2 f = (p + eye * .4) / 420.; float m = smoothstep(.35, .85, cloudy(f)); c += m * .085 * mix(vec3(.8, .85, .8), mix(vec3(1, .45, .4), vec3(.4, .6, 1), n(f * .7 + 40.)), .45);
 if(ball.z > 0.){ vec2 d = (p - ball.xy / px) / (ball.z / px); float r = length(d); vec3 sun = normalize(vec3(-.42, .23, .67));      // y points down, like on the map
  float side = clamp(dot(normalize(vec3(d, .25)), sun) * .9 + .35, 0., 1.);
  c += vec3(.8, .9, .92) * side * side * exp(-max(r - 1., 0.) * 30.) * .75;
  if(r < 1.){ vec3 v = vec3(d.x, -d.y, sqrt(1. - r * r)); float day = clamp(dot(vec3(d, v.z), sun) * 1.2 + .28, .06, 1.15);
   float a = -.52, b = -.06; v.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * v.xy; v.yz = mat2(cos(b), sin(b), -sin(b), cos(b)) * v.yz;
   vec3 g = textureLod(ground, onto(v, spin), lod).rgb; g = max(mix(vec3(dot(g, vec3(.33))), g, 1.25), 0.) * 1.65 * day; if(has.y > 0){ vec4 w = textureLod(cloud, onto(v, spin * 1.15), lod); g = mix(g, w.rgb / max(w.a, .01) * 1.9 * day, w.a * .85); }
   if(has.z > 0) g += textureLod(glow, onto(v, spin), lod - 1.).rgb * 2.2 * min(1., v.z * 2.5);
   float rim = pow(r, 7.); g = mix(g, vec3(.86, .93, .95) * side, rim * .55 * side); c = mix(c, g, smoothstep(1., 1. - 1.5 / (ball.z / px), r)); } }
 o = vec4(c, 1); }`)); gl.linkProgram(sp); if (!gl.getProgramParameter(sp, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(sp))
const su = Object.fromEntries(['scr', 'eye', 'ball', 'px', 'spin', 'drift', 'lod', 'has', 'ground', 'cloud', 'glow'].map(n => [n, gl.getUniformLocation(sp, n)])); let drifted = 0
function heavens(me, sx, sy, Z, dt) {
  gl.useProgram(sp); gl.bindVertexArray(none); const sky = me.at && X?.sky?.(me.at), pics = sky ? ['', sky.c && 'c', sky.l && 'l'].map(t => t === undefined ? null : texture(`${SPRITES}${sky.f}${t}.webp`, 11)) : [], r = SKY.r * Z, up = pics[0]?.ready
  if (me.to) drifted += dt * .02      // stars run past while it flies
  gl.uniform2f(su.scr, W, H); gl.uniform2f(su.eye, cam.x, cam.y); gl.uniform1f(su.px, R); gl.uniform1f(su.drift, drifted); gl.uniform3f(su.ball, sx(SKY.x), sy(SKY.y), up ? r : 0); gl.uniform1f(su.spin, performance.now() / 660000 % 1); gl.uniform1f(su.lod, Math.max(0, Math.log2(2048 / (Math.PI * 2 * r)))); gl.uniform3i(su.has, up ? 1 : 0, pics[1]?.ready ? 1 : 0, pics[2]?.ready ? 1 : 0)
  ;['ground', 'cloud', 'glow'].forEach((n, i) => { gl.uniform1i(su[n], i); if (pics[i]?.ready) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, pics[i].o); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT) } })
  gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0); gl.useProgram(prog)
}
// one picture laid along a line, for the arms; a shorter arm shows less of it
const bp = gl.createProgram(); gl.attachShader(bp, sh(gl.VERTEX_SHADER, `#version 300 es
uniform vec4 ab, uv; uniform vec2 scr; uniform float wide; out vec2 t; void main(){ vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1), d = normalize(ab.zw - ab.xy), n = vec2(-d.y, d.x);
 vec2 p = mix(ab.zw, ab.xy, k.y) + n * (k.x - .5) * wide; gl_Position = vec4(p / scr * 2. - 1., 0, 1); gl_Position.y *= -1.; t = uv.xy + k * uv.zw; }`))
gl.attachShader(bp, sh(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D s; in vec2 t; out vec4 o; void main(){ o = texture(s, t); }`)); gl.linkProgram(bp); const bu = Object.fromEntries(['ab', 'uv', 'scr', 'wide', 's'].map(n => [n, gl.getUniformLocation(bp, n)])), none = gl.createVertexArray()
function lay(Z, x, y) {
  if (!beams.length) return; gl.useProgram(bp); gl.bindVertexArray(none); gl.uniform2f(bu.scr, W, H); gl.uniform1i(bu.s, 0); gl.activeTexture(gl.TEXTURE0)
  for (const [p, a, b, c, d] of beams) { if (!p) continue; const t = sheet(p[0] + T0, closeUp); if (!t.ready) continue; const h = Math.min(p[4], (Math.hypot(c - a, d - b) + .3) * 64); gl.bindTexture(gl.TEXTURE_2D, t.o); gl.uniform4f(bu.ab, x + a * Z, y + b * Z, x + c * Z, y + d * Z); gl.uniform4f(bu.uv, p[1] / S.page, (p[2] + p[4] - h) / S.page, p[3] / S.page, h / S.page); gl.uniform1f(bu.wide, p[7] * Z); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4) }
  gl.useProgram(prog)
}
// ---- windows and overlays (web/windows.js): the map only draws the shapes they hand over ----
let X = null; const shapes = {fill: mesh(), v: -1, lines: []}
function veil(sx, sy, Z) {
  if (!X) return; const o = X.shapes(surf)
  if (o.v !== shapes.v) {
    shapes.v = o.v; const l = new List(256), x0 = shapes.x = Math.floor(cam.x), y0 = shapes.y = Math.floor(cam.y)
    for (const r of o.rects) l.add(r[0] - x0, r[1] - y0, r[2], r[3], 0, 0, 0, 0, r[4], r[5], r[6], r[7], -1)
    upload(shapes.fill, l, gl.STATIC_DRAW); for (const q of shapes.lines) { gl.deleteBuffer(q.b); gl.deleteVertexArray(q.vao) }
    shapes.lines = o.lines.map(q => { const m = {vao: gl.createVertexArray(), b: gl.createBuffer(), n: q.seg.length / 4, tone: q.tone, thick: q.thick}; gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.b)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(q.seg.map((v, i) => v - (i % 2 ? y0 : x0))), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(0, 1); return m })
  }
  draw(shapes.fill, sx(shapes.x), sy(shapes.y)); if (!shapes.lines.length) return X.after()
  gl.useProgram(wp); gl.uniform2f(wu.scr, W, H); gl.uniform1f(wu.zoom, Z); gl.uniform2f(wu.org, sx(shapes.x), sy(shapes.y))
  for (const m of shapes.lines) { gl.uniform4f(wu.tone, ...m.tone); gl.uniform1f(wu.thick, m.thick * R); gl.bindVertexArray(m.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, m.n) }
  gl.useProgram(prog); X.after()
}
// what stands under the pointer: the smallest thing there, like the game picks it
function under1(px, py) {
  if (cam.z < 6) return null; const x = (px - innerWidth / 2) / cam.z + cam.x, y = (py - innerHeight / 2) / cam.z + cam.y; let best = null
  for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const [k, [n, q]] of chunks.get(K(Math.floor(x / 32) + a, Math.floor(y / 32) + b))?.alt?.at ?? []) {
    const i = k.indexOf(','), u = x - k.slice(0, i), v = y - k.slice(i + 1); if (u * u + v * v > 120) continue; const s = S.sel[n]; if (!s) continue; const [A, B, C, D] = TURN[S.ents[n].t === 'electric-pole' ? 0 : q], l = A * u + C * v, m = B * u + D * v
    if (l < s[0] || l > s[2] || m < s[1] || m > s[3]) continue; const size = (s[2] - s[0]) * (s[3] - s[1]) + (S.ents[n].t === 'resource' ? 1e4 : /rail/.test(S.ents[n].t) ? 100 : 0); if (!best || size < best.size) best = {size, n, q, x: +k.slice(0, i), y: +k.slice(i + 1)}
  }
  return best
}
// players, vehicles, enemies, robots and asteroids come before whatever they are standing on
function moving(px, py) {
  if (cam.z < 6) return null; const x = (px - innerWidth / 2) / cam.z + cam.x, y = (py - innerHeight / 2) / cam.z + cam.y, st = live(); let best = null
  const look = (n, X, Y, o, id, more) => { const b = S.sel[n] ?? [-.6, -.6, .6, .6], a = (o ?? 0) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), u = (x - X) * c + (y - Y) * s, v = (y - Y) * c - (x - X) * s, size = (b[2] - b[0]) * (b[3] - b[1]); if (u >= b[0] && u <= b[2] && v >= b[1] && v <= b[3] && (!best || size < best.size)) best = {size, n, x: X, y: Y, o: o ?? 0, id, move: true, ...more} }
  if (on('players')) for (const p of st.players) if (p.s === surf && !p.v) look('character', p.x, p.y, 0, 'p' + p.id, {player: p})
  for (const v of [...on('trains') ? st.trains : [], ...st.cars]) if (v.s === surf) look(v.n, v.x, v.y, v.o, 'v' + v.u, {train: v.t})
  for (const q of movers()) if (S.ents[q[1]]) look(q[1], q[2], q[3], /asteroid|fish|robot/.test(S.ents[q[1]].t) ? 0 : q[4], 'm' + (q[0] || q[1]))
  return best
}
function tap(px, py) {
  if (!X || !extras) return; const x = (px - innerWidth / 2) / cam.z + cam.x, y = (py - innerHeight / 2) / cam.z + cam.y, r = Math.max(2.5, 14 / cam.z)
  const t = live().trains.filter(q => q.s === surf && q.t).map(q => [Math.hypot(q.x - x, q.y - y), q]).sort((a, b) => a[0] - b[0])[0]; if (t?.[0] < r) return X.train(t[1].t)
  const best = moving(px, py) ?? under1(px, py)
  if (!best) return X.miss(); if (S.ents[best.n].t === 'electric-pole' && !(on('circuit') && tied(best.x, best.y)) && can('power')) X.power(best.x, best.y); else X.entity(best)
}
const css = c => `rgb(${c.map(v => Math.round(v * 255))})`, tags = new Map(), chips = new Map()
function setFollow(id) { follow = id; for (const [i, b] of chips) b.classList.toggle('on', i === id); if (id !== null) { cam.vx = cam.vy = 0; if (cam.tz < 14) { cam.tz = 28; cam.ax = cam.ay = 0 } } }
function people(ps) {
  for (const p of ps) {
    let t = tags.get(p.id), b = chips.get(p.id)
    if (!t) { t = document.createElement('div'); t.className = 'tag'; const n = document.createElement('b'); n.textContent = p.name; n.onclick = () => setFollow(p.id); t.append(n, document.createElement('i')); $('#tags').append(t); tags.set(p.id, t) }
    if (!b) { b = document.createElement('button'); b.textContent = p.name; b.onclick = () => setFollow(follow === p.id ? null : p.id); $('#players').append(b); chips.set(p.id, b) }
    b.style.setProperty('--c', css(p.c)); b.classList.toggle('afk', !!p.afk); t.style.setProperty('--c', css(p.c)); t.style.display = p.s === surf ? '' : 'none'
    const close = near(cam.z), x = (p.x - cam.x) * cam.z + innerWidth / 2, y = (p.y - cam.y - (close ? 1.7 : 0)) * cam.z + innerHeight / 2 + (close ? 12 : 6)
    t.classList.toggle('near', close && cam.z >= 7); t.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`
  }
  for (const m of [tags, chips]) for (const [id, o] of m) if (!ps.some(p => p.id === id)) { o.remove(); m.delete(id); if (follow === id) follow = null }
}

// map tags and station names: a small pool of labels, only for what is on screen
const clean = t => String(t).replace(/\[(?:item|entity|fluid|virtual-signal|technology|recipe|planet|quality|tile|img|space-location|color|\/color|font|\/font)[^\]]*\]/g, '').trim()
let signs = []; const pool = []
function labels() {
  let n = 0
  const text = drawn && on('drawn') && cam.z >= 6 ? drawn.t.filter(q => !q[3] || altOn).map(q => [surf, q[0], q[1], clean(q[2]), 2]) : []; if (show.panels && extras && cam.z >= 8) for (const l of looks.values()) for (const e of l) if (e[2] === 11) text.push([surf, e[0], e[1] - 1.1, clean(e[3]), 2])
  if (cam.z >= 1) for (const [s, x, y, t, stop] of [...on('labels') ? signs : [], ...text]) {
    if (s !== surf || (stop && cam.z < 3)) continue
    const X = (x - cam.x) * cam.z + innerWidth / 2, Y = (y - cam.y) * cam.z + innerHeight / 2; if (X < -90 || Y < -20 || X > innerWidth + 90 || Y > innerHeight + 20 || n > 120) continue
    const e = pool[n] ??= $('#signs').appendChild(document.createElement('span')); n++
    if (e.textContent !== t) e.textContent = t; e.className = stop === 1 ? 'stop' : stop ? 'say' : ''; e.hidden = false; e.style.transform = `translate(${X}px,${Y + (stop === 1 ? cam.z * 1.2 : 0)}px) translate(-50%,-50%)`
  }
  for (; n < pool.length; n++) pool[n].hidden = true
}
// ---- drawing ----
// edges blend with the neighbours, so the ground is drawn once they have all arrived
function settled(c) { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const k = K(c.cx + a, c.cy + b); if (index.has(k) && !chunks.get(k)?.g) return false } return true }
function prepare(c, until) {
  if ((c.stale || c.old) && performance.now() < until && (c.ground || performance.now() - c.at > 1500 || settled(c))) {
    if (c.stale && (settled(c) || !c.ground)) { ground(c); c.stale = !settled(c) }
    if (c.old) things(c)
  }
  // shown only once all its pictures have arrived, so nothing pops in half finished
  if (!c.shown && c.ground && c.m) { let ok = true; for (const m of [c.ground, ...Object.values(c.m)]) for (const r of m.runs) for (const p of r.pages) if (!sheet(p).ready) ok = false; c.shown = ok }
  return !!c.shown
}
const layer = (vis, k, sx, sy) => { for (const c of vis) { const m = c.m?.[k]; if (m) draw(m, sx(c.cx * 32), sy(c.cy * 32)) } }
function cables(Z, sx, sy, X0, Y0, X1, Y1) {
  gl.useProgram(wp); gl.uniform2f(wu.scr, W, H); gl.uniform1f(wu.zoom, Z); gl.uniform4f(wu.tone, .78, .45, .2, Math.min(1, .3 + Z * .2)); gl.uniform1f(wu.thick, Math.max(Z < 8 ? .7 : 1.1, Z * .035))
  for (const w of grids.values()) if (w.n && w.x < X1 + 40 && w.x + 72 > X0 && w.y < Y1 + 40 && w.y + 72 > Y0) { gl.uniform2f(wu.org, sx(w.x), sy(w.y)); gl.bindVertexArray(w.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, w.n) }
  gl.useProgram(prog)
}
// zoomed out: a whole area (16 x 16 chunks) drawn once with the real sprites, then shown as one picture
const PIX = 2048, areas = new Map(), fbo = gl.createFramebuffer(); let scratch
function blankTexture(size) {
  const o = gl.createTexture(); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, o); gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, gl.RGBA8, size, size)
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return o
}
const mips = o => { gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, o); gl.generateMipmap(gl.TEXTURE_2D) }
function target(o, size) { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, o, 0); gl.viewport(0, 0, size, size); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform2f(u.scr, size, size) }
function stamp(o, x, y, w, h) {   // draws a finished picture; these are stored upside down
  ol.clear(); ol.add(0, 0, w, h, 0, S.page, S.page, -S.page, 1, 1, 1, 1, 0); upload(over, ol, gl.STREAM_DRAW)
  gl.uniform2f(u.org, x, y); gl.uniform1f(u.tex, S.page); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, o); bindAt(over, 0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
}
function under(rx, ry) {   // while close-up parts load, the finished picture shows instead of coarse colours
  const a = areas.get(`${surf}/${rx}/${ry}/2048`) ?? areas.get(`${surf}/${rx}/${ry}/512`); if (!a?.o) return false
  a.used = performance.now(); const RS = REG * 32, Z = cam.z * R; stamp(a.o, rx * RS * Z - Math.round(cam.x * Z - W / 2), ry * RS * Z - Math.round(cam.y * Z - H / 2), RS, RS); return true
}
const asked = new Map()     // what the screen needs now, and how sharp
function picture(rx, ry, r, size) {
  asked.set(K(rx, ry), size); const now = performance.now()
  for (const q of [size, 512, 2048]) { const a = areas.get(`${surf}/${rx}/${ry}/${q}`); if (a?.o) {
    a.used = now; const RS = REG * 32, Z = cam.z * R; stamp(a.o, rx * RS * Z - Math.round(cam.x * Z - W / 2), ry * RS * Z - Math.round(cam.y * Z - H / 2), RS, RS); return true } }
  return false
}
// everything discovered is prepared by itself: first what is on screen, then outwards until the whole planet is done
function fill(close) {
  const now = performance.now(), jobs = [], RS = REG * 32
  for (const [k, r] of regions) {
    const size = asked.get(k); if (r.hold > now) continue
    const [rx, ry] = r.at, far = Math.hypot((rx + .5) * RS - cam.x, (ry + .5) * RS - cam.y)
    for (const q of size === 2048 ? [512, 2048] : [512]) {
      const a = areas.get(`${surf}/${rx}/${ry}/${q}`); if (a?.v === r.v || (a?.o && now - a.at < (size ? 4000 : 20000))) continue
      jobs.push([far + (size ? 0 : 1e6) + (a?.o ? 1e5 : 0) + (q === 2048 ? 5e4 : 0), rx, ry, r, q]); break
    }
  }
  stats.need = [...asked.keys()].length; stats.miss = [...asked].filter(([k]) => { const r = regions.get(k); return r && !['512', '2048'].some(q => areas.get(`${surf}/${k.replace(',', '/')}/${q}`)?.o) }).length; asked.clear(); stats.left = jobs.length; jobs.sort((a, b) => a[0] - b[0])
  deadline = now + (close ? 3 : 9)
  for (const [, rx, ry, r, q] of jobs.slice(0, 3)) if (build(rx, ry, r, q)) break       // one finished picture per frame at most
}
function build(rx, ry, r, size) {
  if (r.busy) return false
  const vis = [], edge = []; let missing = 0, gone = 0, behind = false
  for (let cy = ry * REG - 1; cy <= ry * REG + REG; cy++) for (let cx = rx * REG - 1; cx <= rx * REG + REG; cx++) {
    const k = K(cx, cy); if (!index.has(k)) continue
    const c = chunks.get(k); if (!c?.g && !c?.raw && !c?.busy) gone++
  }
  if (gone > 8) { if (packs < 3) pack(rx, ry, r); return false }
  for (let cy = ry * REG - 1; cy <= ry * REG + REG; cy++) for (let cx = rx * REG - 1; cx <= rx * REG + REG; cx++) {
    const k = K(cx, cy); if (!index.has(k)) continue
    const c = want(cx, cy, 24); if (!c) { missing++; continue }
    if (c.rev !== index.get(k)) behind = true         // a newer one is on its way; draw what we have, then again later
    const inside = cx >= rx * REG && cy >= ry * REG && cx < rx * REG + REG && cy < ry * REG + REG
    if (c.old || (inside && (c.stale || !c.ground))) {
      if (performance.now() > deadline) { missing++; continue }
      if (inside && (c.stale || !c.ground)) { if (settled(c)) { ground(c); c.stale = false } else if (!c.ground) { missing++; continue } }
      if (c.old) things(c)
    }
    (inside ? vis : edge).push(c)
  }
  if (missing) return false
  const key = `${surf}/${rx}/${ry}/${size}`; let a = areas.get(key); if (!a) areas.set(key, a = {v: 0, at: 0, used: performance.now()})
  a.at = performance.now(); lacking = false; const all = [...vis, ...edge], z = PIX / (REG * 32), px = x => (x - rx * REG * 32) * z, py = y => (y - ry * REG * 32) * z, v = r.v, was = closeUp; closeUp = false
  scratch ??= blankTexture(PIX); target(scratch, PIX); gl.uniform1f(u.zoom, z)
  for (const c of vis) draw(c.ground, px(c.cx * 32), py(c.cy * 32))
  for (const k of [L.decal, L.dec, L.ore, L.railA, L.railB, L.railC, L.belt, L.low, L.flat, L.shadow, L.obj, L.gun, L.top, ...show.ghosts ? [L.ghost] : [], L.up]) layer(all, k, px, py)
  if (!lacking) { mips(scratch); a.o ??= blankTexture(size); target(a.o, size); gl.uniform1f(u.zoom, 1); stamp(scratch, 0, 0, size, size); mips(a.o); a.v = behind ? -1 : v }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.uniform2f(u.scr, W, H); gl.uniform1f(u.zoom, cam.z * R); closeUp = was
  return true
}
// small pictures of this planet stay; the big ones and other planets go when not looked at
setInterval(() => { const t = performance.now(), l = [...areas].sort((a, b) => a[1].used - b[1].used); let big = l.filter(q => q[1].o && q[0].endsWith('2048')).length, all = l.length
  for (const [k, a] of l) { const B = k.endsWith('2048'), here = k.startsWith(surf + '/'); if ((B && (big > 14 || t - a.used > 120000) && t - a.used > 2000) || (!B && !here && (t - a.used > 300000 || all > 260))) { if (a.o) gl.deleteTexture(a.o); if (B) big--; all--; areas.delete(k) } } }, 2000)
const dyn = [mesh(), mesh(), mesh()], dl = [new List(4096), new List(256), new List(256)], over = mesh(), ol = new List(4)
let last = performance.now(), sent = '', stats = window.stats = {}
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(60, now - last); last = now; stats.ms = dt
  R = Math.min(2, devicePixelRatio || 1); const w = Math.round(innerWidth * R), h = Math.round(innerHeight * R); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
  W = w; H = h; gl.viewport(0, 0, W, H)
  const st = live(), oz = cam.z; cam.z *= Math.pow(cam.tz / cam.z, 1 - Math.exp(-dt / 70)); if (Math.abs(cam.z / cam.tz - 1) < .001) cam.z = cam.tz
  if (follow === null) { cam.x += cam.ax / oz - cam.ax / cam.z; cam.y += cam.ay / oz - cam.ay / cam.z }
  if (!pts.size) { cam.x += cam.vx * dt / cam.z; cam.y += cam.vy * dt / cam.z; const k = Math.exp(-dt / 160); cam.vx *= k; cam.vy *= k }
  const kx = (keys.has('d') || keys.has('arrowright')) - (keys.has('a') || keys.has('arrowleft')), ky = (keys.has('s') || keys.has('arrowdown')) - (keys.has('w') || keys.has('arrowup'))
  if (kx || ky) { setFollow(null); cam.x += kx * dt * .9 / cam.z; cam.y += ky * dt * .9 / cam.z }
  const f = follow !== null && st.players.find(p => p.id === follow)
  if (f) { if (f.s !== surf) go(f.s, f.x, f.y); const k = 1 - Math.exp(-dt / 90); cam.x += (f.x - cam.x) * k; cam.y += (f.y - cam.y) * k }
  gl.clearColor(.043, .047, .055, 1); gl.clear(gl.COLOR_BUFFER_BIT)
  const Z = cam.z * R, X0 = cam.x - W / 2 / Z, Y0 = cam.y - H / 2 / Z, X1 = cam.x + W / 2 / Z, Y1 = cam.y + H / 2 / Z
  const PX = Math.round(X0 * Z), PY = Math.round(Y0 * Z), sx = x => x * Z - PX, sy = y => y * Z - PY
  gl.uniform2f(u.scr, W, H); gl.uniform1f(u.zoom, Z)
  const flat = flatOn && cam.z < FLATZ
  const ship = worlds.find(q => q.i === surf && q.platform); if (ship && !flat) { heavens(ship, sx, sy, Z, dt); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR) }
  // map colours, always underneath
  const RS = REG * 32
  for (let ry = Math.floor(Y0 / RS); ry <= Math.floor(Y1 / RS); ry++) for (let rx = Math.floor(X0 / RS); rx <= Math.floor(X1 / RS); rx++) {
    const r = regions.get(K(rx, ry)); if (!r) continue
    const url = `/region/${surf}/${rx}/${ry}?v=${r.v}`, t = texture(url, 9)
    if (!flat && (near(cam.z) ? under(rx, ry) : picture(rx, ry, r, Z > 1.4 ? 2048 : 512))) continue
    if (t.ready && r.url !== url) { const o = tex.get(r.url); if (o?.ready) gl.deleteTexture(o.o); tex.delete(r.url); r.url = url }
    const q = tex.get(r.url); if (!q?.ready) continue
    ol.clear(); ol.add(0, 0, RS, RS, 0, 0, S.page, S.page, 1, 1, 1, 1, 0); upload(over, ol, gl.STREAM_DRAW)
    gl.uniform2f(u.org, sx(rx * RS), sy(ry * RS)); gl.uniform1f(u.tex, S.page); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, q.o); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flat ? gl.NEAREST : gl.LINEAR); bindAt(over, 0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1)
  }
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const close = near(cam.z) && !flat; closeUp = Z > 40
  for (const t = performance.now(); uploads.length && performance.now() - t < 3;) uploads.shift()()
  dl.forEach(l => l.clear()); deadline = performance.now() + 9
  if (close) {
    const vis = [], until = performance.now() + 9, M = 2; let wait = 0
    // what is on screen first, then a margin around it so moving never shows unfinished ground
    const x0 = Math.floor((X0 - 5) / 32), x1 = Math.floor((X1 + 5) / 32), y0 = Math.floor((Y0 - 5) / 32), y1 = Math.floor((Y1 + 8) / 32)
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) { const c = want(cx, cy); if (c && prepare(c, until)) vis.push(c); else if (index.has(K(cx, cy))) wait++ }
    stats.wait = wait
    for (let cy = y0 - M; cy <= y1 + M; cy++) for (let cx = x0 - M; cx <= x1 + M; cx++) if (cy < y0 || cy > y1 || cx < x0 || cx > x1) { const c = want(cx, cy, 20); if (c) prepare(c, until) }
    stats.chunks = vis.length
    const pass = k => layer(vis, k, sx, sy)
    for (const c of vis) draw(c.ground, sx(c.cx * 32), sy(c.cy * 32))
    const bx = Math.floor(cam.x), by = Math.floor(cam.y)
    for (const v of [...on('trains') ? st.trains : [], ...st.cars]) {
      if (v.s !== surf) continue; const s = S.ents[v.n]; if (!s) continue; const n = Object.keys(s.v).length, p = get(s, Math.round((v.o ?? 0) * n) % n) ?? get(s, 0); if (!p) continue
      if (p.s) put(dl[1], p.s, v.x - bx, v.y - by, .5); if (p.b) put(dl[1], p.b, v.x - bx, v.y - by); const vc = v.c ?? owners.get(0) ?? s.c; if (p.m && vc) put(dl[1], p.m, v.x - bx, v.y - by, .8, vc)
    }
    const LIGHT = [[.2, 1, .3], [1, .75, .1], [.25, .55, 1], [1, .15, .1]], fly = []
    for (const [x, y, c] of herd.at(-1)?.g ?? []) { const k = LIGHT[c]; dl[1].add(x - bx - .14, y - by - .14, .28, .28, 0, 0, 0, 0, ...k, .9, -1) }
    for (const q of movers().sort((a, b) => a[3] - b[3])) {
      const s = S.ents[q[1]], X = q[2] - bx, Y = q[3] - by
      if (!s) { dl[1].add(X - .6, Y - .6, 1.2, 1.2, 0, 0, 0, 0, .9, .1, .1, .9, -1); continue }
      if (s.t === 'asteroid' || s.t === 'asteroid-chunk' || s.t === 'fish') { const n = Object.keys(s.v).length, p = get(s, q[0] % n); if (p?.b) put(s.t === 'fish' ? dl[0] : dl[2], p.b, X, Y); continue }      // floating things
      if (!/^(unit|spider-unit|segment)/.test(s.t)) { fly.push([s, X, Y, q[4]]); continue }
      const p = get(s, `${Math.round(q[4] * 16) % 16}.${q[5] && s.t === 'unit' ? Math.floor(now / 90) % 4 : 0}`); if (p?.s) put(dl[1], p.s, X, Y, .5); if (p?.b) put(dl[1], p.b, X, Y)
    }
    for (const [s, X, Y, o] of fly) { const p = get(s, Math.round(o * 4) % 4) ?? get(s, 0); if (p?.s) put(dl[2], p.s, X, Y, .4); if (p?.b) put(dl[2], p.b, X, Y) }
    sketches(dl[1], bx, by, dt, now, X0, Y0, X1, Y1)
    const man = S.ents.character
    for (const q of [...st.players].sort((a, b) => a.y - b.y)) {
      if (q.s !== surf || q.v || !man) continue; const d = (q.d >> 1) & 7, p = get(man, q.move ? `r${d}.${Math.floor(now / 45) % 11}` : `i${d}`); if (!p) continue
      if (p.s) put(dl[1], p.s, q.x - bx, q.y - by, .5); if (p.b) put(dl[1], p.b, q.x - bx, q.y - by); if (p.m) put(dl[1], p.m, q.x - bx, q.y - by, 1, q.c)
    }
    const inside = extras && cam.z >= 8; if (inside && show.fluids) plumbing(dl[0], vis, bx, by, now); if (inside && show.screens) screens(dl[1], bx, by, X0, Y0, X1, Y1)
    guns(dl[1], vis, bx, by, dt); arms(dl[2], bx, by, dt)
    if (altSeen()) overlay(dl[2], bx, by, X0, Y0, X1, Y1, st.trains)
    dyn.forEach((m, i) => upload(m, dl[i], gl.STREAM_DRAW))
    pass(L.decal); pass(L.dec); pass(L.ore); pass(L.railA); pass(L.railB); pass(L.railC); pass(L.belt); pass(L.low); pass(L.flat); draw(dyn[0], sx(bx), sy(by)); pass(L.shadow); pass(L.obj); layer(vis.filter(c => !c.aim), L.gun, sx, sy); draw(dyn[1], sx(bx), sy(by)); pass(L.top); if (show.ghosts) pass(L.ghost); pass(L.up)
    if (show.copper) cables(Z, sx, sy, X0, Y0, X1, Y1)
    if (on('circuit') && extras) { const l = [], w = Math.max(Z < 8 ? .8 : 1.2, Z * .035); for (const c of circuits.values()) { const [x, y] = c.at; if (x * 16 < X1 + 40 && x * 16 + 16 > X0 - 40 && y * 16 < Y1 + 40 && y * 16 + 16 > Y0 - 40) { l.push([c.m[0], sx(x * 16), sy(y * 16), [.86, .13, .1, 1], w], [c.m[1], sx(x * 16), sy(y * 16), [.12, .78, .2, 1], w]) } } strokes(Z, l) }
    strokes(Z, [[rope, sx(bx), sy(by), [.72, .38, .1, 1], Math.max(1, Z * .07)]]); lay(Z, sx(bx), sy(by)); draw(dyn[2], sx(bx), sy(by))
  } else {
    const bx = Math.floor(cam.x), by = Math.floor(cam.y), k = Math.max(3, 5 / cam.z)
    if (show.copper && cam.z > .3) cables(Z, sx, sy, X0, Y0, X1, Y1)
    if (on('trains')) for (const v of st.trains) if (v.s === surf) dl[1].add(v.x - bx - k / 2, v.y - by - k / 2, k, k, 0, 0, 0, 0, 1, .85, .3, 1, -1)
    upload(dyn[1], dl[1], gl.STREAM_DRAW); draw(dyn[1], sx(bx), sy(by))
  }
  veil(sx, sy, Z)
  if (chunks.size > KEEP) for (const [k, c] of chunks) if (now - c.used > 5000 && !c.busy) { drop(c); chunks.delete(k) }
  fill(close)
  labels()
  progress(now, close, flat); ab.classList.toggle('far', altOn && cam.z < ALTZ); fb.classList.toggle('far', flatOn && !flat)
  people(on('players') ? st.players : [])
  const me = [surf, Math.floor(cam.x / 32), Math.floor(cam.y / 32), cam.z >= 6 && Math.round(cam.z / 3), flags(), JSON.stringify(X?.wants() ?? [])].join(); if (me !== sent && sock?.readyState === 1) { sent = me; tell() }
}
setInterval(() => { history.replaceState(null, '', `#${surf}/${cam.x.toFixed(1)}/${cam.y.toFixed(1)}/${cam.z.toFixed(3)}`)
  for (const [k, t] of tex) if (t.ready && performance.now() - t.used > (/\d\.webp$/.test(k) ? 15000 : KEEP > 900 && k.endsWith('h.webp') ? Infinity : 60000)) { gl.deleteTexture(t.o); tex.delete(k) } }, 1000)

// ---- what mods draw with their scripts ----
let drawn = null
function sketch(d) { const was = drawn?.o ?? new Map(), o = new Map(); for (const [id, n, x, y, r, g, b, a, z, alt, f, v] of arr(d.d)) { const q = was.get(id) ?? {p: [x, y, r / 255, g / 255, b / 255]}; Object.assign(q, {n: d.n[n], to: [x, y, r / 255, g / 255, b / 255], a: a / 255, z, alt, f, v}); o.set(id, q) } drawn = {o, t: arr(d.t)} }
function sketches(l, bx, by, dt, now, X0, Y0, X1, Y1) {
  if (!drawn || !on('drawn')) return; const k = 1 - Math.exp(-dt / 300)
  for (const q of drawn.o.values()) {
    if (q.alt && !altOn) continue; const s = S.drawn?.[q.n], far = Math.abs(q.to[0] - q.p[0]) + Math.abs(q.to[1] - q.p[1]) > 40; for (let i = 0; i < 5; i++) q.p[i] = far ? q.to[i] : q.p[i] + (q.to[i] - q.p[i]) * k
    const [x, y, r, g, b] = q.p; if (!s || x < X0 - 8 || x > X1 + 8 || y < Y0 - 8 || y > Y1 + 8) continue
    const p = s.v[Math.floor(mod(now * .06 * q.v * s.sp + q.f, s.n))]; if (p) l.add(x - bx + p[5] * q.z, y - by + p[6] * q.z, p[7] * q.z, p[8] * q.z, p[1], p[2], p[3], p[4], r, g, b, s.add ? 1 : q.a, p[0] + T0, s.add ? 9 : 0)
  }
}

// ---- loading signs ----
// a line at the top while anything in view is still missing, and words when it takes longer. Short waits show nothing, so it never flickers
const lb = $('#load'), lt = lb.querySelector('span'), waits = new Set(); let since = 0, until = 0, from = 0, indexed = false
function progress(now, close, flat) {
  const left = !indexed ? 1 : close ? stats.wait ?? 0 : flat ? 0 : stats.miss ?? 0
  if (left) { since ||= now; until = now + 250; from = Math.max(from, left) } else if (now > until) since = from = 0
  const on = since && now - since > 300; lb.classList.toggle('on', !!on); if (!on) return
  lb.classList.toggle('long', now - since > 900); const p = indexed && from > 1 ? Math.round((1 - left / from) * 100) : 0, t = !indexed ? 'Loading the map' : `Loading ${title(worlds.find(q => q.i === surf) ?? {name: 'the map'})}${p ? ' · ' + p + '%' : ''}`
  if (lt.textContent !== t) lt.textContent = t
}
// alt mode, wires and pipes: the server says when something in view has not been read yet
function signal() { ab.classList.toggle('busy', altSeen() && (waits.has('alt') || waits.has('look'))); X?.waits() }

// ---- connection ----
let sock, worlds = []
// which moving and close-up things the server should ask the game for: only what is switched on and near enough to see
function flags() { const z = cam.z, x = extras && z >= 8; return (altSeen() && can('alt') ? 'a' : '') + (x && (show.fluids || show.screens || show.panels) || altSeen() ? 'l' : '') + (extras && on('circuit') && z >= 6 ? 'c' : '') + (on('enemies') ? 'e' : '') + (on('robots') ? 'r' : '') + (show.signals ? 'g' : '') + (x && show.aiming ? 't' : '') }
function tell(list) {   // the area is only sent when close enough to see enemies and robots
  const w = innerWidth / 2 / cam.z, h = innerHeight / 2 / cam.z, f = v => Math.floor(v / 32)
  sock.send(JSON.stringify({s: surf, x: f(cam.x), y: f(cam.y), v: cam.z >= 6 ? [f(cam.x - w), f(cam.y - h), f(cam.x + w), f(cam.y + h)] : null, f: flags(), w: X?.wants() ?? [], list}))
}
const title = s => s.platform ? s.platform : (s.name[0].toUpperCase() + s.name.slice(1)).replace(/[-_]/g, ' ')
function go(s, x = 0, y = 0) { surf = s; cam.x = x; cam.y = y; cam.vx = cam.vy = 0; herd.length = 0; alts.clear(); looks.clear(); for (const c of circuits.values()) for (const m of c.m) { gl.deleteBuffer(m.b); gl.deleteVertexArray(m.vao) } circuits.clear(); indexed = false; aims.clear(); cranes.clear(); drawn = null; for (const w of grids.values()) { gl.deleteBuffer(w.b); gl.deleteVertexArray(w.vao) } grids.clear(); for (const c of chunks.values()) drop(c); chunks = new Map(); index = new Map(); regions = new Map(); tell(true); bar() }
// what sits below the players moves down as far as they need
new ResizeObserver(() => { const h = $('#players').offsetHeight; document.documentElement.style.setProperty('--down', (h && h + 6) + 'px') }).observe($('#players'))
// planets and platforms as two lists, like in the game. On a phone they open from one button
function bar() {
  if (nums) board(); const box = $('#worlds'), row = s => { const b = document.createElement('button'), t = document.createElement('span'); t.textContent = title(s); b.append(t); X?.mark?.(b, s); b.className = s.i === surf ? 'on' : ''; b.onclick = () => { box.classList.remove('open'); setFollow(null); if (s.i !== surf) go(s.i) }; return b }
  const kinds = [['Planets', worlds.filter(s => s.planet)], ['Platforms', worlds.filter(s => s.platform)], ['Other', worlds.filter(s => !s.planet && !s.platform)]], by = X?.order ?? (() => 0); kinds[0][1].sort(by); kinds[1][1].sort((a, b) => a.platform.localeCompare(b.platform, 'en', {numeric: true}))
  const now = worlds.find(s => s.i === surf), head = row(now ?? {name: '…', i: -1}); head.className = 'pick'; head.onclick = () => box.classList.toggle('open'); head.setAttribute('aria-label', 'Choose a planet or platform'); const down = document.createElement('i'); down.textContent = '▾'; head.append(down)
  box.replaceChildren(...worlds.length > 1 ? [head, ...X?.top?.() ?? [], ...kinds.flatMap(([t, l]) => { if (!l.length) return []; const e = document.createElement('h2'); e.textContent = t; return [e, ...l.map(row)] })] : [])
}
function seen(x, y, v) {
  const at = K(x, y); if (index.get(at) === v) return; index.set(at, v)
  const rx = Math.floor(x / REG), ry = Math.floor(y / REG); if (!regions.has(K(rx, ry))) regions.set(K(rx, ry), {v: Date.now(), at: [rx, ry]})
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const r = regions.get(K(Math.floor((x + a) / REG), Math.floor((y + b) / REG))); if (r) r.next = true }
}
setInterval(() => { for (const r of regions.values()) if (r.next) { r.next = false; r.v = Date.now() } }, 1500)
const note = t => { $('#note').textContent = t; $('#note').classList.toggle('on', !!t) }
function connect() {
  sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  sock.onopen = () => { sent = ''; tell(true); note('') }
  sock.onclose = () => { waits.clear(); signal(); note('Reconnecting…'); setTimeout(connect, 1500) }
  sock.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.type === 'state') { const n = performance.now(); if (snaps.length) { gap += (Math.min(1000, n - snaps.at(-1).at) - gap) * .1; DELAY = Math.max(350, gap * 1.8) } snaps.push({at: n, tick: m.tick, players: arr(m.players), trains: arr(m.trains), cars: arr(m.cars)}); if (snaps.length > 12) snaps.splice(0, snaps.length - 12) }
    else if (m.type === 'live') { if (m.s === surf) { herd.push({at: performance.now(), g: arr(m.g), m: new Map(arr(m.m).map((o, i) => [o[0] || 'x' + i, o]))}); if (herd.length > 8) herd.shift(); turn(m) } }
    else if (m.type === 'extras') { extras = m.v; may = m.may ?? {}; ab.style.display = can('alt') ? '' : 'none'; if (!can('alt')) alts.clear(); X?.may(); document.body.classList.toggle('plain', !m.v); if (!m.v) { alts.clear(); X?.off() } }
    else if (m.type === 'alt') { if (m.s === surf) for (const [x, y, l] of m.c) { l.at = [x, y]; alts.set(K(x, y), l) } }
    else if (m.type === 'look') { if (m.s === surf) for (const q of m.c) look(...q) }
    else if (m.type === 'wires') { if (m.s === surf) for (const q of m.c) knit(...q) }
    else if (m.type === 'labels') {
      signs = arr(m.tags).map(t => [t[0], t[1], t[2], clean(t[3]), t[4]]).filter(t => t[3])
      const was = [...owners].join(); owners.clear(); for (const c of arr(m.colors)) owners.set(c[0], c.slice(1)); if ([...owners].join() !== was) { for (const c of chunks.values()) if (c.g && c.tint) c.rev = -2; for (const a of areas.values()) a.v = 0 }
    }
    else if (m.type === 'busy') { m.v ? waits.add(m.k) : waits.delete(m.k); signal() }
    else if (m.type === 'win' && m.k[0] === 'drawn') { if (m.k[1] === surf) sketch(m.d) }
    else if (m.type === 'win') X?.got(m.k, m.d)
    else if (m.type === 'stats') { nums = m; board(); X?.numbers(m.game) }
    else if (m.type === 'chunk') seen(...m.c)
    else if (m.type === 'index') { if (m.s === surf) { m.c.forEach(c => seen(...c)); indexed = true } }
    else if (m.type === 'surfaces') { worlds = m.surfaces; if (worlds.length && !worlds.some(s => s.i === surf)) go(1); bar() }
    else if (m.type === 'online') note(m.v ? '' : 'Game server is offline')
  }
}
let nums = null, info = localStorage.info === '1'
const ib = $('#info'), setInfo = v => { info = v; localStorage.info = v ? '1' : '0'; board() }; ib.onclick = () => setInfo(!info)
const big = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : String(Math.round(n))
const span = s => s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`
function board() {
  ib.setAttribute('aria-pressed', info); const g = nums?.game, h = nums?.host, here = arr(g?.surfaces).find(s => s.i === surf), rows = [], own = []
  if (!nums) { rows.push(['Loading', '…']); own.push(['Loading', '…']) }
  const add = (name, value, part, bad) => rows.push([name, value, part, bad])
  if (g) {
    if (here?.kills) add('Kills', big(here.kills))
    if (here?.pollution) add('Pollution', big(here.pollution))
    add('Played', span(g.played / 60))
    if (here) add('Evolution', here.evo.toFixed(1) + '%', here.evo / 100)
    if (g.rockets) add('Rockets', big(g.rockets))
  }
  const m = nums?.map, ups = nums?.ups, gb = v => v >= 2 ** 30 ? (v / 2 ** 30).toFixed(1) + ' GB' : Math.round(v / 2 ** 20) + ' MB'
  if (ups === 'paused') own.push(['Speed', 'Paused']); else if (ups) own.push(['Speed', Math.round(ups) + ' UPS', ups / 60, ups < 57])
  if (h) own.push(['Factorio CPU', h.cpu + '%', h.cpu / 100, h.cpu > 95], ['Factorio memory', gb(h.mem)])
  if (m) own.push(['Map CPU', m.cpu + '%', m.cpu / 100, m.cpu > 95], ['Map memory', gb(m.mem)]); if (m?.share != null) own.push(['Map in game', m.share.toFixed(2) + '%', m.share / 100])
  const pill = ([n, v, p, bad]) => { const e = document.createElement('div'), a = document.createElement('span'), b = document.createElement('b'); a.textContent = n; b.textContent = v; e.append(a, b); if (p !== undefined) { e.className = 'bar'; e.style.setProperty('--p', Math.min(1, Math.max(0, p))) } if (bad) e.classList.add('bad'); return e }
  // shortest on top, longest at the bottom
  const stack = (box, l) => { const els = (info ? l : []).map(pill); box.replaceChildren(...els); const w = new Map(els.map(e => [e, e.getBoundingClientRect().width])); box.replaceChildren(...els.sort((a, b) => w.get(a) - w.get(b))) }
  stack($('#stats'), rows); stack($('#host'), own); $('#worlds').style.setProperty('--low', ($('#stats').offsetHeight || 0) + 'px')
}
board()
 window.cam = cam; window.go = go; stats.areas = areas; connect(); requestAnimationFrame(frame)
import(`/web/windows.js${new URL(import.meta.url).search}`).then(async m => { X = await m.start({S, SPRITES, cam, cv, live, setFollow, go: (...a) => { setFollow(null); go(...a) }, surf: () => surf, worlds: () => worlds, title, show, setShow, can, on, labels: () => signs, now: () => state.tick ?? snaps.at(-1)?.tick ?? 0, alt: () => altOn, waits, setAlt, info: () => info, setInfo, extras: () => extras, near: z => { cam.tz = Math.max(cam.tz, z); cam.ax = cam.ay = 0 }}); if (!extras) X.off(); bar() })
