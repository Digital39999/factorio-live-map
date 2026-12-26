// The game's own windows on the map: electric network, technologies, trains, space platforms; and the coloured map overlays.
// Everything is drawn with the skin, fonts, icons and wording taken from the game by tools/build_gui.py.
export async function start(M) {
  const {S, SPRITES, cam, cv} = M, load = async o => { const r = await fetch(SPRITES + 'gui.json', o); if (!r.ok) throw 0; const g = await r.json(); if (!g.skin?.sidemenutrainicon) throw 0; return g }
  const G = await load().catch(() => load({cache: 'reload'})).catch(() => null); if (!G) return null      // a bad copy in the browser is fetched again
  const D = document, arr = v => Array.isArray(v) ? v : [], T = (s, k) => G.words[s]?.[k] ?? k
  for (const k in G.skin) D.documentElement.style.setProperty('--g-' + k, `url(${G.skin[k]})`)
  for (const [f, w] of [['regular', 400], ['semibold', 600], ['bold', 700]]) { const q = new FontFace('Titillium', `url(${SPRITES}${f}.ttf)`, {weight: w}); D.fonts.add(q); q.load().catch(() => {}) }
  const h = (tag, cls, ...kids) => { const e = D.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k !== null && k !== undefined && k !== false)); return e }
  const btn = (cls, fn, ...kids) => { const e = h('button', cls, ...kids); e.onclick = fn; return e }

  // ---- icons, names and numbers ----
  function pic(at, size) {      // one picture out of a sheet
    const e = h('i', 'g-pic'); e.style.width = e.style.height = size + 'px'; if (!at) return e
    const [p, x, y, n = 64] = at, k = size / n, url = SPRITES + (at.length > 3 ? 'x' : 'i') + p + '.webp'
    e.style.backgroundImage = `url(${url})`; e.style.backgroundSize = `${S.page * k}px`; e.style.backgroundPosition = `${-x * k}px ${-y * k}px`; return e
  }
  const find = (n, kind) => ({fluid: S.items['f:' + n], virtual: G.icons['v:' + n], recipe: S.items['r:' + n], planet: G.icons['p:' + n], entity: G.icons['e:' + n]}[kind]) ?? S.items[n] ?? G.icons['e:' + n] ?? G.icons['p:' + n] ?? S.items['f:' + n] ?? G.icons['v:' + n]
  const cap = s => s ? s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ') : ''
  const name = (n, ...kinds) => { for (const k of kinds.length ? kinds : ['i', 'e', 'f', 'p', 'v', 'r']) if (G.names[k]?.[n]) return plain(G.names[k][n]); return cap(n) }
  const plain = t => String(t).replace(/\[[a-z-]+=[^\]]*\]|\[\/[a-z]+\]|__[A-Z_]+__/g, '').trim()
  function rich(t) {      // names of stations and platforms may hold icons
    const out = h('span'), re = /\[(item|entity|fluid|virtual-signal|recipe|planet|space-location|img|technology)=([^\],]+)[^\]]*\]|\[\/?(?:color|font)[^\]]*\]/g; let at = 0; t = String(t ?? '')
    for (const m of t.matchAll(re)) { out.append(t.slice(at, m.index)); at = m.index + m[0].length; if (!m[1]) continue
      const n = m[2].split('/').pop(); if (m[1] === 'img' && G.skin[n.replace(/_/g, '')]) { const i = h('i', 'g-img'); i.style.backgroundImage = `var(--g-${n.replace(/_/g, '')})`; out.append(i) }
      else out.append(pic(m[1] === 'technology' ? G.techs[n]?.i : find(n, m[1].replace('-signal', '').replace('space-location', 'planet')), 20)) }
    out.append(t.slice(at)); return out
  }
  const say = (s, k, ...a) => T(s, k).replace(/__REMARK_COLOR_(BEGIN|END)__/g, '').replace(/__plural_for_parameter__(\d)__\{1=([^|]*)\|rest=([^}]*)\}__/g, (_, i, one, many) => +a[i - 1] === 1 ? one : many).replace(/__(\d)__/g, (_, i) => a[i - 1] ?? '')
  const UN = ['', 'k', 'M', 'G', 'T', 'P', 'E']
  function si(v, unit = '', digits = 1) { let i = 0; while (Math.abs(v) >= 999.5 && i < 6) { v /= 1000; i++ } return `${v >= 100 || !i && v % 1 < .05 || !v ? Math.round(v) : v.toFixed(digits)}${unit ? ' ' : ''}${UN[i]}${unit}` }
  const count = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e4 ? Math.floor(n / 1e3) + 'k' : n >= 1e3 ? (Math.floor(n / 100) / 10) + 'k' : String(n)
  // whatever shows an item, building, recipe, fluid or technology can be pointed at
  const tips = new WeakMap(), hint = (e, n, kind) => { tips.set(e, [n, kind]); e.classList.add('g-tap'); return e }
  const slot = (n, c, kind) => { const e = h('div', 'g-slot', pic(find(n, kind), 32), c !== undefined && h('b', '', count(c))); return hint(e, n, kind) }
  const slots = (l, rows = 1, kind) => { const n = Math.max(rows * 10, Math.ceil(l.length / 10) * 10), e = h('div', 'g-slots'); e.style.height = Math.min(n / 10, 12) * 40 + 'px'; if (n <= 120) e.style.overflow = 'hidden'; e.append(...l.map(q => slot(q[0], q[1], kind ?? q[3]))); return e }
  const light = c => { const e = h('i', 'g-light'); e.style.backgroundImage = `var(--g-status${c})`; return e }
  function bar(text, part, color) {
    const e = h('div', 'g-bar big'), f = h('i'), p = Math.max(0, Math.min(1, part || 0)); f.style.width = p * 100 + '%'; f.style.setProperty('--c', color); const a = h('span', '', text), b = h('span', 'on', text); b.style.clipPath = `inset(0 calc(${100 - p * 100}% - 4px) 0 0)`; a.style.clipPath = `inset(0 0 0 ${p > .999 ? 100 : p * 100}%)`; e.append(f, a, b); return e
  }
  const thin = (part, color) => { const f = h('i'); f.style.width = Math.max(0, Math.min(1, part || 0)) * 100 + '%'; f.style.setProperty('--c', color); return h('div', 'g-bar', f) }
  const rgb = c => `rgb(${c})`, level = p => p < .5 ? 'rgb(218,69,53)' : p < 1 ? 'rgb(219,176,22)' : 'rgb(43,227,39)'

  // ---- windows ----
  const open = new Map(), data = new Map(), after = []; let top = 20, off = false
  const lists = () => { const q = innerWidth > 1000 && D.querySelector('#worlds').getBoundingClientRect(); return q && q.width > 100 ? q.right + 8 : 0 }      // windows keep clear of the lists on the left
  function win(id, title, width, height, draw, wants, side) {
    if (open.has(id)) { const w = open.get(id); w.el.style.zIndex = ++top; return w }
    const w = {id, el: h('div', 'g-win'), body: h('div', 'g-body'), wants, draw}
    const head = h('div', 'g-head', w.title = h('b', '', title), h('i', 'spin'), h('i', 'g-drag'), btn('g-x', () => close(id))); head.lastChild.setAttribute('aria-label', 'Close')
    w.el.append(head, w.body); w.el.style.width = width + 'px'; w.el.style.zIndex = ++top; D.body.append(w.el); w.el.onpointerdown = () => { w.el.style.zIndex = ++top }
    w.fit = () => {
      const small = innerWidth < 700, z = small ? Math.max(.62, Math.min(1, innerWidth / Math.min(width, 560))) : Math.min(1, (innerWidth - 24 - lists()) / width, (innerHeight - 24) / height); w.z = z; w.el.classList.toggle('small', small); w.el.style.zoom = z
      w.el.style.width = small ? innerWidth / z + 'px' : width + 'px'; w.el.style.maxHeight = (small ? innerHeight * .8 : innerHeight - 12) / z + 'px'
      const W = small ? innerWidth : width * z, H = Math.min(innerHeight - 12, w.el.offsetHeight * z || height * z); w.x = small ? 0 : side ? lists() || 14 : Math.max((innerWidth - W) / 2, lists() && lists() + 4); w.y = small ? innerHeight - Math.min(H, innerHeight * .8) : side ? Math.max(8, Math.min(60, innerHeight - H - 8)) : Math.max(6, (innerHeight - H) / 2); w.put()
    }
    w.settle = () => { if (!w.moved && (w.el.classList.contains('small') || w.y + w.el.offsetHeight * w.z > innerHeight - 4)) w.fit() }      // it grew when its numbers came in
    w.put = () => { w.el.style.left = w.x / w.z + 'px'; w.el.style.top = w.y / w.z + 'px' }
    head.onpointerdown = e => { if (e.target.closest('button')) return; head.setPointerCapture(e.pointerId); const ox = e.clientX - w.x, oy = e.clientY - w.y; head.onpointermove = q => { w.moved = true; w.x = Math.max(60 - w.el.offsetWidth * w.z, Math.min(innerWidth - 60, q.clientX - ox)); w.y = Math.max(0, Math.min(innerHeight - 30, q.clientY - oy)); w.put() } }
    head.onpointerup = head.onpointercancel = () => { head.onpointermove = null }
    w.draw = w => { draw(w); w.el.classList.toggle('busy', w.wants().some(lack)) }      // the sign in the title stays until everything it asked for is there
    open.set(id, w); w.draw(w); w.fit(); marks(); return w
  }
  function close(id, _) { const w = open.get(id); if (!w) return; w.el.remove(); open.delete(id); w.gone?.(); marks() }
  addEventListener('resize', () => open.forEach(w => w.fit()))
  addEventListener('keydown', e => { if (e.key === 'Escape' && open.size) close([...open.values()].sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0].id) })
  const wins = k => data.get(JSON.stringify(k)), lack = k => wins(k) === undefined, wait = (t = 'Loading') => h('div', 'g-wait', h('i', 'spin'), t), graph = (c, k) => h('div', 'g-gbox', c, lack(k) ? wait('Loading the graph') : ''), redraw = k => { for (const w of open.values()) if (w.wants().some(q => q[0] === k)) { const l = [...w.el.querySelectorAll('.g-scroll')].map(e => e.scrollTop); w.draw(w); w.settle(); w.el.querySelectorAll('.g-scroll').forEach((e, i) => { e.scrollTop = l[i] ?? 0 }) } }

  // ---- electric network info ----
  const TIMES = ['5s', '1m', '10m', '1h', '10h', '50h', '250h', '1000h', 'All'], SPAN = [5, 60, 600, 3600, 36000, 180000, 900000, 3600000], net = {s: 1, x: 0, y: 0, p: 1}
  const at = () => [net.s, net.x, net.y, net.p]
  function power(x, y) {
    net.s = M.surf(); net.x = Math.round(x * 10) / 10; net.y = Math.round(y * 10) / 10
    const w = win('power', T('gui-electric-network', 'title'), 1740, 930, drawPower, () => net.p < 9 ? [['power', ...at()], ['graph', ...at()]] : [['power', ...at()]]); w.draw(w)
  }
  function drawPower(w) {
    const d = wins(['power', ...at()]) ?? w.old; if (d && !d.gone) w.old = d
    const gr = wins(['graph', ...at()]), E = 'gui-electric-network', f = d?.flow ?? {}, lists = [0, 1, 2].map(i => arr(d?.lists?.[i]).sort((a, b) => b[1] - a[1] || b[2] - a[2]))
    if (d?.gone) { w.body.replaceChildren(h('div', 'g-shallow g-pad', 'There is no electric network here yet.')); return }
    const need = (f.maximum_consumption ?? 0) * 60, got = need * (f.consumption_satisfaction ?? 0), most = (f.maximum_production ?? 0) * 60, used = most * (f.production_satisfaction ?? 0), full = f.accumulator_capacity ?? 0, has = f.accumulator_energy ?? 0
    const box = (k, a, b, unit, c) => { const e = h('div', 'g-shallow g-pad', h('b', 'g-h2', T(E, k)), bar(`${si(a, unit)} / ${si(b, unit)}`, b ? a / b : 0, c)); e.title = T(E, k === 'production-label' ? 'production-tooltip' : k + '-tooltip'); return e }
    const heads = [T(E, 'consumption'), T(E, 'production'), T(E, 'accumulator-charge')], unit = i => i === 2 || net.p === 9 ? 'J' : 'W', k = i => i === 2 || net.p === 9 ? 1 : 60
    const cols = lists.map((l, i) => {
      const c = h('canvas', 'g-graph'); chart(c, l, arr(gr)[i], k(i)); const m = Math.max(...l.map(q => q[1]), 1e-9)
      const rows = l.map(([n, v, c], j) => { const e = h('div', 'g-row', slot(n, c, find(n) ? undefined : 'entity'), thin(v / m, rgb(G.lines[j % G.lines.length])), h('span', '', si(v * k(i), unit(i)))); return hint(e, n, 'entity') })
      return h('div', 'g-shallow', h('div', 'g-pad', h('b', 'g-h2', heads[i]), net.p < 9 ? graph(c, ['graph', ...at()]) : c), h('div', 'g-rows g-scroll', ...(d ? rows : [wait()])))
    })
    const times = h('div', 'g-times', ...TIMES.map((t, i) => btn('g-btn' + (net.p === i + 1 ? ' on' : ''), () => { net.p = i + 1; w.draw(w) }, t)))
    w.body.replaceChildren(h('div', 'g-three', box('satisfaction', got, need, 'W', level(f.consumption_satisfaction ?? 1)), box('production-label', used, most, 'W', 'rgb(43,227,39)'), box('accumulator-charge', has, full, 'J', 'rgb(43,227,39)')), times, h('div', 'g-three', ...cols))
  }
  function chart(c, l, g, k, p = net.p) {
    const w = 556, hh = 200, q = Math.min(2, devicePixelRatio || 1); c.width = w * q; c.height = hh * q; const x = c.getContext('2d'); x.scale(q, q); x.fillStyle = 'rgba(13,13,13,.9)'; x.fillRect(0, 0, w, hh)
    const rows = l.slice(0, G.lines.length).map(r => arr(g?.[r[0]]).map(Number)), m = Math.max(...rows.flat(), 0) * k || 1, L = 44, B = 18, W = w - L - 6, H = hh - B - 8; x.font = '11px Titillium'; x.fillStyle = 'rgb(100,100,100)'; x.strokeStyle = 'rgba(100,100,100,.28)'; x.lineWidth = 1
    x.textAlign = 'right'; x.textBaseline = 'middle'; for (let i = 0; i <= 7; i++) { const y = 8 + H - H * i / 7; x.fillText(i ? si(m * i / 7).replace(' ', '') : '0', L - 5, y); x.beginPath(); x.moveTo(L, Math.round(y) + .5); x.lineTo(L + W, Math.round(y) + .5); x.stroke() }
    const s = SPAN[p - 1] ?? 0, u = s >= 36000 ? 3600 : s >= 600 ? 60 : 1; x.textAlign = 'center'; x.textBaseline = 'top'; for (let i = 0; i <= 14; i++) { const X = Math.round(L + W * i / 14) + .5, v = s / u * (1 - i / 14); if (s) x.fillText(v >= 10 ? Math.round(v) : +v.toFixed(1), X, hh - B + 3); x.beginPath(); x.moveTo(X, 8); x.lineTo(X, 8 + H); x.stroke() }
    x.lineWidth = 1.2; x.lineJoin = 'round'; for (let j = rows.length - 1; j >= 0; j--) { const r = rows[j]; if (!r.length) continue; x.strokeStyle = rgb(G.lines[j]); x.beginPath(); r.forEach((v, i) => { const X = L + W - W * i / (r.length - 1), Y = 8 + H - H * v * k / m; i ? x.lineTo(X, Y) : x.moveTo(X, Y) }); x.stroke() }
  }

  // ---- technologies ----
  let pick = null; const techs = () => wins(['techs']) ?? {}, now = () => wins(['research']) ?? {}
  function state(n) { const t = techs()[n]; if (!t) return 'no'; if (t[0] === 2) return 'done'; if (t[0] === 1) return 'can'; const q = arr(now().queue).map(r => r[0]); return q.length && G.techs[n].pre.every(p => techs()[p]?.[0] === 2 || q.includes(p)) ? 'next' : 'no' }
  function card(n, big, lv) {
    const t = G.techs[n]; if (!t) return h('div'); const s = state(n), e = btn(`g-tech ${s}${big ? ' big' : ''}${n === pick ? ' on' : ''}`, () => { pick = n; const w = open.get('tech'); w.jump = true; w.draw(w) }, pic(t.i, big ? 128 : 64)), L = lv ?? techs()[n]?.[1]
    if (t.up) e.append(h('b', 'lv', String(L ?? 1))); const f = h('span', 'ft', ...t.ing.slice(0, big ? 14 : 12).map(q => pic(find(q[0]), 16))); if (t.trigger) f.append(pic(find(t.trigger[1], 'entity') ?? find(t.trigger[1]), 16)); if (t.ing.length > 5) f.style.setProperty('--o', `-${Math.min(12, (t.ing.length * 16 - (big ? 126 : 64)) / (t.ing.length - 1))}px`); e.append(f)
    const p = arr(now().queue)[0]?.[0] === n ? now().progress : techs()[n]?.[2]; if (p > 0 && s !== 'done') { const b = h('i', 'pg'); b.style.setProperty('--p', p); e.append(b) } return hint(e, n, 'technology')
  }
  const STATUS = {done: 'Researched', can: 'Available', next: 'Available', no: 'Not available'}
  function research() { win('tech', T('gui-technology-queue', 'title'), 1332, 846, drawTech, () => [['research'], ['techs']]) }
  function drawTech(w) {
    const q = arr(now().queue), all = techs(), rank = {can: 0, next: 1, no: 2, done: 3}, shown = Object.keys(G.techs).filter(n => all[n])
    if (!pick || !G.techs[pick]) pick = q[0]?.[0] ?? shown.find(n => all[n][0] === 1) ?? null
    const queue = h('div', 'g-queue', ...q.slice(0, 7).map(r => card(r[0], false, r[1])))
    const t = G.techs[pick], info = h('div', 'g-shallow g-info')
    if (t) {
      const units = q.find(r => r[0] === pick)?.[2] ?? all[pick]?.[3] ?? 0, cost = h('div', 'g-line'), P = 'gui-technology-preview'
      if (t.trigger) cost.append(h('span', '', cap(t.trigger[0]) + ': '), slot(t.trigger[1], t.trigger[2]), h('span', '', name(t.trigger[1])))
      else { cost.append(h('div', 'g-cost', ...t.ing.map(r => { const e = h('span', '', pic(find(r[0]), 32), h('b', '', r[1])); return hint(e, r[0]) }), h('i', 'g-clock'), h('span', '', String(t.time)))); if (units) cost.append(h('span', '', '× ' + units.toLocaleString('en'))) }
      const fx = t.fx.filter(f => f[0] !== 'nothing').map(f => { if (f[0] === 'unlock-recipe') { return slot(f[1], undefined, 'recipe') } if (f[0] === 'unlock-space-location') return slot(f[1], undefined, 'planet')
        const v = f[2]; return h('span', 'g-fx', `${cap(f[0])}${f[1] ? ` (${name(f[1], 'm', 'e', 'r')})` : ''}${typeof v === 'number' ? ': +' + (v % 1 || /speed|damage|productivity|attack|force/.test(f[0]) ? Math.round(v * 100) + '%' : v) : ''}`) })
      info.append(card(pick, true), h('div', 'g-text g-scroll', h('b', '', t.trigger ? 'Research trigger' : 'Cost'), cost, fx.length ? h('b', '', T(P, 'effects')) : '', fx.length ? h('div', 'g-line', ...fx) : '', t.d ? h('p', '', plain(t.d)) : ''))
    }
    const list = h('div', 'g-list g-scroll', lack(['techs']) ? wait() : '', ...shown.sort((a, b) => rank[state(a)] - rank[state(b)] || G.techs[a].ing.length - G.techs[b].ing.length || (G.techs[a].o < G.techs[b].o ? -1 : 1)).map(n => card(n)))
    const tree = h('div', 'g-tree g-scroll'); const left = h('div', 'g-left', queue, h('b', 'g-h1', t ? `${name(pick, 't')}${t.up && all[pick] ? '' : ''} (${STATUS[state(pick)]})` : ''), info, h('b', 'g-h1', T('gui-technologies-list', 'title')), list)
    w.body.replaceChildren(h('div', 'g-cols', left, h('div', 'g-right', h('b', 'g-h1', T('gui-technology', 'graph-title')), tree)))
    if (t) { grow(tree, all); if (w.jump !== false) { w.jump = false; requestAnimationFrame(() => { const m = tree.querySelector('.big'); if (m) tree.scrollTo((tree.scrollWidth - tree.clientWidth) / 2, m.offsetTop - 210) }) } }
    after.push(() => { const c = D.createElement('canvas'); c.width = 160; c.height = 170; c.getContext('2d').drawImage(cv, cv.width * .3, 0, cv.width * .4, cv.height, 0, 0, 160, 170); w.back = c.toDataURL('image/jpeg', .7); tree.style.setProperty('--back', `url(${w.back})`) }); if (w.back) tree.style.setProperty('--back', `url(${w.back})`)
  }
  function grow(box, all) {      // what is needed above, what it opens below
    const rows = [[pick]], seen = new Set([pick]), kids = {}; for (const n in all) for (const p of G.techs[n]?.pre ?? []) (kids[p] ??= []).push(n)
    let cur = [pick]; for (let i = 0; i < 4 && cur.length; i++) { cur = [...new Set(cur.flatMap(n => G.techs[n].pre))].filter(n => G.techs[n] && all[n] && !seen.has(n)).slice(0, 10); cur.forEach(n => seen.add(n)); if (cur.length) rows.unshift(cur) }
    const mid = rows.length - 1; cur = [pick]; for (let i = 0; i < 3 && cur.length; i++) { cur = [...new Set(cur.flatMap(n => kids[n] ?? []))].filter(n => G.techs[n] && !seen.has(n)).slice(0, 10); cur.forEach(n => seen.add(n)); if (cur.length) rows.push(cur) }
    const W = Math.max(box.clientWidth - 24 || 740, ...rows.map(r => r.length * 78 + 20)), pos = {}; let y = 24; const lay = h('div', 'g-lay')
    rows.forEach((r, i) => { const big = i === mid, cw = big ? 136 : 72, ch = big ? 168 : 100, step = big ? cw : 78, x0 = (W - (r.length * step - (step - cw))) / 2; r.forEach((n, j) => { const e = card(n, big); e.style.left = x0 + j * step + 'px'; e.style.top = y + 'px'; pos[n] = [x0 + j * step + cw / 2, y, y + ch]; lay.append(e) }); y += ch + 34 })
    const NS = 'http://www.w3.org/2000/svg', svg = D.createElementNS(NS, 'svg'); svg.setAttribute('width', W); svg.setAttribute('height', y)
    let path = ''; for (const n in pos) for (const p of G.techs[n].pre) if (pos[p] && pos[p][2] < pos[n][1]) { const [a, , b] = pos[p], [c, d] = pos[n], m = d - 17; path += `M${a} ${b}V${m}H${c}V${d}` }
    const e = D.createElementNS(NS, 'path'); e.setAttribute('d', path); svg.append(e); lay.prepend(svg); lay.style.width = W + 'px'; lay.style.height = y + 'px'; box.append(lay)
  }

  // ---- schedules, trains and platforms ----
  function condition(c) {
    const W = 'gui-train-wait-condition-description', t = c.t, sig = () => [hint(pic(find(c.sig, c.kind), 20), c.sig, c.kind), ` ${c.op ?? ''} `, c.sig2 ? hint(pic(find(c.sig2), 20), c.sig2) : (c.n ?? 0).toLocaleString('en')], sec = Math.round((c.ticks ?? 0) / 60)
    const lab = {time: ['time-condition', sec], inactivity: ['inactivity-condition', sec], full: ['full-condition'], empty: ['empty-condition'], not_empty: ['not-empty-condition'], robots_inactive: ['robots-inactive-condition'], passenger_present: ['passenger-present'], passenger_not_present: ['passenger-not-present'], fuel_full: ['fuel-full'], destination_full_or_no_path: ['destination-full-or-no-path'], damage_taken: ['damage-taken'],
      specific_destination_full: ['specific-destination-full', c.station], specific_destination_not_full: ['specific-destination-not-full', c.station], at_station: ['at-station', c.station], not_at_station: ['not-at-station', c.station], any_planet_import_zero: ['any-planet-import-zero']}[t]
    if (['item_count', 'fluid_count', 'circuit', 'fuel_item_count_all', 'fuel_item_count_any'].includes(t)) return h('span', 'g-flex', {item_count: 'Cargo: ', fluid_count: 'Fluid: ', circuit: 'Circuit: '}[t] ?? 'Fuel: ', ...(c.sig ? sig() : ['—']))
    if (t.startsWith('request_')) return h('span', 'g-flex', say(W, t.replace(/_/g, '-'), ''), c.sig ? hint(pic(find(c.sig, c.kind), 20), c.sig, c.kind) : '')
    return rich(lab ? say(W, ...lab) : T(W, t.replace(/_/g, '-')) || cap(t))
  }
  function schedule(p) {
    const box = h('div', 'g-plan g-scroll'); arr(p?.records).forEach((r, i) => {
      const planet = G.icons['p:' + r.name]; box.append(h('div', 'g-stop' + (i + 1 === p.current ? ' on' : '') + (r.temporary ? ' temp' : ''), h('i', 'g-play'), planet ? hint(pic(planet, 24), r.name, 'planet') : '', planet ? name(r.name, 'p') : rich(r.name ?? '—')))
      arr(r.w).forEach((c, j) => box.append(h('div', 'g-cond', j ? h('em', '', c.both ? T('gui-train-wait-condition-description', 'and') : T('gui-train-wait-condition-description', 'or')) : '', h('span', 'g-box', condition(c)))))
    }); return box
  }
  const LIGHTS = {on_the_path: 'working', wait_station: 'working', arrive_station: 'working', arrive_signal: 'working', wait_signal: 'yellow', destination_full: 'yellow', no_path: 'notworking', no_schedule: 'notworking', manual_control: 'yellow', manual_control_stop: 'notworking'}
  function trainSays(t, to) {
    const Q = 'gui-train-state'; switch (t.st) { case 'wait_station': return say(Q, 'waiting-at', t.at ?? to); case 'no_path': return say(Q, 'no-path-to', to); case 'destination_full': return say(Q, 'destination-full', to); case 'no_schedule': return say(Q, 'no-schedule'); case 'manual_control_stop': return say(Q, 'manually-stopped'); case 'manual_control': return say(Q, 'manually-driving')
      case 'wait_signal': return 'Waiting at signal'; default: return say(Q, 'heading-to', to, t.left ?? '').replace(/ \[m\]/, '') } }
  const view = () => { const c = h('canvas', 'g-view'); c.width = 520; c.height = 260; return c }
  let tid = null, tab = 'trains'
  function train(i) { tid = i; close('train'); const w = win('train', name('locomotive', 'e'), 940, 640, drawTrain, () => [['train', tid]], true); w.gone = () => { path = []; ver++; M.setFollow(null) }; w.watch = true }
  function drawTrain(w) {
    const t = wins(['train', tid]); if (!t) { w.body.replaceChildren(h('div', 'g-shallow g-pad', wait())); return }
    if (t.gone) { w.body.replaceChildren(h('div', 'g-shallow g-pad', 'This train is gone.')); path = []; ver++; return }
    const to = arr(t.plan?.records)[(t.plan?.current ?? 1) - 1]?.name; w.view ??= view(); const L = [...arr(t.items), ...arr(t.fluids).map(f => [f[0], f[1], null, 'fluid'])]
    w.body.replaceChildren(h('div', 'g-cols', h('div', 'g-shallow g-pad', h('div', 'g-line', light(LIGHTS[t.st] ?? 'inactive'), rich(trainSays(t, to))), w.view, h('div', 'g-cars', ...arr(t.cars).map(c => { const e = pic(find(c[0]), 40); e.title = name(c[0], 'e'); return e })), h('div', 'g-line dim', `${t.speed} km/h`, t.group ? h('span', '', ' · ', rich(t.group)) : '', ` · ${t.manual ? 'Manual' : 'Automatic'}`),
      h('b', 'g-h2', T('gui-train', 'cargo')), slots(arr(t.fuel)), h('b', 'g-h2', 'Cargo'), slots(L, 3)), h('div', 'g-shallow g-pad', h('b', 'g-h2', T('gui-train', 'schedule')), schedule(t.plan))))
    path = []; for (let i = 0, p = arr(t.path); i + 3 < p.length; i += 2) path.push(p[i], p[i + 1], p[i + 2], p[i + 3]); ver++
  }
  function trains() { win('trains', T('gui-trains', 'title'), 760, 660, drawTrains, () => [['trains']]) }
  function drawTrains(w) {
    const l = arr(wins(['trains'])), Q = 'gui-trains', by = (k) => { const m = new Map(); for (const t of l) { const n = t[k]; if (n) m.set(n, [...m.get(n) ?? [], t]) } return [...m].sort((a, b) => a[0] < b[0] ? -1 : 1) }
    const go = t => { if (t.s) M.go(t.s, t.x, t.y); M.near(12); train(t.i); close('trains') }, row = t => btn('g-item', () => go(t), light(LIGHTS[t.st] ?? 'inactive'), pic(find('locomotive'), 28), h('span', 'grow', rich(trainSays(t, t.to ?? ''))), t.group ? h('em', '', rich(t.group)) : '', h('em', '', `×${t.n}`))
    const body = tab === 'trains' ? l.map(row) : by(tab === 'stations' ? 'to' : 'group').flatMap(([n, ts]) => [h('div', 'g-sub', rich(n), h('em', '', `[${ts.length}]`)), ...ts.map(row)])
    w.body.replaceChildren(h('div', 'g-tabs', ...['trains', 'stations', 'groups'].map(k => btn('g-tab' + (tab === k ? ' on' : ''), () => { tab = k; w.draw(w) }, T(Q, k + '-tab')))), h('div', 'g-shallow g-pad g-tall', h('div', 'g-deep g-items g-scroll', ...(body.length ? body : [lack(['trains']) ? wait() : h('p', 'g-pad dim', T(Q, 'no-trains'))]))))
  }
  let pid = null
  function platforms() { const w = win('platforms', T('gui-space-platforms', 'title'), 1240, 720, drawPlatforms, () => [['platforms']]); w.watch = 'platform' }
  const PSTATE = {waiting_for_starter_pack: 'space-platform-not-created-yet', starter_pack_requested: 'space-platform-starter-pack-requested', starter_pack_on_the_way: 'space-platform-waiting-for-deliver-of-starter-pack'}
  function drawPlatforms(w) {
    const l = arr(wins(['platforms'])); if (!l.some(p => p.i === pid)) pid = l[0]?.i ?? null; const p = l.find(q => q.i === pid), Q = 'gui-space-platform'
    const words = q => q.to ? `${name(q.from, 'p')} → ${name(q.to, 'p')}` : q.at ? say('gui-space-platforms', 'stopped-at', name(q.at, 'p')) : PSTATE[q.st] ? plain(T('gui-space-platforms', PSTATE[q.st])) : cap(q.st?.replace(/_/g, '-')), lamp = q => q.st === 'on_the_path' || q.st === 'waiting_at_station' || q.st === 'waiting_for_departure' ? 'working' : q.st === 'no_path' || q.st === 'no_schedule' ? 'notworking' : 'yellow'
    const list = h('div', 'g-deep g-items g-scroll', ...l.map(q => btn('g-item' + (q.i === pid ? ' on' : ''), () => { pid = q.i; w.draw(w) }, light(lamp(q)), pic(find(q.at ?? q.last ?? 'space-platform-hub', 'planet') ?? find('space-platform-hub'), 28), h('span', 'grow', rich(q.name))))); if (!l.length) list.append(lack(['platforms']) ? wait() : h('p', 'g-pad dim', 'No space platforms yet.'))
    const cols = [h('div', 'g-shallow g-pad', h('b', 'g-h2', T('gui-space-platforms', 'overview')), list)]
    if (p) {
      const facts = [[T(Q, 'speed'), `${p.speed} km/s`], [T(Q, 'mass'), `${p.mass.toLocaleString('en')} t`], [T(Q, 'damage'), String(p.damage)]]
      const mid = h('div', 'g-shallow g-pad', h('div', 'g-line', light(lamp(p)), p.paused ? 'Paused' : words(p)), h('div', 'g-line g-route', pic(find(p.from ?? p.at ?? p.last, 'planet'), 40), thin(p.to ? p.far : 0, 'rgb(43,227,39)'), p.to ? pic(find(p.to, 'planet'), 40) : ''), h('div', 'g-facts', ...facts.map(f => h('span', '', f[0] + ': ', h('b', '', f[1])))), slots(arr(p.items), 8))
      if (p.s) mid.append(btn('g-btn', () => { M.go(p.s, 0, 0); M.near(10); close('platforms') }, T('gui-space-platforms', 'view')))
      cols.push(mid, h('div', 'g-shallow g-pad', h('b', 'g-h2', rich(p.name)), schedule(p.plan)))
    }
    w.body.replaceChildren(h('div', 'g-cols hub', ...cols))
  }

  // ---- the box beside the mouse, for the space map and the lists of planets and platforms ----
  const beside = h('div', 'g-beside'); beside.hidden = true; D.body.append(beside); let tell = null, peek = false, evo = []
  const place = e => { const r = beside.getBoundingClientRect(); beside.style.left = Math.max(8, e.clientX + 18 + r.width > innerWidth - 8 ? e.clientX - r.width - 14 : e.clientX + 18) + 'px'; beside.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY + 16)) + 'px' }
  function retell() { if (!tell) return; const l = tell.what(); beside.hidden = !l; if (!l) return; beside.replaceChildren(...l.filter(Boolean)); place(tell.at) }
  function pointed(e, what, live) {      // shows what() while the mouse is on e
    e.addEventListener('pointerenter', q => { if (q.pointerType === 'touch') return; learn(); peek = !!live; tell = {what, at: q, e}; retell() }); e.addEventListener('pointermove', q => { if (tell?.e === e) { tell.at = q; place(q) } }); e.addEventListener('pointerleave', () => { if (tell?.e === e) hush() }); return e
  }
  const hush = () => { tell = null; peek = false; beside.hidden = true }, topic = (...t) => h('div', 'g-topic', ...t), fact = (a, ...b) => h('div', '', h('b', '', a + ': '), ...b), small = n => pic(find(n, 'planet'), 20)
  function planetBox(n) {
    const p = facts?.p?.[n]; if (!p) return [topic(name(n, 'p')), facts ? null : wait()]; const l = arr(p.rows).map(r => fact(...r)), last = p.rows.at(-1)?.[0] === 'Solar power in space' ? l.pop() : null, s = M.worlds().find(q => q.planet === n), v = evo.find(q => q.i === s?.i)?.evo
    return [topic(name(n, 'p')), p.d && h('div', 'g-story', plain(p.d)), h('div', 'g-lines', ...l, v !== undefined && fact('Evolution factor', (v / 100).toFixed(4)), p.has?.length ? fact('Contains', h('div', 'g-line g-tight', ...p.has.map(m => m.startsWith('f:') ? find(m.slice(2), 'fluid') : find(m, 'entity')).filter(Boolean).map(q => pic(q, 28)))) : '', last)]
  }
  const km = v => Math.round(v).toLocaleString('en').replace(/,/g, ' ') + ' km', fleet = () => arr(wins(['platforms']))
  function shipBox(p) {
    if (!p) return [wait()]; const long = p.long || 0
    return [topic(rich(p.name)), h('div', 'g-lines', p.to ? h('div', 'g-line', small(p.from), name(p.from, 'p') + ' – ', small(p.to), name(p.to, 'p')) : p.at ? h('div', 'g-line', small(p.at), say('gui-space-platforms', 'stopped-at', name(p.at, 'p'))) : '', p.to ? bar(km(long * (p.far ?? 0)), p.far, 'rgb(0,240,0)') : '', fact('Speed', `${(p.speed ?? 0).toFixed(2)} km/s`), fact('Mass', `${q3(p.mass)} tons`), p.paused ? fact('Status', 'Paused') : '', fact('Damage taken', String(p.damage ?? 0)))]
  }

  // ---- the space map, as the game draws it: true distances, curved routes, every platform. Uses the platform list, nothing more is asked ----
  function space() {
    const P = G.space ?? {at: {}, ways: []}, w = win('space', 'Space map', 1240, 720, drawSpace, () => [['platforms'], ['techs']]); if (w.stage) return; w.watch = 'platform'; w.gone = hush
    const stage = w.stage = h('div', 'g-space'), sv = D.createElementNS(NS, 'svg'), put = (t, cls) => { const e = D.createElementNS(NS, t); if (cls) e.setAttribute('class', cls); sv.append(e); return e }, v = w.v = {x: 26, y: 0, k: 14}; w.body.replaceChildren(h('div', 'g-deep', stage)); stage.append(sv)
    const polar = (d, o) => { const a = o * 2 * Math.PI; return [d * Math.sin(a), -d * Math.cos(a)] }
    w.along = (a, b, f) => { const [p, q] = [P.at[a], P.at[b]]; let t = q[1] - p[1]; t -= Math.round(t); return polar(p[0] + (q[0] - p[0]) * f, p[1] + t * f) }      // routes bend around the star
    const orbits = Object.values(P.at).filter(q => q[3]).map(q => [put('circle'), q[0]]), at = n => M.worlds().find(s => s.planet === n), away = s => { if (s && !w.dragged) { M.go(s, 0, 0); close('space') } }
    const star = G.icons['s:star'] && pic(G.icons['s:star'], 256); if (star) { star.classList.add('g-star'); stage.append(star) }
    w.ways = P.ways.filter(q => P.at[q[0]] && P.at[q[1]]).map(([a, b, long]) => { const line = put('path', 'way'), wide = put('path', 'wide'); wide.onpointerenter = () => line.classList.add('hot'); wide.onpointerleave = () => line.classList.remove('hot'); pointed(wide, () => [topic('Space route from ', small(a), name(a, 'p') + ' to ', small(b), name(b, 'p')), h('div', 'g-lines', fact('Length', km(long)))]); return [line, a, b, wide] })
    w.balls = Object.keys(P.at).map(n => { const e = pointed(btn('g-ball', () => away(at(n)?.i), pic(G.icons['s:' + n], 128)), () => planetBox(n)), t = h('span', 'g-called', name(n, 'p')); e.setAttribute('aria-label', name(n, 'p')); stage.append(e, t); return [e, n, t] }); w.ships = h('div'); stage.append(w.ships)
    w.place = () => { const W = stage.clientWidth, H = stage.clientHeight, X = x => W / 2 + (x - v.x) * v.k, Y = y => H / 2 + (y - v.y) * v.k, ring = n => Math.max(9, .72 * P.at[n][2] * v.k)
      for (const [e, r] of orbits) { e.setAttribute('cx', X(0)); e.setAttribute('cy', Y(0)); e.setAttribute('r', r * v.k) }
      if (star) { star.style.zoom = v.k * 7.5 / 256 / .93; star.style.left = X(0) / star.style.zoom + 'px'; star.style.top = Y(0) / star.style.zoom + 'px' }
      for (const [e, a, b, wide] of w.ways) { const s = Math.hypot(...[0, 1].map(i => w.along(a, b, 1)[i] - w.along(a, b, 0)[i])) * v.k, p = Math.min(.45, ring(a) / s), q = 1 - Math.min(.45, ring(b) / s), d = 'M' + Array.from({length: 25}, (_, i) => { const t = w.along(a, b, p + (q - p) * i / 24); return `${X(t[0]).toFixed(1)} ${Y(t[1]).toFixed(1)}` }).join('L'); e.setAttribute('d', d); wide.setAttribute('d', d) }
      for (const [e, n, t] of w.balls) { const [x, y] = polar(P.at[n][0], P.at[n][1]), r = ring(n), a = (P.at[n][4] ?? .25) * 2 * Math.PI; e.style.width = e.style.height = 2 * r + 'px'; e.style.left = X(x) + 'px'; e.style.top = Y(y) + 'px'; e.firstChild.style.zoom = r * 1.36 / 128; t.style.left = X(x) + Math.sin(a) * (r + 7) + (w.docked?.has(n) ? 13 : 0) + 'px'; t.style.top = Y(y) - Math.cos(a) * (r + 7) + 'px' }
      for (const e of w.ships.children) { const q = e.spot, r = q.n ? ring(q.n) + 3 : 0, [x, y] = q.n ? polar(1, P.at[q.n][1]) : [0, 0]; e.style.left = X(q.x) + x * r + 'px'; e.style.top = Y(q.y) + y * r + 'px' } }
    w.spot = n => polar(P.at[n][0], P.at[n][1]); const grab = new Map(); let from = 0
    const zoomAt = (mx, my, k) => { k = Math.max(4, Math.min(90, k)); v.x += mx / v.k - mx / k; v.y += my / v.k - my / k; v.k = k; w.place() }, mid = (x, y) => { const r = stage.getBoundingClientRect(), z = r.width / stage.clientWidth || 1; return [(x - r.left) / z - stage.clientWidth / 2, (y - r.top) / z - stage.clientHeight / 2, z] }
    stage.onpointerdown = e => { grab.set(e.pointerId, [e.clientX, e.clientY]); if (grab.size === 1) { w.dragged = false; from = 0 } }; stage.onpointerup = stage.onpointercancel = stage.onpointerleave = e => { grab.delete(e.pointerId); from = 0 }
    stage.onpointermove = e => { const g = grab.get(e.pointerId); if (!g) return; const dx = e.clientX - g[0], dy = e.clientY - g[1]; if (!w.dragged && Math.hypot(dx, dy) < 5) return; w.dragged = true; hush(); grab.set(e.pointerId, [e.clientX, e.clientY])
      if (grab.size === 2) { const [a, b] = [...grab.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), [mx, my] = mid((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); if (from) zoomAt(mx, my, v.k * d / from); from = d; return }
      const z = mid(0, 0)[2]; v.x -= dx / v.k / z; v.y -= dy / v.k / z; w.place() }
    stage.onwheel = e => { e.preventDefault(); const [mx, my] = mid(e.clientX, e.clientY); zoomAt(mx, my, v.k * Math.exp(-e.deltaY * .0015)) }
    v.k = Math.min(stage.clientWidth / 62, stage.clientHeight / 44); drawSpace(w)
  }
  function drawSpace(w) {
    if (!w.stage) return; const l = fleet(), P = G.space?.at ?? {}, parked = new Map(), els = [], got = wins(['techs'])
    const known = n => { if (!got || M.worlds().some(s => s.planet === n)) return true; const t = Object.keys(G.techs).filter(k => G.techs[k].fx.some(f => f[0] === 'unlock-space-location' && f[1] === n)); return !t.length ? n !== 'shattered-planet' : t.some(k => got[k]?.[0] === 2) }
    for (const [e, n, t] of w.balls) { const k = !known(n); e.classList.toggle('unknown', k); t.classList.toggle('unknown', k) } for (const [e, a, b] of w.ways) e.classList.toggle('unknown', !known(a) || !known(b))
    const away = p => { if (!w.dragged && p.s) { M.go(p.s, 0, 0); M.near(10); close('space') } }
    for (const p of l) {
      if (p.to && P[p.from] && P[p.to]) { const f = p.far ?? 0, [x, y] = w.along(p.from, p.to, f), [a, b] = [w.along(p.from, p.to, Math.max(0, f - .01)), w.along(p.from, p.to, Math.min(1, f + .01))], e = btn('g-ship go', () => away(p)); e.style.setProperty('--a', Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI + 90 + (p.speed < 0 ? 180 : 0) + 'deg'); e.spot = {x, y}; e.setAttribute('aria-label', p.name); els.push(pointed(e, () => shipBox(fleet().find(q => q.i === p.i)), true)) }
      else { const n = p.at ?? p.last; if (P[n]) parked.set(n, [...parked.get(n) ?? [], p]) }
    }
    for (const [n, q] of parked) { const [x, y] = w.spot(n), e = btn('g-ship' + (q.length > 1 ? ' many' : ''), () => { if (w.dragged) return; if (q.length === 1) away(q[0]); else { close('space'); pid = q[0].i; platforms() } }); e.style.setProperty('--a', P[n][1] * 360 + 'deg'); e.spot = {x, y, n}; e.setAttribute('aria-label', q.map(p => p.name).join(', ')); els.push(pointed(e, () => q.length === 1 ? shipBox(fleet().find(p => p.i === q[0].i)) : [h('div', 'g-lines', ...q.map(p => h('div', '', rich(p.name))))])) }
    w.docked = parked; const over = tell && [...w.ships.children].find(e => e === tell.e)?.getAttribute('aria-label'); w.ships.replaceChildren(...els); if (over) { const e = els.find(q => q.getAttribute('aria-label') === over); if (e) { tell.e = e; retell() } else hush() } w.place()
  }

  // ---- overlays: pollution, turret coverage, logistic networks ----
  const on = new Proxy({}, {get: (_, k) => M.on(k)}); let ver = 1, path = [], made = null
  function join(boxes) {      // squares into separate rectangles, so nothing is darker where they overlap
    const xs = [...new Set(boxes.flatMap(b => [b[0], b[2]]))].sort((a, b) => a - b), ys = [...new Set(boxes.flatMap(b => [b[1], b[3]]))].sort((a, b) => a - b), out = []; let last = new Map()
    for (let j = 0; j + 1 < ys.length; j++) {
      const spans = boxes.filter(b => b[1] <= ys[j] && b[3] > ys[j]).map(b => [b[0], b[2]]).sort((a, b) => a[0] - b[0]), row = []; for (const s of spans) { const e = row.at(-1); if (e && s[0] <= e[1]) e[1] = Math.max(e[1], s[1]); else row.push([...s]) }
      const next = new Map(); for (const [a, b] of row) { const k = a + ',' + b, o = last.get(k); if (o) { o[3] += ys[j + 1] - ys[j]; next.set(k, o) } else { const q = [a, ys[j], b - a, ys[j + 1] - ys[j]]; out.push(q); next.set(k, q) } } last = next
    } return out
  }
  function rings(ts) {      // the outer edge of everything the turrets reach
    const out = [], near = new Map(), C = 64, inside = (t, x, y) => { const dx = x - t.x, dy = y - t.y, d = Math.hypot(dx, dy); if (d > t.r - .02 || d < t.m + .02) return false; if (t.w >= 1) return true; let a = Math.atan2(dy, dx) - t.a; a -= Math.round(a / (2 * Math.PI)) * 2 * Math.PI; return Math.abs(a) < t.w * Math.PI - .004 }
    const huge = ts.filter(t => t.r > 300); for (const t of ts) if (t.r <= 300) for (let x = Math.floor((t.x - t.r) / C); x <= (t.x + t.r) / C; x++) for (let y = Math.floor((t.y - t.r) / C); y <= (t.y + t.r) / C; y++) { const k = x * 1e5 + y; near.has(k) ? near.get(k).push(t) : near.set(k, [t]) }
    const line = (t, a, b, c, d) => { const x = (a + c) / 2, y = (b + d) / 2; for (const o of [...huge, ...near.get(Math.floor(x / C) * 1e5 + Math.floor(y / C)) ?? []]) if (o !== t && inside(o, x, y)) return; out.push(a, b, c, d) }
    for (const t of ts) { const N = Math.max(24, Math.min(400, Math.round(t.r * 3.2 * Math.min(1, t.w)))), from = t.w >= 1 ? 0 : t.a - t.w * Math.PI, all = Math.min(1, t.w) * 2 * Math.PI
      for (const r of t.m ? [t.r, t.m] : [t.r]) for (let i = 0; i < N; i++) { const a = from + all * i / N, b = from + all * (i + 1) / N; line(t, t.x + Math.cos(a) * r, t.y + Math.sin(a) * r, t.x + Math.cos(b) * r, t.y + Math.sin(b) * r) }
      if (t.w < 1) for (const a of [from, from + all]) for (let i = 0; i < 12; i++) { const p = t.m + (t.r - t.m) * i / 12, q = t.m + (t.r - t.m) * (i + 1) / 12; line(t, t.x + Math.cos(a) * p, t.y + Math.sin(a) * p, t.x + Math.cos(a) * q, t.y + Math.sin(a) * q) } }
    return out
  }
  function shapes(surf) {
    if (made?.at === surf && made.ver === ver) return made
    const rects = [], lines = [], f = c => c.slice(0, 3).map(v => v / 255), here = M.worlds().find(w => w.i === surf), kind = G.pollution.on[here?.name] ?? 'pollution', dust = G.pollution.colors[kind] ?? G.pollution.colors.pollution
    if (on.pollution) { const l = arr(wins(['pollution', surf])); for (let i = 0; i < l.length; i += 3) if (l[i + 2] >= G.pollution.min) rects.push([l[i] * 32, l[i + 1] * 32, 32, 32, ...f(dust), dust[3] * Math.min(1, l[i + 2] / G.pollution.max)]) }
    const m = arr(wins(['marks', surf]))
    if (on.electric) for (const r of join(arr(wins(['grid', surf])).filter(q => G.supply?.[q[0]]).map(([n, x, y]) => { const k = G.supply[n]; return [x - k, y - k, x + k, y + k] }))) rects.push([...r, .25, .6, 1, .2])
    if (on.logistic) for (const [i, c, a] of [[1, G.construction, .13], [0, G.logistic, .16]]) for (const r of join(m.filter(q => G.ports[q[0]]).map(q => { const n = G.ports[q[0]][i]; return [q[1] - n, q[2] - n, q[1] + n, q[2] + n] }).filter(b => b[2] > b[0]))) rects.push([...r, ...f(c), a])
    if (on.turret) lines.push({seg: rings(m.filter(q => G.ranges[q[0]]).map(q => { const [r, n, w] = G.ranges[q[0]]; return {x: q[1], y: q[2], r, m: n, w, a: q[3] / 16 * 2 * Math.PI - Math.PI / 2} })), tone: [...f(G.turret), 1], thick: 1.6})
    if (hits.length) { for (const q of hits) rects.push([Math.floor(q[0] / 32) * 32, Math.floor(q[1] / 32) * 32, 32, 32, 1, .62, .1, .1]); lines.push({seg: hits.flatMap(q => frame(q[0] - 2.5, q[1] - 2.5, q[0] + 2.5, q[1] + 2.5)), tone: [1, .7, .15, 1], thick: 2}) }
    if (picked?.box && !picked.move && open.has('entity')) lines.push({seg: frame(...picked.box), tone: [1, .8, .2, 1], thick: 1.6})
    if (path.length && open.has('train')) lines.push({seg: path, tone: [1, 1, 1, .9], thick: 1.8})
    return made = {at: surf, ver, v: `${surf}.${ver}`, rects, lines: lines.filter(l => l.seg.length)}
  }

  // ---- what never changes about a thing: shown in the panel on the left, together with what the game says right now ----
  let facts = null, asked = false
  const learn = async () => { if (asked) return; asked = true; try { const r = await fetch(SPRITES + 'about.json'); if (!r.ok) throw 0; facts = await r.json() } catch { facts = {i: {}, e: {}, r: {}, f: {}, p: {}} } const w = open.get('entity'); if (w) { w.draw(w); w.fit() } }
  setTimeout(learn, 4000)
  const much = a => Array.isArray(a) ? `${a[0]}–${a[1]}` : q3(a), good = (n, a, k, p) => h('div', 'g-line g-good', pic(find(n, k === 'f' ? 'fluid' : undefined), 24), h('b', '', `${much(a)} ×`), h('span', '', `${name(n, k)}${p < 1 ? ` (${+(p * 100).toFixed(2)}%)` : ''}`))
  function recipe(n) {
    const r = facts.r[n]; if (!r) return []; const same = r.out.length === 1 && r.out[0][1] === 1
    return [h('b', 'g-h2', 'Ingredients'), ...r.in.map(q => good(...q)), h('div', 'g-line g-good', h('i', 'g-clock'), h('b', '', `${+r.t.toFixed(2)} s`), h('span', '', 'Crafting time')), same ? '' : h('b', 'g-h2', 'Products'), ...(same ? [] : r.out.map(q => good(...q))), r.by.length ? h('b', 'g-h2', 'Made in') : '', r.by.length ? h('div', 'g-line g-tight', ...r.by.map(m => pic(find(m, 'entity') ?? find(m), 28))) : '']
  }
  const rows = l => arr(l).map(([a, b]) => row(a + ':', b)), blurb = t => t ? [rich(t.replace(/\[\/?(color|font)[^\]]*\]/g, ''))].map(e => { e.className = 'g-say'; return e }) : [], takes = l => l?.length ? [h('b', 'g-h2', 'Science packs'), h('div', 'g-line g-tight', ...l.map(n => pic(find(n), 28)))] : []
  function told(n, kind) {      // what never changes
    if (kind === 'technology') { const t = G.techs[n]; return t ? [...blurb(t.d), t.trigger ? row('Trigger:', cap(t.trigger[0])) : h('b', 'g-h2', 'Cost for each unit'), ...(t.trigger ? [] : [...t.ing.map(q => good(q[0], q[1], 'i')), row('Time:', `${t.time} s`)])] : [] }
    if (kind === 'recipe' && facts.r[n]) return [...blurb(facts.r[n].d), ...recipe(n)]
    if (kind === 'fluid') { const f = facts.f[n]; return f ? [...blurb(f.d), ...rows(f.rows), ...(f.r ? recipe(f.r) : [])] : [] }
    const it = kind === 'entity' ? null : facts.i[n], e = facts.e[it?.e ?? n]
    if (kind === 'planet') { const p = facts.p?.[n]; return p ? [...blurb(p.d), ...rows(p.rows)] : [] }
    if (kind === 'virtual') return []
    const more = o => [...arr(o?.sec).flatMap(([t, l]) => [h('b', 'g-h2', t), ...rows(l)]), ...(o?.ammo?.length ? [h('b', 'g-h2', 'Ammunition'), h('div', 'g-line g-tight', ...o.ammo.map(m => pic(find(m), 28)))] : []), ...(o?.gives ? [h('b', 'g-h2', 'Gives'), ...o.gives.map(q => good(...q))] : [])]
    return [...blurb(it?.d ?? e?.d), ...rows(it?.rows), it?.grows ? row('Grows into:', pic(find(it.grows, 'entity'), 20), name(it.grows, 'e')) : '', ...more(it), it?.spoil ? row('Spoils into:', pic(find(it.spoil), 20), name(it.spoil)) : '', ...rows(e?.rows), ...more(e), ...takes(e?.takes), ...(it?.r ? recipe(it.r) : []), it?.more ? h('b', 'g-h2', 'Other recipes') : '', it?.more ? h('div', 'g-line g-tight', ...it.more.map(q => pic(find(q, 'recipe'), 28))) : '']
  }
  // a click on any icon in a window opens it
  D.addEventListener('click', e => { let q = e.target; if (off || q === cv || q.closest?.('button')) return; while (q && q !== D.body && !tips.has(q)) q = q.parentElement; const t = q && tips.get(q); if (t) about(t[0], t[1]) })
  const corners = e => { if (e.move) e = {...e, q: Math.round(e.o * 4) & 3}; const b = S.sel[e.n] ?? [-.5, -.5, .5, .5], q = S.ents[e.n]?.t === 'electric-pole' ? 0 : e.q, [l, t, r, m] = [b, [-b[3], b[0], -b[1], b[2]], [-b[2], -b[3], -b[0], -b[1]], [b[1], -b[2], b[3], -b[0]]][q]; return [e.x + l, e.y + t, e.x + r, e.y + m] }

  const frame = (a, b, c, d) => [a, b, c, b, c, b, c, d, c, d, a, d, a, d, a, b]

  // ---- one building: what it does, what is inside, the signals on its wires ----
  let picked = null, hits = []; const lamp = {working: 'working', normal: 'working', fully_charged: 'working', charging: 'working', discharging: 'working', no_power: 'notworking', no_fuel: 'notworking', no_ammo: 'notworking', disabled: 'notworking', broken: 'notworking', frozen: 'notworking', no_recipe: 'notworking', networks_disconnected: 'notworking'}
  function about(n, kind, e, called) {      // e: where it stands on the map, for things that can be asked about
    learn(); close('entity', true); picked = {n, kind, ...e, s: M.surf(), box: e && corners(e)}; picked.live = !!e && !e.move && !/^(tree|simple-entity|cliff)$/.test(S.ents[n]?.t) && M.can('entity'); ver++
    const w = win('entity', called ?? (kind === 'technology' ? name(n, 't') : kind === 'fluid' ? name(n, 'f') : kind === 'recipe' ? name(n, 'r', 'i', 'f') : kind === 'planet' ? name(n, 'p') : kind === 'virtual' ? name(n, 'v') : kind === 'entity' ? name(n, 'e', 'i') : name(n)), 440, 420, drawEntity, () => picked.live ? [['entity', picked.s, picked.x, picked.y]] : [], true); w.gone = () => { ver++ }
  }
  const entity = e => about(e.n, 'entity', e, e.player?.name)
  const row = (a, ...b) => h('div', 'g-line g-kv', h('span', 'dim', a), h('span', 'g-flex', ...b)), pct = v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%', q3 = v => v >= 1e5 ? si(v) : v.toLocaleString('en')
  const BAGS = {chest: 'Contents', fuel: 'Fuel', burnt_result: 'Burnt', modules: 'Modules', source: 'Ingredients', input: 'Ingredients', result: 'Products', output: 'Products', ammo: 'Ammunition', trash: 'Trash', robot: 'Robots', material: 'Repair packs', main: 'Contents', dump: 'Leftovers', wagon: 'Cargo', unit: 'Cargo', rocket: 'Cargo'}, bag = k => { k = k.replace(/-/g, '_'); const f = Object.keys(BAGS).find(q => k === q || k.endsWith('_' + q)); return f ? BAGS[f] : cap(k.replace(/_/g, '-')) }
  function drawEntity(w) {
    const d = picked.live ? wins(['entity', picked.s, picked.x, picked.y]) : null, own = facts ? told(picked.n, picked.kind).filter(Boolean) : [wait()]
    w.body.replaceChildren(h('div', 'g-about g-scroll', !picked.live ? '' : !d ? h('div', 'g-shallow g-pad', wait('Asking the game')) : d.gone ? h('div', 'g-shallow g-pad', 'Nothing stands here any more.') : inside(d), own.length ? h('div', 'g-shallow g-pad', ...own) : ''))
  }
  function inside(d) {
    const st = d.st?.replace(/_/g, '-'), box = h('div', 'g-shallow g-pad g-info2'), add = (...e) => box.append(...e.filter(Boolean))
    add(h('div', 'g-line', pic(find(d.n, 'entity') ?? find(d.n), 48), h('span', 'grow', d.ghost ? 'Not built yet' : h('span', 'g-flex', d.st ? light(lamp[d.st] ?? (/^(no|missing|not|low|recipe|item)/.test(d.st) ? 'notworking' : /^(waiting|full|launching|preparing|out)/.test(d.st) ? 'yellow' : 'yellow')) : '', d.st ? plain(T('entity-status', st)) : ''), h('div', 'dim', [d.q && name(d.q, 'q'), d.by && 'Built by ' + d.by].filter(Boolean).join(' · ')))))
    if (d.recipe) add(h('div', 'g-line', slot(d.recipe, undefined, 'recipe'), h('span', 'grow', name(d.recipe, 'r', 'i', 'f'), thin(d.done, 'rgb(43,227,39)'))), row('Made so far', q3(d.made ?? 0)), row('Crafting speed', String(d.speed)))
    if (d.mines) add(row('Mining', pic(find(d.mines, 'entity') ?? find(d.mines), 20), name(d.mines, 'e'), d.left ? ` · ${q3(d.left)} left` : '')); if (d.amount) add(row('Amount', q3(d.amount)))
    if (d.health !== undefined && d.health < 1) add(row('Health', Math.round(d.health * 100) + '%')); if (d.energy !== undefined) add(h('div', 'g-line g-kv', h('span', 'dim', 'Energy'), thin(d.energy, d.energy < .5 ? 'rgb(218,69,53)' : 'rgb(43,227,39)'), h('span', '', d.stored !== undefined ? si(d.stored, 'J') : Math.round(d.energy * 100) + '%')))
    if (d.heat !== undefined) add(row('Temperature', Math.round(d.heat) + ' °C')); for (const [k, n] of [['speed_bonus', 'Speed'], ['productivity_bonus', 'Productivity'], ['consumption_bonus', 'Energy use'], ['pollution_bonus', 'Pollution']]) if (d[k]) add(row(n, pct(d[k])))
    if (d.kills !== undefined) add(row('Kills', q3(d.kills)), row('Damage dealt', q3(d.damage ?? 0)))
    for (const [n, v, m, t] of arr(d.fluids)) add(h('div', 'g-line', slot(n, undefined, 'fluid'), h('span', 'grow', `${name(n, 'f')} · ${q3(v)}${m ? ' / ' + q3(m) : ''}${t && t !== 15 && t !== 25 ? ` · ${t} °C` : ''}`, thin(m ? v / m : 1, `rgb(${(S.fluids[n]?.[0] ?? [.4, .6, 1]).map(c => 60 + c * 195)})`))))
    for (const [n, l] of arr(d.inv)) if (arr(l).length) add(h('b', 'g-h2', bag(n)), h('div', 'g-line g-tight', ...arr(l).map(q => slot(q[0], q[1]))))
    for (const g of arr(d.signals)) { const l = arr(g.l); add(h('b', 'g-h2 ' + (g.c === 1 ? 'red' : 'green'), `${g.c === 1 ? 'Red' : 'Green'} wire${g.out ? ' · output' : d.t.endsWith('combinator') && d.t !== 'constant-combinator' ? ' · input' : ''} · network ${g.id}${g.n > l.length ? ` · ${g.n} signals` : ''}`), l.length ? h('div', 'g-line g-tight', ...l.map(q => slot(q[0], q[1], q[3] === 'virtual' ? 'virtual' : q[3] === 'fluid' ? 'fluid' : undefined))) : h('div', 'dim', 'No signals')) }
    if (d.net && M.can('networks')) add(btn('g-btn', () => network(d.net), T('gui-logistic', 'network'))); if (d.t === 'electric-pole' && M.can('power')) add(btn('g-btn', () => power(picked.x, picked.y), T('gui-electric-network', 'title')))
    return box
  }

  // ---- robot networks ----
  let nid = null
  function network(i) { nid = i ?? nid; close('nets', true); win('nets', T('gui-logistic', 'logistic-networks'), 900, 640, drawNets, () => nid === null ? [['nets', M.surf()]] : [['nets', M.surf()], ['net', M.surf(), nid]]) }
  function drawNets(w) {
    const l = arr(wins(['nets', M.surf()])).sort((a, b) => b.cells - a.cells); if (!l.some(n => n.i === nid)) nid = l[0]?.i ?? nid; const d = nid !== null && wins(['net', M.surf(), nid]), called = n => n.name || `${T('gui-logistic', 'network')} ${n.i}`
    const list = h('div', 'g-deep g-items g-scroll', ...l.map(n => btn('g-item' + (n.i === nid ? ' on' : ''), () => { nid = n.i; w.draw(w) }, pic(find('roboport'), 28), h('span', 'grow', rich(called(n))), h('em', '', `${n.cells}`)))); if (!l.length) list.append(lack(['nets', M.surf()]) ? wait() : h('p', 'g-pad dim', T('gui-logistic', 'no-networks-on-surface')))
    const cols = [h('div', 'g-shallow g-pad', list)], at = l.find(n => n.i === nid)
    if (d && !d.gone) cols.push(h('div', 'g-shallow g-pad', h('div', 'g-facts', pic(find('logistic-robot'), 28), h('b', '', `${d.l[0]} / ${d.l[1]}`), pic(find('construction-robot'), 28), h('b', '', `${d.c[0]} / ${d.c[1]}`), h('span', 'dim', 'free / all'), pic(find('roboport'), 28), h('b', '', String(d.cells))), h('div', 'g-line dim', `${d.points[0]} provider, ${d.points[1]} storage, ${d.points[2]} requester chests`), h('b', 'g-h2', `${T('gui-logistic', 'items')}${d.kinds > arr(d.items).length ? ` (the ${arr(d.items).length} most stored of ${d.kinds})` : ''}`), slots(arr(d.items), 10), at ? btn('g-btn', () => { M.go(M.surf(), at.x, at.y); M.near(8); close('nets') }, 'Show on map') : ''))
    w.body.replaceChildren(h('div', 'g-cols nets', ...cols))
  }

  // ---- production, kills, pollution ----
  const KINDS = [['gui-production', 'items'], ['gui-production', 'fluids'], ['gui-kills', 'kills'], ['gui-production', 'pollution'], [null, 'Buildings']], pr = {k: 1, p: 3}
  function production() { win('prod', say('gui-production', 'title', M.title(M.worlds().find(q => q.i === M.surf()) ?? {name: ''})), 1240, 860, drawProd, () => pr.p < 9 ? [['prod', M.surf(), pr.k, pr.p], ['pgraph', M.surf(), pr.k, pr.p]] : [['prod', M.surf(), pr.k, pr.p]]) }
  function drawProd(w) {
    const d = wins(['prod', M.surf(), pr.k, pr.p]), gr = wins(['pgraph', M.surf(), pr.k, pr.p]), min = pr.p < 9 && SPAN[pr.p - 1] / 60, kind = pr.k === 2 ? 'fluid' : pr.k === 1 ? undefined : 'entity', heads = pr.k === 3 ? [T('gui-kills', 'kills'), T('gui-kills', 'loses')] : pr.k === 5 ? ['Built', 'Removed'] : [T('gui-production', 'production'), T('gui-production', 'consumption')]
    const tabs = h('div', 'g-tabs', ...KINDS.map(([a, b], i) => btn('g-tab' + (pr.k === i + 1 ? ' on' : ''), () => { pr.k = i + 1; w.draw(w) }, a ? T(a, b) : b))), times = h('div', 'g-times', ...TIMES.map((t, i) => btn('g-btn' + (pr.p === i + 1 ? ' on' : ''), () => { pr.p = i + 1; w.draw(w) }, t)))
    const cols = [0, 1].map(i => { const l = arr(d?.lists?.[i]).sort((a, b) => b[1] - a[1]), m = l[0]?.[1] || 1, c = h('canvas', 'g-graph'); chart(c, l, arr(gr)[i], 1, pr.p)
      return h('div', 'g-shallow', h('div', 'g-pad', h('b', 'g-h2', heads[i]), pr.p < 9 ? graph(c, ['pgraph', M.surf(), pr.k, pr.p]) : ''), h('div', 'g-rows g-scroll', ...l.slice(0, 200).map(([n, v], j) => { const e = h('div', 'g-row', slot(n, undefined, kind ?? undefined), thin(v / m, rgb(G.lines[j % G.lines.length])), h('span', '', si(min ? v / min : v) + (min ? '/m' : ''))); return hint(e, n, kind) }))) })
    w.body.replaceChildren(tabs, h('div', 'g-shallow g-pad g-stack', times, d ? h('div', 'g-three two', ...cols) : wait()))
  }

  // ---- alerts and the event log ----
  const ALERT = {entity_destroyed: 'destroyedicon', entity_under_attack: 'dangericon', turret_fire: 'dangericon', turret_out_of_ammo: 'ammoicon', train_out_of_fuel: 'fuelicon', not_enough_repair_packs: 'notenoughrepairpacksicon', not_enough_construction_robots: 'notenoughconstructionrobotsicon', no_material_for_construction: 'nobuildingmaterialicon', no_storage: 'nostoragespaceicon', no_platform_storage: 'noplatformstoragespaceicon', no_roboport_storage: 'noroboportstoragespaceicon', fluid_mixing: 'fluidmixingicon', train_no_path: 'nopathicon'}
  const badge = (k, z) => { const i = h('i', 'g-img'); i.style.cssText = `width:${z}px;height:${z}px;background-image:var(--g-${G.skin[ALERT[k]] ? ALERT[k] : 'warningicon'})`; return i }, called = k => T('alerts-config-gui', 'name-' + k), next = {}
  function alarms() {
    const d = M.on('alerts') ? wins(['alerts']) : null, l = arr(d?.list); bell.replaceChildren(...Object.entries(d?.sum ?? {}).map(([k, n]) => { const e = btn('', () => { const q = l.filter(a => a[0] === k && typeof a[2] === 'number'); if (!q.length) return; next[k] = ((next[k] ?? -1) + 1) % q.length; const a = q[next[k]]; M.go(a[1], a[2], a[3]); M.near(12) }, badge(k, 22), h('b', '', count(n))); e.title = `${called(k)}: ${n}. Click to go there.`; return e })); bell.style.display = bell.childNodes.length ? '' : 'none'
  }
  const pins = h('div', 'g-pins'), pool = []; D.querySelector('#signs').after(pins)
  function pin() {
    let n = 0; if (M.on('alerts') && !off) for (const [k, s, x, y] of arr(wins(['alerts'])?.list)) { if (s !== M.surf() || typeof x !== 'number' || n > 60) continue; const X = (x - cam.x) * cam.z + innerWidth / 2, Y = (y - cam.y) * cam.z + innerHeight / 2; if (X < -20 || Y < -20 || X > innerWidth + 20 || Y > innerHeight + 20) continue
      const e = pool[n] ??= pins.appendChild(badge(k, 28)); n++; if (e.k !== k) { e.k = k; e.style.backgroundImage = `var(--g-${G.skin[ALERT[k]] ? ALERT[k] : 'warningicon'})` } e.hidden = false; e.style.transform = `translate(${X - 14}px,${Y - 14}px)` }
    for (; n < pool.length; n++) pool[n].hidden = true
  }
  const ago = t => { const v = Math.max(0, (M.tick() - t) / 60); return v < 60 ? 'now' : v < 3600 ? Math.floor(v / 60) + 'm' : v < 86400 ? Math.floor(v / 3600) + 'h' : Math.floor(v / 86400) + 'd' }
  function events() { win('log', 'Events', 520, 560, drawLog, () => [['log']], true) }
  function drawLog(w) {
    const says = q => ({chat: [h('b', '', (q.w ?? 'Server') + ': '), rich(q.d)], join: [h('b', '', q.w), ' joined the game'], left: [h('b', '', q.w), ' left the game'], died: [h('b', '', q.w), q.d ? ` was killed by ${name(q.d, 'e')}` : ' died'], research: ['Research finished: ', h('b', '', name(q.d, 't'))], rocket: ['A rocket was launched'], achievement: [h('b', '', q.w), ' earned ', h('b', '', name(q.d, 'a'))], lost: ['Lost ', h('b', '', name(q.w, 'e', 'i')), q.n > 1 ? ` and ${q.n - 1} more nearby` : '']}[q.k] ?? [q.k])
    const mark = q => ({lost: () => pic(find(q.w, 'entity') ?? find(q.w), 24), research: () => pic(G.techs[q.d]?.i, 24), rocket: () => pic(find('rocket-silo'), 24), died: () => badge('entity_destroyed', 24)}[q.k]?.() ?? h('i', 'g-pic g-gap')), l = arr(wins(['log'])).slice().sort((a, b) => b.i - a.i)
    w.body.replaceChildren(h('div', 'g-shallow g-pad', h('div', 'g-deep g-scroll g-log', ...l.map(q => { const e = h(q.x === undefined ? 'div' : 'button', 'g-ev', mark(q), h('span', 'grow', ...says(q)), h('em', '', ago(q.t))); if (q.x !== undefined) e.onclick = () => { M.go(q.s, q.x, q.y); M.near(12) }; return e }), l.length ? '' : lack(['log']) ? wait() : h('p', 'g-pad dim', 'Nothing has happened since the map was added.'))))
  }

  // ---- search ----
  let ask = '', found = null; const words = []; const fold = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  function index() { if (words.length) return; const got = new Set(), add = (n, k, kind) => { const t = name(n, ...k); if (got.has(t + kind)) return; got.add(t + kind); words.push({t, f: fold(t), n, kind}) }
    for (const n in S.sel) if (find(n, 'entity') || find(n)) add(n, ['e', 'i'], 'thing'); for (const n in S.items) if (!n.includes(':')) add(n, ['i', 'e'], 'thing'); else if (n[0] === 'f') add(n.slice(2), ['f'], 'fluid'); for (const n in G.techs) add(n, ['t'], 'tech') }
  function search() { found = null; index(); const w = win('find', 'Search', 480, 600, drawFind, () => [], true); w.gone = () => { hits = []; found = null; ver++ }; w.box.focus() }
  function drawFind(w) {
    if (!w.box) { w.box = h('input', 'g-input'); w.box.type = 'search'; w.box.placeholder = 'Buildings, items, players, stations, technologies'; w.box.setAttribute('aria-label', 'Search the map'); w.box.value = ask; w.list = h('div', 'g-deep g-items g-scroll'); w.box.oninput = () => { ask = w.box.value; found = null; hits = []; ver++; fillFind(w) }; w.box.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') close('find'); if (e.key === 'Enter') w.list.querySelector('button')?.click() }; w.box.onkeyup = e => e.stopPropagation(); w.body.replaceChildren(h('div', 'g-shallow g-pad', w.box, w.list)) }
    fillFind(w)
  }
  async function where(w, q) {
    w.list.replaceChildren(h('div', 'g-item', h('b', '', q.t)), wait('Searching'))
    const s = M.surf(), l = await fetch(`/find/${s}/${encodeURIComponent(q.n)}`).then(r => r.ok ? r.json() : null).catch(() => null); if (!open.has('find') || s !== M.surf()) return
    found = {q, l: l ?? {b: [], m: [], c: []}}; hits = [...found.l.b, ...found.l.m, ...found.l.c].slice(0, 800); ver++; fillFind(w)
  }
  function fillFind(w) {
    const go = (x, y, s = M.surf()) => { M.go(s, x, y); M.near(14); if (innerWidth < 700) close('find') }
    if (found) {
      const {q, l} = found, near = a => a.slice().sort((a, b) => Math.hypot(a[0] - cam.x, a[1] - cam.y) - Math.hypot(b[0] - cam.x, b[1] - cam.y)).slice(0, 80), part = (t, a) => a.length ? [h('div', 'g-sub', t, h('em', '', `[${a.reduce((n, q) => n + q[2], 0).toLocaleString('en')}]`)), ...near(a).map(p => btn('g-item', () => go(p[0], p[1]), pic(find(q.n, q.kind === 'fluid' ? 'fluid' : undefined), 28), h('span', 'grow', `${Math.round(p[0])}, ${Math.round(p[1])}`), h('em', '', '×' + p[2])))] : []
      const all = [...part('Standing here', l.b), ...part('Made here', l.m), ...part('Stored here', l.c)]; w.list.replaceChildren(btn('g-item', () => { found = null; hits = []; ver++; fillFind(w) }, '← ', h('b', '', q.t)), ...(all.length ? all : [h('p', 'g-pad dim', `None found on ${M.title(M.worlds().find(p => p.i === M.surf()) ?? {name: 'this planet'})}. What machines make and chests hold is read little by little, so new ones can take a while to show.`)])); return
    }
    const f = fold(ask.trim()), out = []; if (f) {
      if (M.on('players')) for (const p of M.live().players) if (fold(p.name).includes(f)) out.push(btn('g-item', () => { M.setFollow(p.id); if (innerWidth < 700) close('find') }, pic(find('character', 'entity'), 28), h('span', 'grow', p.name), h('em', '', 'Player')))
      for (const s of M.worlds()) if (fold(M.title(s)).includes(f)) out.push(btn('g-item', () => M.go(s.i), pic(find(s.planet ?? 'space-platform-hub', 'planet') ?? find('space-platform-hub'), 28), h('span', 'grow', M.title(s)), h('em', '', s.platform ? 'Platform' : 'Planet')))
      if (M.can('tags')) for (const [s, x, y, t, stop] of M.labels().filter(q => fold(q[3]).includes(f)).slice(0, 25)) out.push(btn('g-item', () => go(x, y, s), pic(find(stop ? 'train-stop' : 'radar'), 28), h('span', 'grow', t), h('em', '', stop ? 'Station' : 'Tag')))
      for (const q of words.filter(q => q.f.includes(f)).sort((a, b) => a.f.startsWith(f) ? b.f.startsWith(f) ? a.f.length - b.f.length : -1 : b.f.startsWith(f) ? 1 : a.f.length - b.f.length).slice(0, 40)) { if (q.kind === 'tech' && !M.can('research')) continue
        out.push(btn('g-item', () => { if (q.kind === 'tech') { pick = q.n; close('tech'); research() } else where(w, q) }, pic(q.kind === 'tech' ? G.techs[q.n].i : find(q.n, q.kind === 'fluid' ? 'fluid' : undefined), 28), h('span', 'grow', q.t), h('em', '', {tech: 'Technology', fluid: 'Fluid', thing: S.sel[q.n] ? 'Building' : 'Item'}[q.kind]))) }
    }
    w.list.replaceChildren(...(out.length ? out : [h('p', 'g-pad dim', f ? 'Nothing with that name.' : 'Type a name. Everything found is marked on the map.')]))
  }

  // ---- what to show ----
  const V = 'gui-map-view-settings', MENU = [['On the map', [['players', 'users', T(V, 'show-player-names'), 'players'], ['trains', 'train-front', 'Trains', 'trains'], ['labels', 'tag', 'Tags and train stop names', 'tags'], ['alerts', 'triangle-alert', T('gui-alert-tooltip', 'title'), 'alerts'], ['enemies', 'bug', 'Enemies and asteroids', 'enemies'], ['robots', 'bot', T(V, 'show-worker-robots'), 'robots'], ['signals', 'signpost', T(V, 'show-rail-signal-states')], ['ghosts', 'ghost', 'Ghosts'], ['drawn', 'sparkles', 'Effects from mods', 'drawn'], ['circuit', 'circuit-board', 'Circuit wires', 'circuit']]],
    ['Overlays', [['copper', 'cable', 'Power wires'], ['electric', 'zap', T(V, 'show-electric-network'), 'power'], ['pollution', 'cloud', T('gui-production', 'pollution'), 'pollution'], ['turret', 'shield', T(V, 'show-turret-range'), 'cover'], ['logistic', 'waypoints', T(V, 'show-logistic-network'), 'cover']]], ['Details up close', [['fluids', 'droplet', 'Fluid in pipes and tanks'], ['screens', 'monitor', 'Combinator screens'], ['panels', 'message-square', 'Display panel text'], ['aiming', 'crosshair', 'Aiming turrets, tower cranes']]]]
  const write = (k, v) => { M.setShow(k, v); ver++; alarms(); marks() }

  // ---- the bar in the corner and its menu; one icon set, the pictures are in index.html ----
  const NS = 'http://www.w3.org/2000/svg', svg = n => { const e = D.createElementNS(NS, 'svg'), u = D.createElementNS(NS, 'use'); u.setAttribute('href', '#i-' + n); e.setAttribute('aria-hidden', 'true'); e.append(u); return e }
  const icon = (n, tip, fn) => { const e = btn('', fn, svg(n)); e.title = tip; e.setAttribute('aria-label', tip); return e }
  const toggle = (id, fn) => open.has(id) ? close(id) : fn(), ID = {production: 'prod', search: 'find'}, PART = {tech: 'research', trains: 'trains', platforms: 'platforms', space: 'platforms', production: 'production', nets: 'networks', power: 'power', search: 'search'}
  const tools = {tech: icon('flask-conical', T('gui-technology', 'graph-title'), () => toggle('tech', research)), trains: icon('train-front', T('gui-trains', 'title'), () => toggle('trains', trains)), platforms: icon('rocket', T('gui-space-platforms', 'title'), () => toggle('platforms', platforms)), space: icon('orbit', 'Space map', () => toggle('space', space)), production: icon('factory', 'Production, kills and pollution', () => toggle('prod', production)), nets: icon('bot', T('gui-logistic', 'logistic-networks'), () => toggle('nets', network)),
    power: icon('zap', T('gui-electric-network', 'title') + '. Or click any electric pole.', () => toggle('power', () => power(cam.x, cam.y))), log: icon('bell', 'Events', () => toggle('log', events)), search: icon('search', 'Search (Ctrl + F)', () => toggle('find', search))}
  const side = h('div', 'extra', ...Object.values(tools)), menu = h('div', 'extra'), layers = icon('layers', 'Choose what is shown', () => { menu.hidden = !menu.hidden; marks() }), boxes = new Map(); menu.id = 'menu'; menu.hidden = true; layers.classList.add('extra')
  function fillMenu() {
    boxes.clear(); menu.replaceChildren(...MENU.flatMap(([t, l]) => { const q = l.filter(q => !q[3] || M.can(q[3])); return q.length ? [h('h2', '', t), ...q.map(([k, i, n]) => { const c = h('input'); c.type = 'checkbox'; c.onchange = () => write(k, c.checked); boxes.set(k, c); return h('label', '', svg(i), h('span', '', n), h('i', 'spin'), c) })] : [] })); marks()
  }
  function marks() { for (const k in tools) tools[k].setAttribute('aria-pressed', open.has(ID[k] ?? k)); layers.setAttribute('aria-pressed', !menu.hidden); layers.setAttribute('aria-expanded', !menu.hidden); for (const [k, c] of boxes) c.checked = M.show[k]; waits() }
  // which switches are still waiting for their first data: the row, and the button when the menu is closed
  function waits() {
    const s = M.surf(), w = {pollution: on.pollution && lack(['pollution', s]), turret: on.turret && lack(['marks', s]), logistic: on.logistic && lack(['marks', s]), electric: on.electric && lack(['grid', s]), circuit: on.circuit && M.waits.has('wires'), fluids: M.show.fluids && M.waits.has('look')}
    for (const [k, c] of boxes) c.parentNode.classList.toggle('busy', !!w[k]); layers.classList.toggle('busy', !!(w.pollution || w.turret || w.logistic || w.electric || w.circuit))
  }
  function may() { for (const k in tools) tools[k].style.display = (k === 'log' ? M.can('log') || M.can('chat') : M.can(PART[k])) ? '' : 'none'; for (const [id, k] of [['tech', 'research'], ['trains', 'trains'], ['train', 'trains'], ['platforms', 'platforms'], ['space', 'platforms'], ['prod', 'production'], ['nets', 'networks'], ['power', 'power'], ['entity', 'entity'], ['find', 'search']]) if (!M.can(k)) close(id); job.style.visibility = M.can('research') ? '' : 'hidden'; ver++; alarms(); fillMenu() }
  addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; marks() } })
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !off && M.can('search')) { e.preventDefault(); open.has('find') ? open.get('find').box.focus() : search() } })
  const bell = h('div', 'extra'), job = btn('extra', () => toggle('tech', research)); bell.id = 'bell'; job.id = 'job'; job.style.display = 'none'; D.querySelector('#bar').prepend(side); D.querySelector('#tools').prepend(layers); D.querySelector('#corner').append(job, bell, menu); may()
  function numbers(g) {
    evo = arr(g?.surfaces); const n = g?.research; job.style.display = n ? '' : 'none'; if (!n) return; const t = Object.keys(G.techs).includes(n) ? n : null
    job.replaceChildren(pic(G.techs[t]?.i, 24), h('b', '', name(n, 't')), h('span', '', Math.floor(g.progress * 100) + '%')); job.style.setProperty('--p', g.progress)
  }

  return {
    sky: n => G.space?.sky?.[n], order: (a, b) => { const o = s => G.space?.at[s.planet]?.[5] ?? 'zz' + s.name; return o(a) < o(b) ? -1 : 1 },
    top: () => off || !M.can('platforms') || !G.space ? [] : [btn('', () => { D.querySelector('#worlds').classList.remove('open'); toggle('space', space) }, h('span', '', 'Space map'))],
    mark(b, s) {      // the pictures in the lists of planets and platforms, and the box beside the mouse
      if (off) return; const one = n => pic(find(n, 'planet'), 20); if (s.planet) { b.prepend(one(s.planet)); pointed(b, () => planetBox(s.planet)) }
      if (s.platform) { b.firstChild.replaceChildren(rich(s.platform)); b.append(h('span', 'way', ...(s.to ? [one(s.from), '–', one(s.to)] : s.at ? [one(s.at)] : []))); if (M.can('platforms')) pointed(b, () => shipBox(fleet().find(p => p.s === s.i)), true) }
    },
    wants() { if (off) return []; const s = M.surf(), l = [...open.values()].flatMap(w => w.wants()); if (peek && !open.has('space')) l.unshift(['platforms']); if (M.on('alerts')) l.push(['alerts']); if (on.pollution) l.push(['pollution', s]); if (on.turret || on.logistic) l.push(['marks', s]); if (on.electric) l.push(['grid', s]); if (on.drawn && cam.z >= 6) l.unshift(['drawn', s]); return l.slice(0, 12) },
    waits, got(k, d) { data.set(JSON.stringify(k), d); waits(); if (data.size > 40) data.delete(data.keys().next().value); if (k[0] === 'pollution' || k[0] === 'marks' || k[0] === 'grid') ver++; else if (k[0] === 'alerts') alarms(); else redraw(k[0]); if (k[0] === 'platforms' && tell && !open.has('space')) retell() },
    shapes: s => off ? {v: 'off', rects: [], lines: []} : shapes(s), numbers, train, power, entity, may, miss() { if (open.has('entity')) close('entity') },
    after() {      // runs right after the map is drawn, so its picture can be used in the windows
      while (after.length) after.shift()(); pin(); const w = open.get('train'); if (!w?.view) return
      const t = M.live().trains.find(q => q.t === tid); if (!t) return; if (t.s !== M.surf()) M.go(t.s, t.x, t.y); if (!w.free) { const k = .12; cam.x += (t.x - cam.x) * k; cam.y += (t.y - cam.y) * k }
      const q = cv.width / innerWidth, z = Math.min(cv.width, 520 * q), c = w.view; c.getContext('2d').drawImage(cv, (cv.width - z) / 2, (cv.height - z / 2) / 2, z, z / 2, 0, 0, c.width, c.height)
    },
    free() { const w = open.get('train'); if (w) w.free = true },
    off() { off = true; for (const k of [...open.keys()]) close(k); for (const e of [side, layers, job, bell, menu, beside]) e.remove() }
  }
}
