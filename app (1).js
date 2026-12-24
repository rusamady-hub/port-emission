/* Drawing and controls. The model itself is in sim.js. */
{
const $ = i => document.getElementById(i), esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const NF_ = (d = 0) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
const F0 = NF_(0), F1 = NF_(1), F2 = NF_(2);
const n = v => { const a = Math.abs(v); return a >= 100 ? F0.format(v) : a >= 10 ? F1.format(v) : F2.format(v); };
const kg = v => Math.abs(v) >= 10000 ? F1.format(v / 1000) + ' t' : Math.abs(v) >= 1000 ? F2.format(v / 1000) + ' t' : n(v) + ' kg';
const usd = v => (v < 0 ? '−$' : '$') + F0.format(Math.abs(v)), bdt = v => '৳' + (v * ASSUME.bdt >= 1e7 ? F2.format(v * ASSUME.bdt / 1e7) + ' crore' : v * ASSUME.bdt >= 1e5 ? F1.format(v * ASSUME.bdt / 1e5) + ' lakh' : F0.format(v * ASSUME.bdt));
const pct = v => F0.format(v * 100) + '%';
const TZ = { timeZone: 'Asia/Dhaka' }, dtf = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...TZ }), tf = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...TZ });
const POL = { co2: 'CO₂', sox: 'SOx', nox: 'NOx' }, LIM = { co2: [300, 800, 1800], sox: [1, 2.5, 5.6], nox: [4, 10, 25] };
const VIEWS = [['live', 'Live ship tracking'], ['emissions', 'Emission monitoring'], ['hotspots', 'Pollution hotspots'], ['analysis', 'AI analysis'], ['reports', 'Ship reports'], ['reduction', 'Emission reduction']];
const PC = { sea: 'var(--s1)', anchor: 'var(--s2)', transit: 'var(--s3)', berth: 'var(--s4)' };
const ST = { approach: 'Inbound at sea', anchor: 'At anchor', transit: 'Inbound in channel', berth: 'Alongside', out: 'Outbound' };

/* ---------- state ---------- */
const U = { v: 'live', sel: null, pol: 'co2', speed: 60, heat: 'plume', names: false, radar: false, filt: 'all', rship: 'S03', cap: {} };
let R = {}, FU = null, hot = [], live = [], ai = null;
const band = (q, p = U.pol) => 1 + LIM[p].filter(l => q >= l).length;
const type = s => CLS[s.cls].n, status = s => s.st === 'light' ? (s.v > 1 ? 'Under way' : s.ph === 'berth' ? 'Discharging' : 'Loading alongside') : ST[s.st];
const compass = d => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(d / 45) % 8];
const place = s => { if (s.st === 'berth') return TERM[s.term].sh; if (s.pos[0] < 22.09) return 'Southern approach'; for (const a of AREAS) if (inPoly(s.pos, a.p)) return a.n; return ZONES.reduce((b, z) => nm(s.pos, [z[1], z[2]]) < nm(s.pos, [b[1], b[2]]) ? z : b)[0]; };
const dm = p => { const f = (x, a, b) => { const v = Math.abs(x), d = Math.floor(v); return d + '°' + ((v - d) * 60).toFixed(2).padStart(5, '0') + '′' + (x < 0 ? b : a); }; return f(p[0], 'N', 'S') + ', ' + f(p[1], 'E', 'W'); };

/* ---------- start ---------- */
const start = d => {
  if (d && d.u) { Object.assign(U, d.u); Object.assign(ASSUME, d.a); Object.assign(WIND, d.w); }
  boot(); initMap(); initUI(); route(); refresh(true); requestAnimationFrame(loop);
};

/* ---------- map ---------- */
let map, mk_ = {}, heatC, heatL, bubs, hotL, blips, trails, wl;
const shipSvg = L_ => { const l = L_, w = l * .36; return `<svg width="1" height="1" aria-hidden="true"><circle class="ring" r="${l * .72 + 3}"/><g class="hull"><path d="M0 ${-l / 2} Q${w / 2} ${-l / 4} ${w / 2} ${-l / 8} L${w / 2} ${l / 2 - 1} Q0 ${l / 2 + 1.5} ${-w / 2} ${l / 2 - 1} L${-w / 2} ${-l / 8} Q${-w / 2} ${-l / 4} 0 ${-l / 2}Z"/></g></svg>`; };
function label(p, t, c) { return L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lab ' + c, html: '<span>' + t + '</span>', iconSize: [0, 0] }) }).addTo(map); }
function initMap() {
  map = L.map('map', { zoomSnap: .25, zoomDelta: .5, minZoom: 9.5, maxZoom: 15, zoomControl: false, maxBounds: [[21.55, 91.25], [22.55, 92.1]], maxBoundsViscosity: .8, zoomAnimation: !matchMedia('(prefers-reduced-motion:reduce)').matches });
  map.attributionControl.setPrefix(false).addAttribution('Coastline: GSHHG. Anchorages and berths are schematic. Not for navigation.');
  L.control.zoom({ position: 'bottomright' }).addTo(map); L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  for (const [nme, z] of [['base', 200], ['heat', 300], ['note', 350], ['sig', 420]]) { map.createPane(nme).style.zIndex = z; if (nme !== 'sig') map.getPane(nme).style.pointerEvents = 'none'; }
  const base = { pane: 'base', interactive: false, stroke: false, fillOpacity: 1 }, note = { pane: 'note', interactive: false, renderer: L.svg({ pane: 'note' }) };
  base.renderer = L.svg({ pane: 'base', padding: .6 });
  GEO.shallow.forEach((g, i) => L.polygon(g, { ...base, className: 'sh' + (i + 1) }).addTo(map));
  L.polygon(GEO.land, { ...base, stroke: true, className: 'land' }).addTo(map);
  for (let a = 21.7; a < 22.5; a += .1) L.polyline([[a, 91.3], [a, 92.1]], { ...note, className: 'grat' }).addTo(map);
  for (let o = 91.4; o < 92.05; o += .1) L.polyline([[21.6, o], [22.5, o]], { ...note, className: 'grat' }).addTo(map);
  AREAS.forEach(a => { L.polygon(a.p, { ...note, className: 'anch' }).addTo(map); });
  label([22.2680, 91.6950], 'Alpha anchorage', 'm r'); label([22.2005, 91.6975], 'Bravo', 'm r'); label([22.1505, 91.7075], 'Charlie', 'm r');
  L.polyline([...SEA_IN.slice(1), GATE, ...RIV.slice(0, -1)], { ...note, className: 'fair' }).addTo(map);
  L.circle(PATENGA, { ...note, radius: RADAR_NM * 1852, className: 'range' }).addTo(map); label([22.0165, 91.86], 'Radar range', 'g');
  label([22.243, 91.795], 'Patenga', 'l'); label([22.327, 91.787], 'Halishahar', 'l'); label([22.3365, 91.809], 'Chattogram', 'l'); label([22.215, 91.865], 'Anwara', 'l'); label([22.285, 91.852], 'Karnaphuli', 'l');
  label([22.300, 91.700], 'Bay of Bengal', 'w');
  label([22.2790, 91.7900], 'NCT', 'm'); label([22.2935, 91.7835], 'CCT', 'm'); label([22.3075, 91.7890], 'GCB', 'm'); label([22.2520, 91.8420], 'Oil jetty', 'm r');
  /* heat layer: a canvas stretched over the grid */
  heatC = document.createElement('canvas'); heatC.width = GR.nx; heatC.height = GR.ny;
  const Heat = L.ImageOverlay.extend({ _initImage() { const c = this._image = heatC; L.DomUtil.addClass(c, 'leaflet-image-layer'); if (this._zoomAnimated) L.DomUtil.addClass(c, 'leaflet-zoom-animated'); c.onselectstart = L.Util.falseFn; } });
  heatL = new Heat('', [[GR.s, GR.w], [GR.n, GR.e]], { pane: 'heat', opacity: 1 });
  const sig = L.svg({ pane: 'sig' }); trails = L.layerGroup().addTo(map); bubs = L.layerGroup(); hotL = L.layerGroup(); blips = L.layerGroup(); trails.r = bubs.r = hotL.r = blips.r = sig;
  for (const s of S.ships) {
    const len = s.cls === 'light' ? 13 : 17 + Math.min(11, s.dwt / 7000), m = L.marker(s.pos, { title: s.name, alt: s.name + ', ' + type(s), icon: L.divIcon({ className: 'ship', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div style="position:absolute;left:13px;top:13px">${shipSvg(len)}</div>` }) });
    m.on('click', () => select(s.id)); m.bindTooltip(s.name, { className: 'nm', direction: 'right', offset: [12, 0] }); mk_[s.id] = m;
  }
  for (const e of ['pointerdown', 'wheel']) $('map').addEventListener(e, () => { U.moved = 1; }, { passive: true });
  new ResizeObserver(() => { if (!$('map').offsetWidth) return; map.invalidateSize({ animate: false }); if (!U.moved) fit(); }).observe($('map'));
}
const fit = () => map.fitBounds([[22.075, 91.675], [22.345, 91.865]], { animate: false });

const SHOWN = new Set;
function drawShips() {
  const top = new Set([...S.ships].filter(s => R[s.id]).sort((a, b) => R[b.id][U.pol] - R[a.id][U.pol]).slice(0, U.v === 'hotspots' ? 0 : 4).map(s => s.id));
  for (const s of S.ships) {
    const m = mk_[s.id], v = visible(s) && R[s.id];
    if (!v) { if (m._map) m.remove(); continue; } if (!m._map) m.addTo(map);
    m.setLatLng(s.pos); const el = m.getElement(); el.className = el.className.replace(/ (k\d|flag|sel|dark)/g, '') + ' k' + band(R[s.id][U.pol]) + (s.flag ? ' flag' : '') + (s.id === U.sel ? ' sel' : '') + (s.dark ? ' dark' : '');
    el.querySelector('.hull').setAttribute('transform', `rotate(${s.crs.toFixed(0)})`); m.setZIndexOffset(s.id === U.sel ? 900 : Math.round(R[s.id].co2 / 20));
    const nm_ = U.names || s.id === U.sel || top.has(s.id), t = m.getTooltip(); if (t.options.permanent !== nm_) { m.unbindTooltip(); m.bindTooltip(s.name, { className: 'nm', direction: 'right', offset: [12, 0], permanent: nm_ }); }
  }
}
function drawLayers() {
  trails.clearLayers(); bubs.clearLayers(); hotL.clearLayers(); blips.clearLayers();
  const o = { interactive: false, renderer: trails.r };
  if (U.v !== 'hotspots') for (const s of live) if (s.trail.length > 1 && (s.v > 1 || s.id === U.sel)) L.polyline([...s.trail, s.pos], { ...o, className: 'trail' }).addTo(trails);
  if (U.v === 'emissions') { for (const s of live) L.circleMarker(s.pos, { ...o, radius: Math.sqrt(R[s.id][U.pol] / LIM[U.pol][2]) * 24, className: 'bub' }).addTo(bubs); bubs.addTo(map); } else bubs.remove();
  if (U.v === 'live' && U.radar) { for (const b of FU.rad) L.circleMarker(b.p, { ...o, radius: 11, className: 'blip' }).addTo(blips); blips.addTo(map); } else blips.remove();
  if (U.v === 'hotspots') {
    drawHeat(); heatL.addTo(map);
    hot.slice(0, 5).forEach((h, i) => { L.circle(h.c, { ...o, radius: h.r * 1852, className: 'spot' }).addTo(hotL); L.marker([h.c[0], h.c[1] + h.r / 60 / KX], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'lab h', iconSize: [0, 0], html: `<span>${i + 1}. ${pct(h.share)}</span>` }) }).addTo(hotL); }); hotL.addTo(map);
  } else { heatL.remove(); hotL.remove(); }
}
let FIELD = null, REF = {}, LAND = null;
function calcField() {
  FIELD = U.heat === 'plume' ? plumeField(U.pol) : densityField(U.pol); const k = U.heat + U.pol;
  if (!REF[k]) REF[k] = quant(FIELD, .997); FIELD.ref = REF[k];
}
const css = v => { const e = document.createElement('i'); e.style.color = `var(${v})`; document.body.append(e); const c = getComputedStyle(e).color.match(/[\d.]+/g).map(Number); e.remove(); return c; };
function drawHeat() {
  const g = heatC.getContext('2d'), im = g.createImageData(GR.nx, GR.ny), A = css('--b1'), B = css('--b4');
  for (let i = 0; i < FIELD.length; i++) { const x = Math.min(1, FIELD[i] / FIELD.ref), y = Math.sqrt(x); im.data[i * 4] = A[0] + (B[0] - A[0]) * y; im.data[i * 4 + 1] = A[1] + (B[1] - A[1]) * y; im.data[i * 4 + 2] = A[2] + (B[2] - A[2]) * y; im.data[i * 4 + 3] = y < .07 ? 0 : 235 * Math.min(1, (y - .07) * 1.25); }
  g.putImageData(im, 0, 0);
}
function legend() {
  const l = LIM[U.pol], u = POL[U.pol];
  $('legend').innerHTML = U.v === 'hotspots'
    ? `<b>${U.heat === 'plume' ? u + ' drifting downwind now' : u + ' released, last 12 h'}</b><div class="ramp" style="background:linear-gradient(90deg,transparent,var(--b1) 15%,var(--b4))"></div><div class="ends"><span>0</span><span>100</span></div><span class="long">Relative index from the model, not a concentration.</span><div id="wrose">${U.heat === 'plume' ? `<svg width="26" height="26" viewBox="-13 -13 26 26" aria-hidden="true"><g transform="rotate(${WIND.from + 180})"><path d="M0 10V-9M-5 -3L0 -10L5 -3" fill="none" stroke="currentColor" stroke-width="2.2"/></g></svg>Wind from ${compass(WIND.from)}, ${WIND.kn} kn` : ''}</div>`
    : `<b>Estimated ${u}, kg per hour</b><i style="background:var(--b1)"></i>under ${l[0]}<br><i style="background:var(--b2)"></i>${l[0]} to ${l[1]}<br><i style="background:var(--b3)"></i>${l[1]} to ${l[2]}<br><i style="background:var(--b4)"></i>over ${l[2]}<span class="long"><br><i style="border:2px solid var(--mag);border-radius:50%"></i>unusual for its class</span>`;
}

/* ---------- controls ---------- */
const seg = (id, items, cur, fn) => { const e = $(id); e.innerHTML = items.map(([k, t]) => `<button type="button" data-k="${k}" aria-pressed="${String(k) === String(cur())}">${t}</button>`).join(''); e.onclick = ev => { const b = ev.target.closest('button'); if (!b) return; fn(b.dataset.k); e.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.k === String(cur()))); }; };
function initUI() {
  $('tabs').innerHTML = VIEWS.map(([k, t]) => `<a href="#${k}" data-k="${k}">${t}</a>`).join('');
  seg('speed', [[0, 'Pause'], [1, '1×'], [60, '60×'], [300, '300×'], [900, '900×']], () => U.speed, k => { U.speed = +k; });
  seg('pol', Object.entries(POL), () => U.pol, k => { U.pol = k; refresh(true); });
  seg('rfilter', [['all', 'All'], ['now', 'No new equipment'], ['shore', 'Shore power']], () => U.filt, k => { U.filt = k; panel(); });
  $('ftype').innerHTML = '<option value="">All types</option>' + [...new Set(S.ships.map(type))].sort().map(t => `<option>${t}</option>`).join('');
  $('rship').innerHTML = S.ships.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  for (const i of ['q', 'ftype', 'fsort']) $(i).oninput = () => panel();
  $('wd').value = WIND.from; $('ws').value = WIND.kn;
  $('wd').oninput = $('ws').oninput = () => { WIND.from = +$('wd').value; WIND.kn = +$('ws').value; U.heat = 'plume'; refresh(true); };
  const AF = [['carbon', 'Carbon price, $ per tonne'], ['nox', 'NOx damage, € per kg (EU)'], ['so2', 'SO₂ damage, € per kg (EU)'], ['transfer', 'Scaling for Bangladesh, 0 to 1'], ['eurusd', 'Dollars per euro'], ['vlsfo', 'VLSFO, $ per tonne'], ['mgo', 'Marine gas oil, $ per tonne'], ['bdt', 'Taka per dollar'], ['grid', 'Grid CO₂, kg per kWh'], ['elec', 'Port electricity, $ per kWh']], D0 = { carbon: 63, nox: 14.8, so2: 11.5, transfer: .2, eurusd: 1.08, vlsfo: 775, mgo: 967, bdt: 124.7, grid: .62, elec: .11 };
  const fill = () => { $('aform').innerHTML = AF.map(([k, t]) => `<label>${t}<input id="as-${k}" type="number" min="0" step="any" value="${ASSUME[k]}"></label>`).join(''); };
  fill(); $('aform').oninput = e => { const v = parseFloat(e.target.value); if (v >= 0) { ASSUME[e.target.id.slice(3)] = v; panel(); } }; $('aform').onsubmit = e => e.preventDefault();
  $('areset').onclick = () => { Object.assign(ASSUME, D0); fill(); panel(); };
  $('rship').onchange = () => { U.rship = $('rship').value; report(); };
  const mv = d => { const v = S.ships, i = v.findIndex(s => s.id === U.rship); U.rship = v[(i + d + v.length) % v.length].id; report(); };
  $('rprev').onclick = () => mv(-1); $('rnext').onclick = () => mv(1); $('rfresh').onclick = () => { report(); say('Updated to ' + tf.format(clock())); };
  $('rcopy').onclick = () => navigator.clipboard.writeText($('report').innerText).then(() => say('Copied'), () => say('Copying was blocked here'));
  $('rdl').onclick = () => save(byId(U.rship).name.replace(/\W+/g, '-') + '-emission-report.html', reportFile());
  $('rcsv').onclick = () => save('simulated-ship-emissions.csv', csv());
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-do]'); if (!b) return; const [d, a, c] = b.dataset.do.split(':');
    if (d === 'sel') select(a); if (d === 'unsel') select(null);
    if (d === 'show') { location.hash = 'live'; select(a); map.panTo(byId(a).pos); }
    if (d === 'rep') { U.rship = a; if (U.v === 'reports') report(); else location.hash = 'reports'; }
    if (d === 'act') { const s = byId(a), o = options(s).find(x => x.k === c); if (o) { apply(s, c, o.v2); if (!s.base0) s.base0 = 1; } refresh(true); }
    if (d === 'undo') { delete byId(a).act[c]; refresh(true); }
    if (d === 'all') { for (const o of allOptions()) if (o.k !== 'shore' && (o.k !== 'fuel')) apply(o.s, o.k, o.v2); refresh(true); }
    if (d === 'allf') { for (const o of allOptions()) if (o.k === 'fuel') apply(o.s, 'fuel'); refresh(true); }
    if (d === 'reset') { S.ships.forEach(s => s.act = {}); S.policy = 'fcfs'; refresh(true); }
    if (d === 'apx') { U.apx = !U.apx; panel(); }
    if (d === 'pol') { S.policy = S.policy === 'opt' ? 'fcfs' : 'opt'; panel(); }
    if (d === 'heat') { U.heat = a; refresh(true); } if (d === 'names') { U.names = !U.names; refresh(true); } if (d === 'radar') { U.radar = !U.radar; refresh(true); } if (d === 'fit') { U.moved = 0; fit(); }
  });
  /* hold panel redraws while a press is in progress, so a click never lands on a replaced button */
  addEventListener('pointerdown', () => { U.press = 1; }, true); for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { U.press = 0; }, 80), true);
  addEventListener('pointermove', tip); addEventListener('pointerleave', () => { $('tip').hidden = true; });
  addEventListener('hashchange', route);
  const hh = () => document.documentElement.style.setProperty('--hh', document.querySelector('header').offsetHeight + 'px'); new ResizeObserver(hh).observe(document.querySelector('header')); hh();
  caps();
}
let sayT; const say = t => { $('rmsg').textContent = t; clearTimeout(sayT); sayT = setTimeout(() => { $('rmsg').textContent = ''; }, 5000); };
function route() {
  const k = location.hash.slice(1); U.v = VIEWS.some(v => v[0] === k) ? k : 'live'; $('main').dataset.v = U.v;
  document.querySelectorAll('nav a').forEach(a => { if (a.dataset.k === U.v) { a.setAttribute('aria-current', 'page'); const p = a.parentNode; if (a.offsetLeft < p.scrollLeft || a.offsetLeft + a.offsetWidth > p.scrollLeft + p.clientWidth) p.scrollLeft = a.offsetLeft - 30; } else a.removeAttribute('aria-current'); });
  scrollTo(0, 0); if (mapOn()) { map.invalidateSize({ animate: false }); if (!U.moved) fit(); }
  refresh(true); if (U.v === 'reports') report();
}
function select(id) { U.sel = id; refresh(true); if (id && U.v !== 'live') return; if (id && innerWidth <= 960) $('live-card').scrollIntoView({ block: 'nearest' }); else if (id) scrollTo({ top: 0 }); }
function tip(e) { const t = e.target.closest && e.target.closest('[data-t]'), T = $('tip'); let x = t && t.dataset.t; if (t && t.dataset.ser) { const b = t.getBoundingClientRect(); x = areaTip((e.clientX - b.left) / b.width, t); } else { const c = document.querySelector('.cross'); if (c) c.setAttribute('opacity', 0); } if (!x) { T.hidden = true; return; } T.textContent = x; T.hidden = false; const w = T.offsetWidth; T.style.left = clamp(e.clientX + 14, 6, innerWidth - w - 8) + 'px'; T.style.top = Math.max(6, e.clientY - T.offsetHeight - 10) + 'px'; }

/* ---------- loop ---------- */
let last = performance.now(), acc = 0, uiAcc = 9, REDUCED = matchMedia('(prefers-reduced-motion:reduce)');
function loop(now) {
  const d = Math.min(.25, (now - last) / 1000); last = now; acc += d; uiAcc += d;
  if (acc >= (REDUCED.matches ? 1 : .09)) { let h = acc * U.speed / 3600; acc = 0; while (h > 1e-9) { const k = Math.min(h, 1 / 30); step(k); h -= k; } $('clk').textContent = dtf.format(clock()); live = S.ships.filter(visible); for (const s of live) R[s.id] ||= rate(s); if (mapOn()) drawShips(); }
  if (uiAcc >= 1) { uiAcc = 0; if (U.speed) refresh(); }
  requestAnimationFrame(loop);
}
const mapOn = () => ['live', 'emissions', 'hotspots'].includes(U.v);
function refresh(force) {
  live = S.ships.filter(visible); R = {}; for (const s of live) { R[s.id] = rate(s); s.pr = peer(s); s.flag = s.pr.flag; }
  FU = fuse(); hot = hotspots(U.pol); $('clk').textContent = dtf.format(clock());
  if (mapOn()) { if (U.v === 'hotspots') calcField(); drawShips(); drawLayers(); legend(); layers(); }
  if (force || !U.press) panel();
}
const sum = k => live.reduce((a, s) => a + R[s.id][k], 0);
function layers() { const c = (d, t, on) => `<button type="button" class="chip" data-do="${d}" ${on == null ? '' : `aria-pressed="${on}"`}>${t}</button>`, h = U.v === 'hotspots' ? c('heat:plume', 'Downwind now', U.heat === 'plume') + c('heat:dens', 'Released, 12 h', U.heat !== 'plume') : (U.v === 'live' ? c('radar', 'Radar contacts', U.radar) : '') + c('names', 'All names', U.names); const f = h + c('fit', 'Reset view'); if ($('layers').dataset.h !== f) { $('layers').innerHTML = f; $('layers').dataset.h = f; } }
function put(id, h) { const e = $(id), a = document.activeElement, k = e.contains(a) && a.dataset.do; e.innerHTML = h; if (k) { const b = [...e.querySelectorAll('[data-do]')].find(x => x.dataset.do === k); if (b) b.focus({ preventScroll: true }); } }
function panel() { ({ live: vLive, emissions: vEm, hotspots: vHot, analysis: vAI, reports() { }, reduction: vRed })[U.v](); }

/* ---------- 1 live tracking ---------- */
function vLive() {
  const c = f => live.filter(f).length;
  put('live-kpi', `<div class="kp"><div><b>${live.length}</b><span>ships tracked</span></div><div><b>${c(s => s.v > 1)}</b><span>under way</span></div><div><b>${c(s => s.ph === 'anchor')}</b><span>at anchorage</span></div><div><b>${c(s => s.ph === 'berth')}</b><span>at berth</span></div><div><b>${F1.format(sum('co2') / 1000)} <small>t/h</small></b><span>CO₂, estimated</span></div></div>`);
  const s = U.sel && byId(U.sel); put('live-card', s ? card(s) : '');
  const q = $('q').value.trim().toLowerCase(), t = $('ftype').value, o = $('fsort').value;
  const L_ = live.filter(s => (!t || type(s) === t) && (!q || (s.name + ' ' + type(s) + ' ' + s.cargo).toLowerCase().includes(q)));
  L_.sort({ q: (a, b) => R[b.id][U.pol] - R[a.id][U.pol], n: (a, b) => a.name.localeCompare(b.name), v: (a, b) => b.v - a.v, p: (a, b) => place(a).localeCompare(place(b)) }[o]);
  put('live-list', `<div class="row" style="cursor:default;border:0"><span></span><small>Ship and type</small><small>Location and movement</small><small class="v">${POL[U.pol]}, kg/h</small></div>` + (L_.map(s => `<button type="button" class="row ${s.id === U.sel ? 'sel' : ''}" data-do="sel:${s.id}"><span class="dot k${band(R[s.id][U.pol])}"></span><span><b>${s.name}</b><small>${type(s)}${s.flag ? ' <span class="tagm">Unusual</span>' : ''}</small></span><span>${place(s)}<small>${s.v > 1 ? `${F1.format(s.v)} kn, heading ${compass(s.crs)}` : status(s)}</small></span><span class="v">${n(R[s.id][U.pol])}</span></button>`).join('') || '<p style="padding:16px 6px">No ship matches. Clear the search or choose another type.</p>'));
}
function card(s) {
  if (!visible(s)) return `<div class="card"><div class="hd"><h3>${s.name}</h3><button class="x" data-do="unsel" aria-label="Close ship details">×</button></div><p>This ship has left port limits. It is due back on a later call.</p></div>`;
  const r = R[s.id], f = FU.by[s.id], tot = total(s);
  return `<div class="card"><div class="hd"><div><h3>${s.name}</h3><p>${type(s)}, ${F0.format(s.dwt)} DWT, built ${s.built}</p></div><button class="x" data-do="unsel" aria-label="Close ship details">×</button></div>
  <dl><div><dt>Position</dt><dd class="num">${dm(s.pos)}</dd></div><div><dt>Movement</dt><dd>${status(s)}</dd></div><div><dt>Speed and heading</dt><dd class="num">${F1.format(s.v)} kn, ${String(Math.round(s.crs) % 360).padStart(3, '0')}°</dd></div><div><dt>Tracked by</dt><dd>${f.src}${f.gap ? `, ${F0.format(f.gap)} m apart` : ''}</dd></div><div><dt>Bound for</dt><dd>${s.st === 'light' ? 'Sadarghat' : s.st === 'out' ? 'Sea' : s.term === 'OA' ? 'Outer anchorage, lightering' : TERM[s.term].n}</dd></div><div><dt>Fuel</dt><dd>${FUEL[r.f]}</dd></div></dl>
  <div class="kp" style="margin-bottom:12px"><div><b>${n(r.co2)}</b><span>CO₂ kg/h</span></div><div><b>${n(r.sox)}</b><span>SOx kg/h</span></div><div><b>${n(r.nox)}</b><span>NOx kg/h</span></div></div>
  ${s.dark ? '<p style="margin-bottom:12px">No AIS signal. Radar sees the contact, so identity and size are taken from the last report and the estimate is less certain.</p>' : ''}${s.flag && s.pr.why.length ? `<p style="margin-bottom:12px"><span class="tagm">Unusual for its class:</span> ${s.pr.why.join('; ')}.</p>` : ''}
  <p style="margin-bottom:12px">This call so far: ${kg(tot.co2)} CO₂, ${kg(tot.sox)} SOx, ${kg(tot.nox)} NOx.</p><button class="btn pri" data-do="rep:${s.id}">Open emission report</button></div>`;
}

/* ---------- 2 emissions ---------- */
const bars = (rows, f) => { const m = Math.max(...rows.map(r => r[1]), 1e-9); return `<div class="bars">${rows.map(([a, v, d, t]) => `<span>${d ? `<button data-do="${d}">${a}</button>` : a}</span><i style="width:${Math.max(.5, v / m * 100)}%" data-t="${esc(t || a + ': ' + f(v))}"></i><span class="n">${f(v)}</span>`).join('')}</div>`; };
function spark(k) { const p = S.hist.map(h => PH.reduce((a, x) => a + h.by[x][k], 0)), lo = Math.min(...p) * .96, hi = Math.max(...p) * 1.02, pt = p.map((v, i) => [i / (p.length - 1) * 98, 28 - (v - lo) / (hi - lo) * 25]); return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pt.map(a => a.join()).join(' ')}" fill="none" stroke="var(--b2)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`; }
function area() {
  const k = ['co2', 'sox', 'nox'].indexOf(U.pol), H = S.hist, W = Math.max(300, $('p-emissions').clientWidth - 48), h = 230, l = 46, b = 24, top = 10, un = U.pol === 'co2' ? 1000 : 1;
  const mx = Math.max(...H.map(x => PH.reduce((a, p) => a + x.by[p][k], 0))) / un, st = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => mx / s <= 5) || 1000, ym = Math.ceil(mx / st) * st;
  const X = i => l + i / (H.length - 1) * (W - l - 4), Y = v => h - b - v / ym * (h - b - top); let base = H.map(() => 0), o = '';
  for (let v = 0; v <= ym + 1e-9; v += st) o += `<line class="ax" x1="${l}" x2="${W - 4}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 8}" y="${Y(v) + 4}" text-anchor="end">${F0.format(v)}</text>`;
  for (const p of PH) { const up = base.map((x, i) => x + H[i].by[p][k] / un); o += `<path d="M${up.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L')}L${base.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).reverse().join('L')}Z" fill="${PC[p]}" stroke="var(--bg)" stroke-width="1.5"/>`; base = up; }
  const tick = W < 420 ? 48 : 36; for (let i = H.length - 1; i > 10; i -= tick) o += `<text x="${X(i)}" y="${h - 5}" text-anchor="${i === H.length - 1 ? 'end' : 'middle'}">${tf.format(clock(H[i].t))}</text>`;
  return `<div class="key">${PH.map(p => `<span><i style="background:${PC[p]}"></i>${PHN[p]}</span>`).join('')}</div><svg class="ch" viewBox="0 0 ${W} ${h}" height="${h}" data-t="1" data-ser="1" data-l="${l / W}" role="img" aria-label="Estimated ${POL[U.pol]} rate by phase over the last 12 hours">${o}<rect width="${W}" height="${h}" fill="transparent"/><line class="cross" y1="${top}" y2="${h - b}" stroke="var(--ink)" opacity="0"/></svg>`;
}
function areaTip(f, t) { const W = t.viewBox.baseVal.width, l = +t.dataset.l * W, i = clamp(Math.round((f * W - l) / (W - l - 4) * (S.hist.length - 1)), 0, S.hist.length - 1), h = S.hist[i], k = ['co2', 'sox', 'nox'].indexOf(U.pol), c = t.querySelector('.cross'), x = l + i / (S.hist.length - 1) * (W - l - 4); c.setAttribute('x1', x); c.setAttribute('x2', x); c.setAttribute('opacity', .6); return tf.format(clock(h.t)) + '\n' + PH.map(p => PHN[p] + ': ' + kg(h.by[p][k]) + '/h').join('\n'); }
function vEm() {
  const g = f => { const m = {}; for (const s of live) { const k = f(s); m[k] = (m[k] || 0) + R[s.id][U.pol]; } return Object.entries(m).sort((a, b) => b[1] - a[1]); }, u = POL[U.pol], T = sum(U.pol), ph = PH.map(p => [p, live.filter(s => s.ph === p).reduce((a, s) => a + R[s.id][U.pol], 0)]).sort((a, b) => b[1] - a[1]);
  const top = [...live].sort((a, b) => R[b.id][U.pol] - R[a.id][U.pol]).slice(0, 6), src = [['Main engines', 'cM'], ['Generators', 'cA'], ['Boilers', 'cB']].map(([a, k]) => [a, sum(k)]).sort((a, b) => b[1] - a[1]);
  put('em-live', `<h2>${{ sea: 'Ships steaming in from sea', anchor: 'Ships waiting at anchor', transit: 'Ships moving in the channel', berth: 'Ships at berth' }[ph[0][0]]} release the most ${u}: ${pct(ph[0][1] / T)} of the estimate</h2>
  <div class="kp" style="margin-top:18px"><div><b>${F1.format(sum('co2') / 1000)} <small>t/h</small></b><span>CO₂</span>${spark(0)}</div><div><b>${F0.format(sum('sox'))} <small>kg/h</small></b><span>SOx</span>${spark(1)}</div><div><b>${F0.format(sum('nox'))} <small>kg/h</small></b><span>NOx</span>${spark(2)}</div></div>
  <h3>${u} by phase, last 12 hours (${U.pol === 'co2' ? 'tonnes' : 'kg'} per hour)</h3>${area()}
  <h3>Highest emitting ships now</h3>${bars(top.map(s => [s.name, R[s.id][U.pol], 'sel:' + s.id, `${s.name}\n${type(s)}, ${status(s).toLowerCase()}`]), v => n(v) + ' kg/h')}
  <h3>${u} by ship type</h3>${bars(g(type), v => n(v) + ' kg/h')}
  <h3>CO₂ by source on board</h3>${bars(src, v => kg(v) + '/h')}`);
  const day = { co2: sum('co2') * 24, sox: sum('sox') * 24, nox: sum('nox') * 24 }, idle = live.filter(s => s.ph === 'anchor'), fi = idle.reduce((a, s) => a + fuelCost(R[s.id].fuel, R[s.id].f), 0) * 24, dm_ = damage(day);
  put('em-impact', `<p>If the present rate held for a full day:</p><div class="kp" style="margin-top:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><div><b>${F0.format(day.co2 / 1000)} <small>t CO₂</small></b><span>with ${F1.format(day.sox / 1000)} t SOx and ${F1.format(day.nox / 1000)} t NOx</span></div><div><b>${usd(dm_)}</b><span>climate and air pollution damage (${bdt(dm_)})</span></div><div><b>${usd(fi)}</b><span>fuel burnt by ${idle.length} waiting ships (${bdt(fi)})</span></div></div><p class="fine">Of the damage estimate, ${usd(day.co2 / 1000 * ASSUME.carbon)} is climate and ${usd(dm_ - day.co2 / 1000 * ASSUME.carbon)} is health and other harm from NOx and SOx.</p>
  <h3>Weekly, monthly and yearly totals (projected)</h3><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;text-align:right;white-space:nowrap">${(() => {
    const all = live.reduce((a, s) => a + fuelCost(R[s.id].fuel, R[s.id].f), 0) * 24, P = [1, 7, 30, 365];
    const row = (t, f) => `<tr><th style="text-align:left;padding:5px 6px">${t}</th>${P.map(d => `<td style="padding:5px 6px">${f(d)}</td>`).join('')}</tr>`;
    return `<tr><th></th><th>Day</th><th>Week</th><th>Month</th><th>Year</th></tr>` + row('CO₂, t', d => F0.format(day.co2 * d / 1000)) + row('SOx, t', d => F0.format(day.sox * d / 1000)) + row('NOx, t', d => F0.format(day.nox * d / 1000)) + row('Fuel cost, all ships', d => usd(all * d)) + row('Damage cost', d => usd(dm_ * d)) + row('Total cost', d => usd((all + dm_) * d)) + row('Total in taka', d => bdt((all + dm_) * d));
  })()}</table></div><p class="fine">Projection: the present hourly rate held for 7, 30 or 365 days, using simulated ship data. These are not measured totals. Total cost is fuel plus damage.</p>
  <h3>Each vessel: weekly, monthly and yearly</h3><div style="overflow:auto;max-height:420px"><table style="width:100%;border-collapse:collapse;text-align:right;white-space:nowrap"><tr><th style="text-align:left;padding:5px 6px">Vessel</th><th>CO₂ t/week</th><th>CO₂ t/month</th><th>CO₂ t/year</th><th>Cost/week</th><th>Cost/month</th><th>Cost/year</th></tr>${live.map(s => {
    const r = R[s.id], d = { co2: r.co2 * 24, sox: r.sox * 24, nox: r.nox * 24 }, c = fuelCost(r.fuel, r.f) * 24 + damage(d);
    return `<tr><th style="text-align:left;padding:5px 6px">${String(s.name || s.id).replace(/</g, '&lt;')}</th>${[7, 30, 365].map(n => `<td style="padding:5px 6px">${F0.format(d.co2 * n / 1000)}</td>`).join('')}${[7, 30, 365].map(n => `<td style="padding:5px 6px">${usd(c * n)}</td>`).join('')}</tr>`;
  }).join('')}</table></div><p class="fine">Cost is fuel plus damage. This assumes each vessel keeps its present activity all the time, which a visiting ship would not.</p>`);
}

/* ---------- 3 hotspots ---------- */
function vHot() {
  $('wdo').textContent = `${compass(WIND.from)} (${WIND.from}°)`; $('wso').textContent = WIND.kn + ' kn'; if (!FIELD) calcField();
  if (!LAND) { LAND = new Uint8Array(FIELD.length); for (let j = 0; j < GR.ny; j++) for (let i = 0; i < GR.nx; i++) LAND[j * GR.nx + i] = onLand(cell(i, j)) ? 1 : 0; }
  const u = POL[U.pol], h = hot[0];
  put('hs-live', (h ? `<h2>${h.n}: ${pct(h.share)} of estimated ${u} from ${h.m.length} ships</h2><p style="margin:10px 0 16px;max-width:62ch">Hotspots are groups of at least three ships linked by short distances (1.5 nautical miles at sea, 0.6 in the river), ranked by combined ${u}. Numbers match the circles on the map.</p>` : '<h2>No hotspot at the moment</h2>') +
    hot.slice(0, 5).map((o, i) => `<div class="flag"><b>${i + 1}. ${o.n}</b><b class="num">${n(o.q)} kg/h</b><p>${o.m.length} ships. Largest: ${o.m.slice(0, 3).map(p => `<button class="lnk" data-do="sel:${p.s.id}">${p.s.name}</button> (${pct(p.q / o.q)})`).join(', ')}.</p></div>`).join('') +
    (U.sel && visible(byId(U.sel)) ? `<div class="card" style="margin-top:14px"><b>${byId(U.sel).name}</b>, ${type(byId(U.sel)).toLowerCase()}: ${n(R[U.sel].co2)} kg/h CO₂, ${n(R[U.sel].sox)} SOx, ${n(R[U.sel].nox)} NOx. <button class="lnk" data-do="rep:${U.sel}">Open report</button></div>` : ''));
  const P = U.heat === 'plume' ? FIELD : plumeField(U.pol), ref = U.heat === 'plume' ? FIELD.ref : (REF['plume' + U.pol] ||= quant(P, .997)); let a = 0, b = 0; P.forEach((v, i) => { a += v; if (LAND[i]) b += v; });
  put('hs-rec', `<h3>Communities most exposed with this wind</h3>${bars(RECEPT.map(([t, y, x]) => [t, Math.min(100, fieldAt(P, y, x) / ref * 100)]).sort((x, y) => y[1] - x[1]), v => F0.format(v))}<p style="margin-top:12px;max-width:62ch">${pct(b / a)} of the drifting ${u} index falls over land. The index is relative: 100 marks the most affected spots when the page opened. It shows where to look first and where to place monitors. It is not a measured concentration.</p>`);
}

/* ---------- 4 AI analysis ---------- */
function summary() {
  const fl = live.filter(s => s.flag).sort((a, b) => b.pr.z - a.pr.z), top = [...live].sort((a, b) => R[b.id].co2 - R[a.id].co2)[0], h = hotspots('sox')[0], best = bestOpts()[0];
  return `${live.length} ships are in view at ${tf.format(clock())}. Together they are estimated to release ${F1.format(sum('co2') / 1000)} t of CO₂, ${F0.format(sum('sox'))} kg of SOx and ${F0.format(sum('nox'))} kg of NOx per hour.\n\n${top.name} has the highest rate now (${kg(top.pr.r.co2)} CO₂ per hour, ${status(top).toLowerCase()}). ${h ? `The largest SOx hotspot is ${h.n}, with ${pct(h.share)} of the total.` : ''}\n\n${fl.length ? `Call first: ${fl.map(s => `${s.name} (${pct(s.pr.over)} above its peers)`).join(', ')}.` : 'No ship is far above its peers.'} ${best ? `Best single action: ${best.k === 'shore' ? 'shore power for' : MEAS[best.k].n.toLowerCase() + ' on'} ${best.s.name}, saving about ${kg(best.d.co2)} CO₂ over ${F0.format(best.h)} h.` : ''}`;
}
const bestOpts = () => allOptions().filter(o => o.k !== 'shore').sort((a, b) => b.val - a.val);
function vAI() {
  const fl = live.filter(s => s.flag).sort((a, b) => b.pr.z - a.pr.z), NW = ['No ship emits', 'One ship emits', 'Two ships emit', 'Three ships emit', 'Four ships emit', 'Five ships emit'];
  put('ai-head', `${NW[fl.length] || fl.length + ' ships emit'} far more than similar ships do`);
  if (!ai) $('ai-brief').textContent = summary();
  const W = Math.max(290, Math.min(620, $('ai-scatter').clientWidth)), H = Math.min(400, W * .74), l = 52, b = 42, lo = Math.log10(20), hi = Math.log10(9000), X = v => l + (Math.log10(v) - lo) / (hi - lo) * (W - l - 12), Y = v => H - b - (Math.log10(v) - lo) / (hi - lo) * (H - b - 10); let o = '';
  for (const v of [30, 100, 300, 1000, 3000]) o += `<line class="ax" x1="${l}" x2="${W - 12}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 7}" y="${Y(v) + 4}" text-anchor="end">${F0.format(v)}</text><text x="${X(v)}" y="${H - b + 18}" text-anchor="middle">${F0.format(v)}</text>`;
  o += `<line x1="${X(20)}" y1="${Y(20)}" x2="${X(9000)}" y2="${Y(9000)}" stroke="var(--mut)" stroke-dasharray="5 4"/><text x="${W - 12}" y="${H - 4}" text-anchor="end">Expected from peers, kg CO₂ per hour</text><text x="${l + 4}" y="14">Estimated for this ship, kg CO₂ per hour</text>`;
  for (const s of [...live].sort((a, b) => a.pr.z - b.pr.z)) { const p = s.pr; o += `<circle cx="${X(p.ex).toFixed(1)}" cy="${Y(p.r.co2).toFixed(1)}" r="${s.flag ? 7 : 5}" fill="${s.flag ? 'var(--mag)' : 'var(--s1)'}" stroke="var(--bg)" stroke-width="2" data-t="${esc(`${s.name}\n${type(s)}, ${PHN[s.ph].toLowerCase()}\nEstimated ${kg(p.r.co2)}/h, expected ${kg(p.ex)}/h`)}"/>`; }
  let py = 1e9; [...fl].sort((a, b) => a.pr.r.co2 - b.pr.r.co2).forEach(s => { const y = Math.min(Y(s.pr.r.co2) + 1, py - 17); py = y; o += `<text class="in" x="${X(s.pr.ex) - 13}" y="${y}" text-anchor="end">${s.name}</text>`; });
  put('ai-scatter', `<svg class="ch" viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Estimated against expected CO₂ rate for each ship">${o}</svg><div class="key"><span><i style="background:var(--mag);border-radius:50%"></i>Unusual</span><span><i style="background:var(--s1);border-radius:50%"></i>In line with peers</span></div>`);
  put('ai-flags', fl.map(s => `<div class="flag"><button class="lnk" data-do="rep:${s.id}">${s.name}</button><b class="num">${pct(s.pr.over)} above peers</b><p>${type(s)}, ${status(s).toLowerCase()}. ${s.pr.why.length ? s.pr.why.map(w => w[0].toUpperCase() + w.slice(1)).join('. ') + '.' : 'No single cause stands out in the declaration. Ask for the generator and boiler log.'}</p></div>`).join('') || '<p>Every ship is within the normal range for its class, phase and speed.</p>');
  put('ai-fuse', `<div class="kp"><div><b>${FU.matched}</b><span>matched in both</span></div><div><b>${FU.aisOnly}</b><span>AIS only, outside radar range</span></div><div><b>${FU.radOnly}</b><span>radar only, no AIS signal</span></div><div><b>${F0.format(FU.mean)} <small>m</small></b><span>average gap</span></div></div>${live.filter(s => FU.by[s.id].src === 'Radar only').map(s => `<p>Check <button class="lnk" data-do="show:${s.id}">${s.name}</button>: a radar contact near ${place(s)} is not sending AIS.</p>`).join('')}`);
  put('ai-methods', [['Peer comparison', `Ridge regression, trained in this page on ${F0.format(PEER.n)} simulated records and tested on ${PEER.test} more (R² ${F2.format(PEER.r2)}, average error ${pct(PEER.mape)}). Flags ships more than two standard deviations above expectation.`, 'The records come from the same simulation as the ships, so the score is flattering. Retrain on real port calls before relying on it.'], ['Hotspot detection', 'Density-based clustering (DBSCAN) groups nearby ships and ranks groups by combined emissions.', 'Finds clusters of ships. It cannot see lorries, cranes or factories.'], ['Track matching', 'Pairs each AIS report with the nearest radar contact inside 0.2 nautical miles.', 'Closely moored lighters can swap identities. Real radar also returns buoys and rain.'], ['Berth order search', 'Tries every order of the waiting queue and keeps the one with least waiting emissions, with no ship delayed more than 24 hours.', 'Ignores tide windows, draught, cargo priority and contracts. The port decides.'], ['Written briefing', 'The text is filled from the figures. With a Claude account you can ask for a rewrite or a direct answer.', 'Written answers can be wrong. Check them against the figures.']].map(([t, a, c]) => `<div><b>${t}</b><p>${a}</p><p>${c}</p></div>`).join(''));
}

/* ---------- 6 reduction ---------- */
function vRed() {
  const base = {}, now = {}; for (const k of ['co2', 'sox', 'nox']) { base[k] = live.reduce((a, s) => a + rate(s, true)[k], 0); now[k] = sum(k); } now.co2 += sum('grid');
  const soft = combined(['aux', 'boiler', 'fuel']), full = combined(['aux', 'boiler', 'fuel', 'shore']), ap = live.flatMap(s => Object.keys(s.act).map(k => [s, k])), ty = S.avoided;
  const all = allOptions().sort((a, b) => (a.k === 'shore') - (b.k === 'shore') || b.val - a.val), L_ = all.filter(o => U.filt === 'all' || (U.filt === 'shore') === (o.k === 'shore'));
  const seen = {}; const pick = U.filt === 'all' ? L_.filter(o => (seen[o.k] = (seen[o.k] || 0) + 1) <= 4).slice(0, 14) : L_.slice(0, 16);
  put('rd-top', `<h2>${ap.length ? `${ap.length} ${ap.length === 1 ? 'measure' : 'measures'} applied. SOx is ${pct(1 - now.sox / base.sox)} lower and CO₂ ${pct(1 - now.co2 / base.co2)} lower than with no action` : `Ready measures could cut SOx by ${pct(1 - soft.then.sox / soft.now.sox)} and CO₂ by ${pct(1 - soft.then.co2 / soft.now.co2)} without new equipment`}</h2>
  <div class="ba">${['co2', 'sox', 'nox'].map(k => { const m = Math.max(base[k], full.now[k]), r = [['No action', base[k], ''], ['Now', now[k], 'p'], ['Ready measures', soft.then[k], 'p'], ['Plus shore power', full.then[k], 'p']]; return `<div><b>${POL[k]}, per hour</b><div class="t">${r.map(([t, v, c]) => `<span>${t}</span><i class="${c}" style="width:${v / m * 100}%" data-t="${t}: ${kg(v)}/h"></i><span>${kg(v)}</span>`).join('')}</div></div>`; }).join('')}</div>
  <div class="btns"><button class="btn pri" data-do="all">Apply slow steaming, generator and boiler cuts</button><button class="btn" data-do="allf">Switch waiting and berthed ships to 0.10% sulphur fuel</button><button class="btn" data-do="reset">Undo all</button></div>
  <p style="margin-top:12px" class="fine">Applying a measure changes the simulation only. ${ty.co2 > 1 || ty.sox > .1 ? `Avoided since the page opened: ${kg(ty.co2)} CO₂, ${kg(ty.sox)} SOx, ${kg(ty.nox)} NOx.` : 'Savings then build up as simulated time passes.'} Slowing down at sea saves more and is not in the ready measures bars. CO₂ includes power drawn from the grid.</p>`);
  const line = o => `<div class="act"><div><b>${MEAS[o.k].n}</b>, <button class="lnk" data-do="show:${o.s.id}">${o.s.name}</button><p class="why">${o.why}</p><div class="sv"><span><b>${kg(o.d.co2)}</b> CO₂</span><span><b>${kg(o.d.sox)}</b> SOx</span><span><b>${kg(o.d.nox)}</b> NOx</span><span>${o.usd >= 0 ? `saves <b>${usd(o.usd)}</b> in energy` : `costs <b>${usd(-o.usd)}</b> more in fuel`}</span><span>avoids <b>${usd(o.dmg)}</b> of damage</span></div><p class="fine">Over the next ${F0.format(Math.max(1, o.h))} h. Decision: ${MEAS[o.k].who}.${o.need ? ' ' + o.need + '.' : ''}</p></div><button class="btn" data-do="act:${o.s.id}:${o.k}">Apply</button></div>`;
  put('rd-list', (ap.length ? `<div class="act"><div><b>Applied</b><p>${(U.apx ? ap : ap.slice(0, 4)).map(([s, k]) => `<button class="lnk" data-do="undo:${s.id}:${k}" aria-label="Undo ${MEAS[k].n} on ${s.name}">Undo</button> ${MEAS[k].n.toLowerCase()}, ${s.name}`).join('<br>')}</p>${ap.length > 4 ? `<button class="lnk" data-do="apx">${U.apx ? 'Show fewer' : `Show all ${ap.length}`}</button>` : ''}</div></div>` : '') + (pick.map(line).join('') || '<p style="margin-top:14px">Nothing left to recommend here. New actions appear as ships arrive.</p>'));
  const pl = Object.keys(TERM).map(planBerths).filter(p => p.q.length > 1), sv = pl.reduce((a, p) => a + p.save, 0);
  put('rd-berth', `<p>${sv > 50 ? `A different order would cut waiting emissions by about ${kg(sv)} of CO₂ for the ships now in the queue.` : 'First come, first served is already the lowest-emission order for the ships now waiting.'} No ship would wait more than ${MAXDELAY} hours longer than its turn.</p><p style="margin:12px 0"><button class="btn ${S.policy === 'opt' ? 'on' : ''}" data-do="pol" aria-pressed="${S.policy === 'opt'}">${S.policy === 'opt' ? 'Using the suggested order' : 'Use the suggested order'}</button></p>` + pl.map(p => `<div class="bq"><b>${TERM[p.term].n}</b><div class="cols"><div>Arrival order<ol>${p.fcfs.order.map((s, i) => `<li>${s.name}, ${F0.format(p.fcfs.st[i])} h</li>`).join('')}</ol></div><div>Suggested<ol>${p.best.o.map(i => `<li>${p.q[i].name}, ${F0.format(p.best.st[i])} h</li>`).join('')}</ol></div></div><p class="fine">${p.save > 50 ? `Saves ${kg(p.save)} CO₂.` : 'No change needed.'} ${p.n} orders checked. Hours are the expected wait from now.</p></div>`).join(''));
}

/* ---------- 5 reports ---------- */
let RHTML = '';
function report() {
  const s = byId(U.rship); $('rship').value = s.id; const t = total(s), vis = visible(s), r = rate(s), pr = vis ? peer(s) : null, op = options(s).sort((a, b) => b.val - a.val), when = dtf.format(clock());
  const rng_ = [.7, 1.3].map(k => PH.reduce((a, p) => { const c = s.call[p]; if (!c.h) return a; const e = estimate(s, p, p === 'sea' ? s.vIn : p === 'transit' ? 7 : 0), q = (e.cA + e.cB) / e.co2; return a + c.co2 * (1 + (k - 1) * q); }, 0));
  const seg_ = PH.filter(p => s.call[p].co2 > 0), D = damage(t), C = CLS[s.cls];
  const lo = t.co2 / 1000 * ASSUME.carbon + (t.nox * 9.97 + t.sox * 8.3) * ASSUME.eurusd * ASSUME.transfer, hi = t.co2 / 1000 * 127 + (t.nox * 22.1 + t.sox * 17.9) * ASSUME.eurusd * ASSUME.transfer;
  RHTML = `<h2>${s.name}: ship emission report</h2><p class="sim"><b>Simulated ship.</b> All emissions below are calculated estimates, not measurements.</p><p>Prepared ${when}, simulated port time. Covers the ${vis ? 'present' : 'last'} port call.</p>
  <dl><div><dt>Ship type</dt><dd>${C.n}, ${C.sz}</dd></div><div><dt>Deadweight</dt><dd>${F0.format(s.dwt)} t</dd></div><div><dt>Built</dt><dd>${s.built} (NOx Tier ${['0', 'I', 'II'][s.tier]})</dd></div><div><dt>Main engine</dt><dd>${F0.format(s.mcr)} kW</dd></div><div><dt>Fuel</dt><dd>${FUEL[s.act.fuel || s.fuel ? 1 : 0]}</dd></div><div><dt>Cargo</dt><dd>${s.cargo}</dd></div><div><dt>Status</dt><dd>${vis ? status(s) + ', ' + place(s) : 'Outside port limits'}</dd></div><div><dt>Position</dt><dd>${vis ? dm(s.pos) : 'Not tracked'}</dd></div></dl>
  <h3>Estimated emissions this call</h3><div class="kp"><div><b>${kg(t.co2)}</b><span>CO₂</span></div><div><b>${kg(t.sox)}</b><span>SOx</span></div><div><b>${kg(t.nox)}</b><span>NOx</span></div><div><b>${kg(t.fuel)}</b><span>fuel</span></div></div>
  <p>If generator and boiler loads were 30% lower or higher than assumed, CO₂ would be ${kg(rng_[0])} to ${kg(rng_[1])}.</p>
  <h3>Where it came from</h3><div class="sbar">${seg_.map(p => { const q = s.call[p].co2 / t.co2; return `<i style="flex:${q} 1 0;background:${PC[p]}" data-t="${PHN[p]}: ${pct(q)} of CO₂">${q > .09 ? pct(q) : ''}</i>`; }).join('')}</div><div class="key">${seg_.map(p => `<span><i style="background:${PC[p]}"></i>${PHN[p]}</span>`).join('')}<span>Share of CO₂</span></div>
  <div class="tbl"><table><thead><tr><th>Phase</th><th>Hours</th><th>Fuel, t</th><th>CO₂, t</th><th>SOx, kg</th><th>NOx, kg</th></tr></thead><tbody>${seg_.map(p => { const c = s.call[p]; return `<tr><td>${PHN[p]}</td><td>${F1.format(c.h)}</td><td>${F1.format(c.fuel / 1000)}</td><td>${F1.format(c.co2 / 1000)}</td><td>${F1.format(c.sox)}</td><td>${F0.format(c.nox)}</td></tr>`; }).join('')}</tbody><tfoot><tr><td>Total</td><td>${F1.format(t.h)}</td><td>${F1.format(t.fuel / 1000)}</td><td>${F1.format(t.co2 / 1000)}</td><td>${F1.format(t.sox)}</td><td>${F0.format(t.nox)}</td></tr></tfoot></table></div>
  <h3>Environmental and economic impact</h3><p>Damage from this call is put at ${usd(D)} (${bdt(D)}), within a range of ${usd(lo)} to ${usd(hi)} using the lower and upper published prices. Energy for the call cost about ${usd(t.usd)}, of which ${usd(s.call.anchor.usd)} went on waiting at anchorage.</p>
  <h3>Comparison with similar ships</h3><p>${!vis ? 'No live comparison while the ship is outside port limits.' : `Present rate: ${kg(r.co2)} CO₂ per hour, against ${kg(pr.ex)} expected for this class, size, phase and speed. ${pr.flag ? `This is unusually high (${pct(pr.over)} above peers). ${pr.why.length ? 'Likely reason: ' + pr.why.join('; ') + '.' : ''}` : 'This is within the normal range.'}`}</p>
  <h3>Recommended actions</h3>${op.length ? `<ul>${op.map(o => `<li><b>${MEAS[o.k].n}.</b> ${o.why} Estimated saving over ${F0.format(Math.max(1, o.h))} h: ${kg(o.d.co2)} CO₂, ${kg(o.d.sox)} SOx, ${kg(o.d.nox)} NOx${o.usd >= 0 ? `, and ${usd(o.usd)} in energy` : `, for ${usd(-o.usd)} more in fuel`}.${o.need ? ' ' + o.need + '.' : ''}</li>`).join('')}</ul>` : '<p>No further action suggested at this stage of the call.</p>'}
  <h3>Method</h3><p>Engine power by phase × hours × published emission factors (ICCT 2017). Speed and position come from simulated AIS and radar. Generator and boiler loads come from ${s.decl ? 'a simulated pre-arrival declaration' : 'class averages with small random variation'}. Fine particles are not included.</p>`;
  $('report').innerHTML = RHTML; $('rcsv').hidden = $('rdl').hidden = !U.cap.dl;
}
const PRINT = `:root{--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600}body{font:16px/1.5 Barlow,"Segoe UI",Arial,sans-serif;color:#11282f;max-width:820px;margin:32px auto;padding:0 20px;print-color-adjust:exact;-webkit-print-color-adjust:exact}h2{font-size:28px;margin:0}h3{margin:24px 0 8px}dl,.kp{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}dt,.kp span{color:#4c626a;font-size:14px}dd{margin:0}.kp b{display:block;font-size:24px}.sim{background:#f4e5b8;padding:6px 10px;display:inline-block}.sbar{display:flex;gap:2px;height:28px}.sbar i{font-style:normal;font-size:14px;line-height:28px;padding-left:6px;border-radius:4px}.key{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px;margin:6px 0}.key i{display:inline-block;width:12px;height:12px;margin-right:6px;border-radius:3px}table{border-collapse:collapse;width:100%}td,th{text-align:right;padding:7px;border-bottom:1px solid #cfdadd}td:first-child,th:first-child{text-align:left}tfoot td{font-weight:600}h3{break-after:avoid}`;
const reportFile = () => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${byId(U.rship).name} emission report (simulated)</title><style>${PRINT}</style><body>${RHTML}</body></html>`;
function csv() {
  const q = v => /[",]/.test(v) ? `"${v}"` : v, rows = [['data_status', 'port_time', 'ship', 'type', 'dwt', 'built', 'status', 'location', 'lat', 'lon', 'speed_kn', 'co2_kg_h_est', 'sox_kg_h_est', 'nox_kg_h_est', 'co2_call_kg_est', 'sox_call_kg_est', 'nox_call_kg_est', 'fuel_call_kg_est', 'damage_call_usd_est', 'unusual']];
  for (const s of S.ships.filter(visible)) { const r = rate(s), t = total(s); rows.push(['SIMULATED', dtf.format(clock()), s.name, type(s), s.dwt, s.built, status(s), place(s), s.pos[0].toFixed(4), s.pos[1].toFixed(4), s.v.toFixed(1), r.co2.toFixed(1), r.sox.toFixed(2), r.nox.toFixed(2), t.co2.toFixed(0), t.sox.toFixed(1), t.nox.toFixed(1), t.fuel.toFixed(0), damage(t).toFixed(0), s.flag ? 'yes' : 'no'].map(v => q(String(v)))); }
  return '\ufeff' + rows.map(r => r.join(',')).join('\r\n');
}

/* ---------- optional platform features ---------- */
let save = () => { };
async function caps() {
  if (!window.claude || !window.claude.use) return;
  window.claude.use('downloads').then(d => { if (!d) return; U.cap.dl = 1; $('rcsv').hidden = $('rdl').hidden = false; save = (filename, data) => d.save({ filename, data }).then(() => say('Saved'), e => say(e.code === 'declined' ? 'Not saved' : 'The file could not be saved here')); }).catch(() => { });
  window.claude.use('sample').then(sm => {
    if (!sm) return; $('askform').hidden = false; let busy = 0;
    const run = async q => {
      if (busy) return; busy = 1; ai = 1; const B = $('ai-brief'); B.textContent = 'Reading the current figures…';
      const D = { port_time: dtf.format(clock()), totals_kg_per_hour: { co2: Math.round(sum('co2')), sox: Math.round(sum('sox')), nox: Math.round(sum('nox')) }, ships: live.map(s => ({ name: s.name, type: type(s), status: status(s), place: place(s), speed_kn: +s.v.toFixed(1), co2_kg_h: Math.round(R[s.id].co2), sox_kg_h: +R[s.id].sox.toFixed(2), nox_kg_h: +R[s.id].nox.toFixed(1), above_peers_pct: Math.round(s.pr.over * 100), flagged: s.flag, reason: s.pr.why })), sox_hotspots: hotspots('sox').map(h => ({ place: h.n, share_pct: Math.round(h.share * 100), ships: h.m.length })), actions: allOptions().sort((a, b) => b.val - a.val).slice(0, 14).map(o => ({ ship: o.s.name, action: MEAS[o.k].n, hours: Math.round(o.h), co2_kg: Math.round(o.d.co2), sox_kg: +o.d.sox.toFixed(1), energy_saving_usd: Math.round(o.usd), needs_new_equipment: !!o.need })) };
      try {
        const r = await sm(`You support the duty officer of a port emission monitoring prototype for Chattogram, Bangladesh. The JSON is simulated data and model estimates, never measurements. Use only these figures. If they cannot answer the question, say so.\nWrite plain text without markdown, headings or em dashes, in short paragraphs, at most 150 words.\n\nTask: ${q}\n\nJSON:\n${JSON.stringify(D)}`, { modelTier: 'default', cache: false, onText: ({ text }) => { B.textContent = text; } });
        B.textContent = r.text;
      } catch (e) { ai = null; B.textContent = summary() + '\n\nClaude did not answer' + (e && e.code === 'rate_limited' ? ' because of a usage limit. Try again later.' : '. The automatic briefing is shown instead.'); ai = 1; }
      busy = 0;
    };
    $('askform').onsubmit = e => { e.preventDefault(); const q = $('ask').value.trim(); if (q) run(q); }; $('askbrief').onclick = () => run('Write a shift briefing: the overall picture, which ships to call first and why, and the two most useful actions.');
  }).catch(() => { });
}

const H = window.claude && window.claude.hot;
if (H && H.snapshot) H.snapshot(() => ({ u: { sel: U.sel, pol: U.pol, speed: U.speed, heat: U.heat, names: U.names, radar: U.radar, filt: U.filt, rship: U.rship }, a: { ...ASSUME }, w: { ...WIND } }));
if (H && H.ready) H.ready(start); else start(H && H.data);
}
