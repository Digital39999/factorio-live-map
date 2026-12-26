// The game's own windows on the map: electric network, technologies, trains, space platforms; and the coloured map overlays.
// Everything is drawn with the skin, fonts, icons and wording taken from the game by tools/build_gui.py.
export async function start(M) {
  const {S, SPRITES, cam, cv} = M, r = await fetch(SPRITES + 'gui.json'); if (!r.ok) return null
  const G = await r.json(), D = document, arr = v => Array.isArray(v) ? v : [], T = (s, k) => G.words[s]?.[k] ?? k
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
  const slot = (n, c, kind) => { const e = h('div', 'g-slot', pic(find(n, kind), 32), c !== undefined && h('b', '', count(c))); e.title = `${name(n)}${c !== undefined ? ': ' + c.toLocaleString('en') : ''}`; return e }
  const slots = (l, rows = 1, kind) => { const n = Math.max(rows * 10, Math.ceil(l.length / 10) * 10), e = h('div', 'g-slots'); e.style.height = Math.min(n / 10, 12) * 40 + 'px'; if (n <= 120) e.style.overflow = 'hidden'; e.append(...l.map(q => slot(q[0], q[1], kind ?? q[3]))); return e }
  const light = c => { const e = h('i', 'g-light'); e.style.backgroundImage = `var(--g-status${c})`; return e }
  function bar(text, part, color) {
    const e = h('div', 'g-bar big'), f = h('i'), p = Math.max(0, Math.min(1, part || 0)); f.style.width = p * 100 + '%'; f.style.setProperty('--c', color); const a = h('span', '', text), b = h('span', 'on', text); b.style.clipPath = `inset(0 calc(${100 - p * 100}% - 4px) 0 0)`; a.style.clipPath = `inset(0 0 0 ${p > .999 ? 100 : p * 100}%)`; e.append(f, a, b); return e
  }
  const thin = (part, color) => { const f = h('i'); f.style.width = Math.max(0, Math.min(1, part || 0)) * 100 + '%'; f.style.setProperty('--c', color); return h('div', 'g-bar', f) }
  const rgb = c => `rgb(${c})`, level = p => p < .5 ? 'rgb(218,69,53)' : p < 1 ? 'rgb(219,176,22)' : 'rgb(43,227,39)'

  // ---- windows ----
  const open = new Map(), data = new Map(), after = []; let top = 20, off = false
  function win(id, title, width, height, draw, wants, side) {
    if (open.has(id)) { const w = open.get(id); w.el.style.zIndex = ++top; return w }
    const w = {id, el: h('div', 'g-win'), body: h('div', 'g-body'), wants, draw}
    const head = h('div', 'g-head', w.title = h('b', '', title), h('i', 'g-drag'), btn('g-x', () => close(id))); head.lastChild.setAttribute('aria-label', 'Close')
    w.el.append(head, w.body); w.el.style.width = width + 'px'; w.el.style.zIndex = ++top; D.body.append(w.el); w.el.onpointerdown = () => { w.el.style.zIndex = ++top }
    w.fit = () => {
      const small = innerWidth < 700, z = small ? Math.max(.62, Math.min(1, innerWidth / Math.min(width, 560))) : Math.min(1, (innerWidth - 24) / width, (innerHeight - 24) / height); w.z = z; w.el.classList.toggle('small', small); w.el.style.zoom = z
      w.el.style.width = small ? innerWidth / z + 'px' : width + 'px'; w.el.style.maxHeight = (small ? innerHeight * .8 : innerHeight - 12) / z + 'px'
      const W = small ? innerWidth : width * z, H = Math.min(innerHeight - 12, w.el.offsetHeight * z || height * z); w.x = small ? 0 : side ? 14 : (innerWidth - W) / 2; w.y = small ? innerHeight - Math.min(H, innerHeight * .8) : side ? Math.max(8, Math.min(60, innerHeight - H - 8)) : Math.max(6, (innerHeight - H) / 2); w.put()
    }
    w.put = () => { w.el.style.left = w.x / w.z + 'px'; w.el.style.top = w.y / w.z + 'px' }
    head.onpointerdown = e => { if (e.target.closest('button')) return; head.setPointerCapture(e.pointerId); const ox = e.clientX - w.x, oy = e.clientY - w.y; head.onpointermove = q => { w.x = Math.max(60 - w.el.offsetWidth * w.z, Math.min(innerWidth - 60, q.clientX - ox)); w.y = Math.max(0, Math.min(innerHeight - 30, q.clientY - oy)); w.put() } }
    head.onpointerup = head.onpointercancel = () => { head.onpointermove = null }
    open.set(id, w); w.draw(w); w.fit(); marks(); return w
  }
  function close(id) { const w = open.get(id); if (!w) return; w.el.remove(); open.delete(id); w.gone?.(); marks() }
  addEventListener('resize', () => open.forEach(w => w.fit()))
  addEventListener('keydown', e => { if (e.key === 'Escape' && open.size) close([...open.values()].sort((a, b) => b.el.style.zIndex - a.el.style.zIndex)[0].id) })
  const wins = k => data.get(JSON.stringify(k)), redraw = k => { for (const w of open.values()) if (w.wants().some(q => q[0] === k)) { const l = [...w.el.querySelectorAll('.g-scroll')].map(e => e.scrollTop); w.draw(w); w.el.querySelectorAll('.g-scroll').forEach((e, i) => { e.scrollTop = l[i] ?? 0 }) } }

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
      const rows = l.map(([n, v, c], j) => { const e = h('div', 'g-row', slot(n, c, find(n) ? undefined : 'entity'), thin(v / m, rgb(G.lines[j % G.lines.length])), h('span', '', si(v * k(i), unit(i)))); e.title = name(n, 'e', 'i'); return e })
      return h('div', 'g-shallow', h('div', 'g-pad', h('b', 'g-h2', heads[i]), c), h('div', 'g-rows g-scroll', ...rows))
    })
    const times = h('div', 'g-times', ...TIMES.map((t, i) => btn('g-btn' + (net.p === i + 1 ? ' on' : ''), () => { net.p = i + 1; w.draw(w) }, t)))
    w.body.replaceChildren(h('div', 'g-three', box('satisfaction', got, need, 'W', level(f.consumption_satisfaction ?? 1)), box('production-label', used, most, 'W', 'rgb(43,227,39)'), box('accumulator-charge', has, full, 'J', 'rgb(43,227,39)')), times, h('div', 'g-three', ...cols))
  }
  function chart(c, l, g, k) {
    const w = 556, hh = 200, q = Math.min(2, devicePixelRatio || 1); c.width = w * q; c.height = hh * q; const x = c.getContext('2d'); x.scale(q, q); x.fillStyle = 'rgba(13,13,13,.9)'; x.fillRect(0, 0, w, hh)
    const rows = l.slice(0, G.lines.length).map(r => arr(g?.[r[0]]).map(Number)), m = Math.max(...rows.flat(), 0) * k || 1, L = 44, B = 18, W = w - L - 6, H = hh - B - 8; x.font = '11px Titillium'; x.fillStyle = 'rgb(100,100,100)'; x.strokeStyle = 'rgba(100,100,100,.28)'; x.lineWidth = 1
    x.textAlign = 'right'; x.textBaseline = 'middle'; for (let i = 0; i <= 7; i++) { const y = 8 + H - H * i / 7; x.fillText(i ? si(m * i / 7).replace(' ', '') : '0', L - 5, y); x.beginPath(); x.moveTo(L, Math.round(y) + .5); x.lineTo(L + W, Math.round(y) + .5); x.stroke() }
    const s = SPAN[net.p - 1] ?? 0, u = s >= 36000 ? 3600 : s >= 600 ? 60 : 1; x.textAlign = 'center'; x.textBaseline = 'top'; for (let i = 0; i <= 14; i++) { const X = Math.round(L + W * i / 14) + .5, v = s / u * (1 - i / 14); if (s) x.fillText(v >= 10 ? Math.round(v) : +v.toFixed(1), X, hh - B + 3); x.beginPath(); x.moveTo(X, 8); x.lineTo(X, 8 + H); x.stroke() }
    x.lineWidth = 1.2; x.lineJoin = 'round'; for (let j = rows.length - 1; j >= 0; j--) { const r = rows[j]; if (!r.length) continue; x.strokeStyle = rgb(G.lines[j]); x.beginPath(); r.forEach((v, i) => { const X = L + W - W * i / (r.length - 1), Y = 8 + H - H * v * k / m; i ? x.lineTo(X, Y) : x.moveTo(X, Y) }); x.stroke() }
  }

  // ---- technologies ----
  let pick = null; const techs = () => wins(['techs']) ?? {}, now = () => wins(['research']) ?? {}
  function state(n) { const t = techs()[n]; if (!t) return 'no'; if (t[0] === 2) return 'done'; if (t[0] === 1) return 'can'; const q = arr(now().queue).map(r => r[0]); return q.length && G.techs[n].pre.every(p => techs()[p]?.[0] === 2 || q.includes(p)) ? 'next' : 'no' }
  function card(n, big, lv) {
    const t = G.techs[n]; if (!t) return h('div'); const s = state(n), e = btn(`g-tech ${s}${big ? ' big' : ''}${n === pick ? ' on' : ''}`, () => { pick = n; const w = open.get('tech'); w.jump = true; w.draw(w) }, pic(t.i, big ? 128 : 64)), L = lv ?? techs()[n]?.[1]
    if (t.up) e.append(h('b', 'lv', String(L ?? 1))); const f = h('span', 'ft', ...t.ing.slice(0, big ? 14 : 12).map(q => pic(find(q[0]), 16))); if (t.trigger) f.append(pic(find(t.trigger[1], 'entity') ?? find(t.trigger[1]), 16)); if (t.ing.length > 5) f.style.setProperty('--o', `-${Math.min(12, (t.ing.length * 16 - (big ? 126 : 64)) / (t.ing.length - 1))}px`); e.append(f)
    const p = arr(now().queue)[0]?.[0] === n ? now().progress : techs()[n]?.[2]; if (p > 0 && s !== 'done') { const b = h('i', 'pg'); b.style.setProperty('--p', p); e.append(b) } e.title = name(n, 't'); return e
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
      else { cost.append(h('div', 'g-cost', ...t.ing.map(r => { const e = h('span', '', pic(find(r[0]), 32), h('b', '', r[1])); e.title = name(r[0]); return e }), h('i', 'g-clock'), h('span', '', String(t.time)))); if (units) cost.append(h('span', '', '× ' + units.toLocaleString('en'))) }
      const fx = t.fx.filter(f => f[0] !== 'nothing').map(f => { if (f[0] === 'unlock-recipe') { const e = slot(f[1], undefined, 'recipe'); e.title = name(f[1], 'r', 'i'); return e } if (f[0] === 'unlock-space-location') return slot(f[1], undefined, 'planet')
        const v = f[2]; return h('span', 'g-fx', `${cap(f[0])}${f[1] ? ` (${name(f[1], 'm', 'e', 'r')})` : ''}${typeof v === 'number' ? ': +' + (v % 1 || /speed|damage|productivity|attack|force/.test(f[0]) ? Math.round(v * 100) + '%' : v) : ''}`) })
      info.append(card(pick, true), h('div', 'g-text g-scroll', h('b', '', t.trigger ? 'Research trigger' : 'Cost'), cost, fx.length ? h('b', '', T(P, 'effects')) : '', fx.length ? h('div', 'g-line', ...fx) : '', t.d ? h('p', '', plain(t.d)) : ''))
    }
    const list = h('div', 'g-list g-scroll', ...shown.sort((a, b) => rank[state(a)] - rank[state(b)] || G.techs[a].ing.length - G.techs[b].ing.length || (G.techs[a].o < G.techs[b].o ? -1 : 1)).map(n => card(n)))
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
    const W = 'gui-train-wait-condition-description', t = c.t, sig = () => [pic(find(c.sig, c.kind), 20), ` ${c.op ?? ''} `, c.sig2 ? pic(find(c.sig2), 20) : (c.n ?? 0).toLocaleString('en')], sec = Math.round((c.ticks ?? 0) / 60)
    const lab = {time: ['time-condition', sec], inactivity: ['inactivity-condition', sec], full: ['full-condition'], empty: ['empty-condition'], not_empty: ['not-empty-condition'], robots_inactive: ['robots-inactive-condition'], passenger_present: ['passenger-present'], passenger_not_present: ['passenger-not-present'], fuel_full: ['fuel-full'], destination_full_or_no_path: ['destination-full-or-no-path'], damage_taken: ['damage-taken'],
      specific_destination_full: ['specific-destination-full', c.station], specific_destination_not_full: ['specific-destination-not-full', c.station], at_station: ['at-station', c.station], not_at_station: ['not-at-station', c.station], any_planet_import_zero: ['any-planet-import-zero']}[t]
    if (['item_count', 'fluid_count', 'circuit', 'fuel_item_count_all', 'fuel_item_count_any'].includes(t)) return h('span', 'g-flex', {item_count: 'Cargo: ', fluid_count: 'Fluid: ', circuit: 'Circuit: '}[t] ?? 'Fuel: ', ...(c.sig ? sig() : ['—']))
    if (t.startsWith('request_')) return h('span', 'g-flex', say(W, t.replace(/_/g, '-'), ''), c.sig ? pic(find(c.sig, c.kind), 20) : '')
    return rich(lab ? say(W, ...lab) : T(W, t.replace(/_/g, '-')) || cap(t))
  }
  function schedule(p) {
    const box = h('div', 'g-plan g-scroll'); arr(p?.records).forEach((r, i) => {
      const planet = G.icons['p:' + r.name]; box.append(h('div', 'g-stop' + (i + 1 === p.current ? ' on' : '') + (r.temporary ? ' temp' : ''), h('i', 'g-play'), planet ? pic(planet, 24) : '', planet ? name(r.name, 'p') : rich(r.name ?? '—')))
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
    const t = wins(['train', tid]); if (!t) { w.body.replaceChildren(h('div', 'g-shallow g-pad', '…')); return }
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
    w.body.replaceChildren(h('div', 'g-tabs', ...['trains', 'stations', 'groups'].map(k => btn('g-tab' + (tab === k ? ' on' : ''), () => { tab = k; w.draw(w) }, T(Q, k + '-tab')))), h('div', 'g-shallow g-pad g-tall', h('div', 'g-deep g-items g-scroll', ...(body.length ? body : [h('p', 'g-pad dim', T(Q, 'no-trains'))]))))
  }
  let pid = null
  function platforms() { const w = win('platforms', T('gui-space-platforms', 'title'), 1240, 720, drawPlatforms, () => [['platforms']]); w.watch = 'platform' }
  const PSTATE = {waiting_for_starter_pack: 'space-platform-not-created-yet', starter_pack_requested: 'space-platform-starter-pack-requested', starter_pack_on_the_way: 'space-platform-waiting-for-deliver-of-starter-pack'}
  function drawPlatforms(w) {
    const l = arr(wins(['platforms'])); if (!l.some(p => p.i === pid)) pid = l[0]?.i ?? null; const p = l.find(q => q.i === pid), Q = 'gui-space-platform'
    const words = q => q.to ? `${name(q.from, 'p')} → ${name(q.to, 'p')}` : q.at ? say('gui-space-platforms', 'stopped-at', name(q.at, 'p')) : PSTATE[q.st] ? plain(T('gui-space-platforms', PSTATE[q.st])) : cap(q.st?.replace(/_/g, '-')), lamp = q => q.st === 'on_the_path' || q.st === 'waiting_at_station' || q.st === 'waiting_for_departure' ? 'working' : q.st === 'no_path' || q.st === 'no_schedule' ? 'notworking' : 'yellow'
    const list = h('div', 'g-deep g-items g-scroll', ...l.map(q => btn('g-item' + (q.i === pid ? ' on' : ''), () => { pid = q.i; w.draw(w) }, light(lamp(q)), pic(find(q.at ?? q.last ?? 'space-platform-hub', 'planet') ?? find('space-platform-hub'), 28), h('span', 'grow', rich(q.name))))); if (!l.length) list.append(h('p', 'g-pad dim', 'No space platforms yet.'))
    const cols = [h('div', 'g-shallow g-pad', h('b', 'g-h2', T('gui-space-platforms', 'overview')), list)]
    if (p) {
      const facts = [[T(Q, 'speed'), `${p.speed} km/s`], [T(Q, 'mass'), `${p.mass.toLocaleString('en')} t`], [T(Q, 'damage'), String(p.damage)]]
      const mid = h('div', 'g-shallow g-pad', h('div', 'g-line', light(lamp(p)), p.paused ? 'Paused' : words(p)), h('div', 'g-line g-route', pic(find(p.from ?? p.at ?? p.last, 'planet'), 40), thin(p.to ? p.far : 0, 'rgb(43,227,39)'), p.to ? pic(find(p.to, 'planet'), 40) : ''), h('div', 'g-facts', ...facts.map(f => h('span', '', f[0] + ': ', h('b', '', f[1])))), slots(arr(p.items), 8))
      if (p.s) mid.append(btn('g-btn', () => { M.go(p.s, 0, 0); M.near(10); close('platforms') }, T('gui-space-platforms', 'view')))
      cols.push(mid, h('div', 'g-shallow g-pad', h('b', 'g-h2', rich(p.name)), schedule(p.plan)))
    }
    w.body.replaceChildren(h('div', 'g-cols hub', ...cols))
  }

  // ---- overlays: pollution, turret coverage, logistic networks ----
  const LAYERS = ['pollution', 'turret', 'logistic'], on = Object.fromEntries(LAYERS.map(k => [k, localStorage['map-' + k] === '1'])); let ver = 1, path = [], made = null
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
    if (on.logistic) for (const [i, c, a] of [[1, G.construction, .13], [0, G.logistic, .16]]) for (const r of join(m.filter(q => G.ports[q[0]]).map(q => { const n = G.ports[q[0]][i]; return [q[1] - n, q[2] - n, q[1] + n, q[2] + n] }).filter(b => b[2] > b[0]))) rects.push([...r, ...f(c), a])
    if (on.turret) lines.push({seg: rings(m.filter(q => G.ranges[q[0]]).map(q => { const [r, n, w] = G.ranges[q[0]]; return {x: q[1], y: q[2], r, m: n, w, a: q[3] / 16 * 2 * Math.PI - Math.PI / 2} })), tone: [...f(G.turret), 1], thick: 1.6})
    if (path.length && open.has('train')) lines.push({seg: path, tone: [1, 1, 1, .9], thick: 1.8})
    return made = {at: surf, ver, v: `${surf}.${ver}`, rects, lines: lines.filter(l => l.seg.length)}
  }

  // ---- the panel in the corner, like the one next to the game's minimap ----
  const side = h('div', 'g-side extra'), icon = (k, tip, fn) => { const e = btn('g-tool', fn, h('i')); e.firstChild.style.backgroundImage = `var(--g-${k})`; e.firstChild.className = k[0] === 's' ? 'w' : ''; e.title = tip; e.setAttribute('aria-label', tip); return e }
  const tools = {tech: icon('sidemenutechnologyicon', T('gui-technology', 'graph-title'), () => toggle('tech', research)), trains: icon('sidemenutrainicon', T('gui-trains', 'title'), () => toggle('trains', trains)), platforms: icon('sidemenuspaceplatformsicon', T('gui-space-platforms', 'title'), () => toggle('platforms', platforms)), power: icon('mapelectric', T('gui-electric-network', 'title') + '. Or click any electric pole.', () => toggle('power', () => power(cam.x, cam.y))),
    pollution: icon('mappollution', T('gui-production', 'pollution'), () => flip('pollution')), turret: icon('mapturret', T('gui-map-view-settings', 'show-turret-range'), () => flip('turret')), logistic: icon('maplogistic', T('gui-map-view-settings', 'show-logistic-network'), () => flip('logistic'))}
  const toggle = (id, fn) => open.has(id) ? close(id) : fn(), flip = k => { on[k] = !on[k]; localStorage['map-' + k] = on[k] ? '1' : '0'; ver++; marks() }
  function marks() { for (const k in tools) tools[k].setAttribute('aria-pressed', LAYERS.includes(k) ? on[k] : open.has(k)) }
  const job = btn('g-job', () => toggle('tech', research)); side.append(h('div', 'g-tools', ...Object.values(tools)), job); D.querySelector('#corner').prepend(side); marks()
  function numbers(g) {
    const n = g?.research; job.style.display = n ? '' : 'none'; if (!n) return; const t = Object.keys(G.techs).includes(n) ? n : null
    job.replaceChildren(pic(G.techs[t]?.i, 32), h('span', '', h('b', '', name(n, 't')), h('span', 'g-line', thin(g.progress, 'rgb(0,255,0)'), h('em', '', Math.floor(g.progress * 100) + '%'))))
  }

  return {
    wants() { if (off) return []; const s = M.surf(), l = [...open.values()].flatMap(w => w.wants()); if (on.pollution) l.push(['pollution', s]); if (on.turret || on.logistic) l.push(['marks', s]); return l.slice(0, 8) },
    got(k, d) { data.set(JSON.stringify(k), d); if (data.size > 40) data.delete(data.keys().next().value); if (k[0] === 'pollution' || k[0] === 'marks') ver++; else redraw(k[0]) },
    shapes: s => off ? {v: 'off', rects: [], lines: []} : shapes(s), numbers, train, power,
    after() {      // runs right after the map is drawn, so its picture can be used in the windows
      while (after.length) after.shift()(); const w = open.get('train'); if (!w?.view) return
      const t = M.live().trains.find(q => q.t === tid); if (!t) return; if (t.s !== M.surf()) M.go(t.s, t.x, t.y); if (!w.free) { const k = .12; cam.x += (t.x - cam.x) * k; cam.y += (t.y - cam.y) * k }
      const q = cv.width / innerWidth, z = Math.min(cv.width, 520 * q), c = w.view; c.getContext('2d').drawImage(cv, (cv.width - z) / 2, (cv.height - z / 2) / 2, z, z / 2, 0, 0, c.width, c.height)
    },
    free() { const w = open.get('train'); if (w) w.free = true },
    off() { off = true; for (const k of [...open.keys()]) close(k); side.style.display = 'none' }
  }
}
