/* Simulation, emission model and analysis. No drawing code here.
   Every ship, movement and declaration is invented. Emission results are calculated, never measured. */

/* ---------- small helpers ---------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = rng(20261223);
const gauss = (r = rnd) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.283185 * r());
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const KX = Math.cos(22.2 * Math.PI / 180);
/* nautical miles between two [lat, lon] points, flat-earth is fine at this scale */
const nm = (a, b) => Math.hypot((b[0] - a[0]) * 60, (b[1] - a[1]) * 60 * KX);
const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * KX, b[0] - a[0]) * 180 / Math.PI + 360) % 360;

/* ---------- emission factors (sources are listed on the page) ---------- */
const EF = {
  /* g CO2 per kWh, [residual fuel, distillate] */
  co2: { SSD: [607, 593], MSD: [670, 658], AE: [707, 696], BLR: [950, 962] },
  /* tonnes CO2 per tonne of fuel */
  cf: [3.114, 3.206],
  sulphur: [0.50, 0.10],
  noxME: { SSD: [[18.10, 17.01], [17.00, 15.98], [14.40, 13.54]], MSD: [[14.0, 13.16], [10.85, 10.85], [8.65, 8.65]] },
  noxAE: [[14.7, 13.82], [10.85, 10.85], [8.65, 8.65]],
  noxBLR: [2.1, 2.0],
  /* low-load NOx multiplier by main engine load in percent */
  lla: [[2, 4.63], [3, 2.92], [4, 2.21], [5, 1.83], [6, 1.60], [7, 1.45], [8, 1.35], [9, 1.27], [10, 1.22], [12, 1.14], [15, 1.06], [20, 1]]
};
const FUEL = ['VLSFO, 0.50% sulphur', 'Marine gas oil, 0.10% sulphur'];
function lowLoad(p) {
  const t = EF.lla; p *= 100;
  if (p <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (p <= t[i][0]) { const [x0, y0] = t[i - 1], [x1, y1] = t[i]; return y0 + (y1 - y0) * (p - x0) / (x1 - x0); }
  return 1;
}

/* ---------- ship classes: auxiliary and boiler kW by phase ---------- */
const PH = ['sea', 'anchor', 'transit', 'berth'];
const PHN = { sea: 'Sea approach', anchor: 'Anchorage', transit: 'Channel transit', berth: 'Berth' };
const CLS = {
  bulkS: { n: 'Bulk carrier', sz: '10,000 to 35,000 DWT', ae: [190, 190, 310, 280], bo: [0, 50, 50, 50], mcr: 5900, vd: 14, dwt: 29000 },
  bulkM: { n: 'Bulk carrier', sz: '35,000 to 60,000 DWT', ae: [260, 260, 420, 370], bo: [0, 100, 100, 100], mcr: 9400, vd: 14.3, dwt: 55000 },
  bulkL: { n: 'Bulk carrier', sz: '60,000 to 100,000 DWT', ae: [420, 420, 680, 600], bo: [0, 200, 200, 200], mcr: 10200, vd: 14.3, dwt: 74000 },
  contS: { n: 'Container ship', sz: '1,000 to 2,000 TEU', ae: [820, 820, 1320, 600], bo: [0, 290, 290, 290], mcr: 14500, vd: 19.2, dwt: 22000 },
  contM: { n: 'Container ship', sz: '2,000 to 3,000 TEU', ae: [1230, 1230, 1800, 700], bo: [0, 350, 350, 350], mcr: 21000, vd: 21, dwt: 34000 },
  gcS: { n: 'General cargo', sz: '5,000 to 10,000 DWT', ae: [170, 170, 250, 330], bo: [0, 75, 75, 75], mcr: 3400, vd: 13, dwt: 8000 },
  gcL: { n: 'General cargo', sz: 'over 10,000 DWT', ae: [490, 490, 730, 970], bo: [0, 100, 100, 100], mcr: 7000, vd: 14.8, dwt: 17500 },
  tankM: { n: 'Oil tanker', sz: '20,000 to 60,000 DWT', ae: [750, 750, 1125, 750], bo: [150, 300, 300, 1500], mcr: 9400, vd: 14.6, dwt: 46000 },
  chem: { n: 'Chemical tanker', sz: '10,000 to 20,000 DWT', ae: [230, 230, 330, 490], bo: [0, 250, 250, 250], mcr: 4900, vd: 13.6, dwt: 13500 },
  gasS: { n: 'LPG carrier', sz: 'under 50,000 m³', ae: [240, 240, 360, 240], bo: [100, 200, 200, 1000], mcr: 3900, vd: 14, dwt: 6500 },
  roro: { n: 'Vehicle carrier', sz: 'over 5,000 GT', ae: [950, 1200, 2720, 1200], bo: [0, 300, 300, 300], mcr: 11000, vd: 19, dwt: 15000 },
  light: { n: 'Lighter vessel', sz: 'coastal, about 2,000 DWT', ae: [50, 40, 60, 60], bo: [0, 0, 0, 0], mcr: 900, vd: 10.5, dwt: 2000, e: 'MSD' }
};
const tierOf = y => y >= 2011 ? 2 : y >= 2000 ? 1 : 0;

/* Core estimate: hourly fuel and emissions for a ship in a phase at a speed.
   o may switch measures on: aux, boiler, fuel, shore. All outputs are kg per hour. */
function estimate(s, ph, v, o = {}) {
  const c = CLS[s.cls], i = PH.indexOf(ph), f = o.fuel || s.fuel ? 1 : 0, e = c.e || 'SSD';
  const load = v > 0.6 ? clamp((v / s.vd) ** 3, 0.02, 0.95) : 0;
  const me = s.mcr * load;
  let ae = c.ae[i] * (o.aux ? Math.min(s.auxK, 1) * 0.9 : s.auxK);
  const bo = c.bo[i] * (o.boiler ? Math.min(s.boK, 1) * 0.7 : s.boK);
  let grid = 0, el = 0;
  if (o.shore && ph === 'berth') { el = ae; grid = ae * ASSUME.grid; ae = 0; }
  const fl = (g, kwh) => g * kwh / 1000;
  const cM = fl(EF.co2[e][f], me), cA = fl(EF.co2.AE[f], ae), cB = fl(EF.co2.BLR[f], bo);
  const co2 = cM + cA + cB, fuel = co2 / EF.cf[f];
  const sox = fuel * 2 * 0.97753 * EF.sulphur[f] / 100;
  const nM = fl(EF.noxME[e][s.tier][f] * (load ? lowLoad(load) : 1), me), nA = fl(EF.noxAE[s.tier][f], ae), nB = fl(EF.noxBLR[f], bo);
  return { co2, sox, nox: nM + nA + nB, fuel, me, ae, bo, grid, el, load, cM, cA, cB, f };
}

/* ---------- money and conversion inputs; the user can edit these on the page ---------- */
const ASSUME = { carbon: 63, nox: 14.8, so2: 11.5, transfer: 0.20, eurusd: 1.08, vlsfo: 775, mgo: 967, bdt: 124.7, grid: 0.62, elec: 0.11 };
const damage = (e, k = 1) => (e.co2 / 1000) * ASSUME.carbon + (e.nox * ASSUME.nox + e.sox * ASSUME.so2) * ASSUME.eurusd * ASSUME.transfer * k;
const fuelCost = (kg, f) => kg / 1000 * (f ? ASSUME.mgo : ASSUME.vlsfo);

/* ---------- places ---------- */
const PATENGA = [22.2257, 91.8033], RADAR_NM = 13;
const AREAS = [
  { k: 'A', n: 'Alpha anchorage', p: [[22.2193, 91.7681], [22.2329, 91.7586], [22.2483, 91.7519], [22.2626, 91.6952], [22.2150, 91.6950]] },
  { k: 'B', n: 'Bravo anchorage', p: [[22.2050, 91.6950], [22.2050, 91.7690], [22.1650, 91.7750], [22.1650, 91.6950]] },
  { k: 'C', n: 'Charlie anchorage', p: [[22.1550, 91.7050], [22.1550, 91.7800], [22.0980, 91.7850], [22.0980, 91.7050]] }
];
const SPOTS = {
  A: [[22.2500, 91.7120], [22.2470, 91.7330], [22.2330, 91.7200], [22.2280, 91.7420], [22.2230, 91.7040]],
  B: [[22.1960, 91.7080], [22.1965, 91.7290], [22.1930, 91.7500], [22.1800, 91.7170], [22.1780, 91.7390], [22.1760, 91.7600], [22.1690, 91.7030], [22.1985, 91.7640]],
  C: [[22.1440, 91.7200], [22.1430, 91.7420], [22.1450, 91.7650], [22.1270, 91.7300], [22.1250, 91.7540], [22.1100, 91.7180], [22.1080, 91.7420], [22.1090, 91.7690]]
};
const ZONES = [['Alpha anchorage', 22.236, 91.722], ['Bravo anchorage', 22.187, 91.735], ['Charlie anchorage', 22.127, 91.744], ['Karnaphuli entrance', 22.228, 91.806], ['Guptakhal oil jetties', 22.262, 91.834], ['NCT and CCT container berths', 22.288, 91.796], ['GCB general cargo berths', 22.311, 91.807], ['Sadarghat lighter berths', 22.330, 91.844]];
const TERM = {
  NCT: { n: 'New Mooring Container Terminal', at: [5.55, 5.72, 5.89, 6.06], svc: 46, sh: 'New Mooring (NCT)' },
  CCT: { n: 'Chittagong Container Terminal', at: [6.42, 6.60], svc: 50, sh: 'Container terminal (CCT)' },
  GCB: { n: 'General Cargo Berth', at: [6.95, 7.12, 7.29, 7.46, 7.63], svc: 88, sh: 'General Cargo Berth' },
  DOJ: { n: 'Dolphin Oil Jetty', at: [3.55, 3.75], svc: 34, sh: 'Dolphin Oil Jetty' }
};
/* river distance lookup */
const RIV = GEO.river, RCUM = [0];
for (let i = 1; i < RIV.length; i++) RCUM.push(RCUM[i - 1] + nm(RIV[i - 1], RIV[i]));
function along(path, cum, d, off = 0) {
  d = clamp(d, 0, cum[cum.length - 1]);
  let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
  const a = path[i - 1], b = path[i], L = cum[i] - cum[i - 1] || 1e-9, t = (d - cum[i - 1]) / L, br = bearing(a, b);
  const r = (br - 90) * Math.PI / 180;
  return { p: [a[0] + (b[0] - a[0]) * t + off / 60 * Math.cos(r), a[1] + (b[1] - a[1]) * t + off / 60 * Math.sin(r) / KX], br, i };
}
const mk = path => { const cum = [0]; for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + nm(path[i - 1], path[i])); return { path, cum, len: cum[cum.length - 1] }; };
const riverTo = d => { const o = []; for (let i = 0; i < RIV.length && RCUM[i] < d - 0.05; i++) o.push(RIV[i]); return o; };
const SEA_IN = [[21.70, 91.640], [21.95, 91.672], [22.06, 91.690]], GATE = [22.195, 91.784];
const SEA_OUT = [[22.195, 91.790], [22.09, 91.803], [21.98, 91.765], [21.70, 91.690]];

/* ---------- the sample fleet (all names invented) ---------- */
/* name, class, built, dwt factor, terminal, start state, state data, extras */
const FLEET = [
  ['MV Coral Meridian', 'bulkL', 2012, 1.02, 'OA', 'anchor', 'A0', { w: 88, stay: 120, cargo: 'Wheat' }],
  ['MV Silver Harrier', 'bulkL', 2008, .92, 'OA', 'anchor', 'A1', { w: 52, stay: 150, cargo: 'Limestone' }],
  ['MV Baltic Fern', 'bulkM', 2004, 1.03, 'OA', 'anchor', 'A3', { w: 96, stay: 190, auxK: 1.78, boK: 1.4, cargo: 'Clinker' }],
  ['MT Golden Quill', 'tankM', 2010, 1.0, 'DOJ', 'anchor', 'A2', { w: 41, cargo: 'Diesel oil' }],
  ['MV Delta Weaver', 'contS', 2007, 1.05, 'NCT', 'anchor', 'B1', { w: 30, cargo: 'Containers' }],
  ['MV Straits Lantern', 'contM', 2009, 1.0, 'NCT', 'anchor', 'B2', { w: 21, cargo: 'Containers' }],
  ['MV Orchid Passage', 'contS', 2001, .82, 'CCT', 'anchor', 'B4', { w: 44, auxK: 1.46, boK: 1.5, cargo: 'Containers' }],
  ['MV Northern Sparrow', 'gcL', 2013, .98, 'GCB', 'anchor', 'B5', { w: 60, cargo: 'Steel coil' }],
  ['MT Amber Kestrel', 'chem', 2014, 1.0, 'DOJ', 'anchor', 'B0', { w: 18, cargo: 'Palm oil' }],
  ['MV Teal Horizon', 'bulkS', 2011, 1.1, 'GCB', 'anchor', 'B3', { w: 73, cargo: 'Fertiliser' }],
  ['MV Granite Bay', 'bulkM', 2015, 1.05, 'OA', 'anchor', 'C1', { w: 66, stay: 130, cargo: 'Coal' }],
  ['MV Lotus Pioneer', 'gcS', 1998, 1.0, 'GCB', 'anchor', 'C4', { w: 95, cargo: 'Rice' }],
  ['LPG Blue Heron', 'gasS', 2016, 1.0, 'DOJ', 'anchor', 'C0', { w: 12, cargo: 'LPG' }],
  ['MV Willow Point', 'bulkS', 2006, .95, 'GCB', 'anchor', 'C3', { w: 38, cargo: 'Scrap' }],
  ['MV Monsoon Trader', 'contS', 2006, 1.0, 'NCT', 'berth', 0, { left: 11.55, cargo: 'Containers' }],
  ['MV Pearl Estuary', 'contM', 2008, .95, 'NCT', 'berth', 1, { left: 29, cargo: 'Containers' }],
  ['MV Harbour Finch', 'contS', 2012, 1.08, 'NCT', 'berth', 2, { left: 43, fuel: 1, cargo: 'Containers' }],
  ['MV Ganges Clover', 'contS', 2010, 1.02, 'NCT', 'berth', 3, { left: 37, cargo: 'Containers' }],
  ['MV Jade Current', 'contS', 2003, .9, 'CCT', 'berth', 0, { left: 22, cargo: 'Containers' }],
  ['MV Cedar Isle', 'contS', 2009, .95, 'CCT', 'berth', 1, { left: 40, cargo: 'Containers' }],
  ['MV Iron Petrel', 'gcL', 2005, 1.05, 'GCB', 'berth', 0, { left: 31, auxK: 1.52, boK: 1.2, cargo: 'Steel billet' }],
  ['MV Sundew', 'bulkS', 2012, .9, 'GCB', 'berth', 1, { left: 3.6, cargo: 'Pulses' }],
  ['MV Ocean Carousel', 'roro', 2011, 1.0, 'GCB', 'berth', 2, { left: 20, cargo: 'Vehicles' }],
  ['MV Kestrel Reach', 'gcS', 2003, 1.05, 'GCB', 'berth', 3, { left: 10.9, cargo: 'Bagged cement' }],
  ['MV Juniper Sound', 'bulkS', 2014, 1.0, 'GCB', 'berth', 4, { left: 7.8, cargo: 'Fertiliser' }],
  ['MT River Opal', 'chem', 2009, 1.02, 'DOJ', 'berth', 0, { left: 2.2, cargo: 'Soybean oil' }],
  ['MT Topaz Drift', 'tankM', 2013, .95, 'DOJ', 'berth', 1, { left: 26, cargo: 'Furnace oil' }],
  ['MV Banyan Crest', 'bulkS', 2013, 1.05, 'GCB', 'away', 0.8, { v: 11.6, cargo: 'Wheat' }],
  ['MV Linden Bay', 'gcL', 2006, .95, 'GCB', 'away', 4.4, { v: 12.6, cargo: 'Steel plate' }],
  ['MV Copper Sky', 'contS', 2008, .92, 'NCT', 'away', 6.3, { v: 14.2, cargo: 'Containers' }],
  ['MT Slate Harbour', 'chem', 2011, 1.03, 'DOJ', 'away', 2.6, { v: 11.8, cargo: 'Palm oil' }],
  ['MV Eastern Compass', 'contM', 2010, 1.04, 'NCT', 'away', 10.7, { v: 14.5, cargo: 'Containers' }],
  ['MV Saffron Tide', 'bulkM', 2007, .97, 'OA', 'away', 10.0, { v: 12.2, stay: 140, cargo: 'Clinker' }],
  ['MV Marigold Strait', 'contS', 2005, .98, 'CCT', 'away', 11.0, { v: 14, cargo: 'Containers' }],
  ['MV Quiet Lagoon', 'gcL', 2009, .9, 'GCB', 'away', 11.3, { v: 12.8, cargo: 'Machinery' }],
  ['LV Tista 4', 'light', 2008, 1.0, 'LV', 'light', [0, 0.10], {}],
  ['LV Surma 2', 'light', 2003, .9, 'LV', 'light', [1, 0.55], {}],
  ['LV Halda 7', 'light', 2012, 1.1, 'LV', 'light', [2, 0.30], {}],
  ['LV Sangu 1', 'light', 1999, .9, 'LV', 'light', [10, 0.70], { dark: 1 }],
  ['LV Feni 9', 'light', 2010, 1.0, 'LV', 'light', [0, 0.90], {}]
];

const zero = () => ({ co2: 0, sox: 0, nox: 0, fuel: 0, h: 0, usd: 0 });
const addTo = (a, r, h, f) => { a.co2 += r.co2 * h; a.sox += r.sox * h; a.nox += r.nox * h; a.fuel += r.fuel * h; a.h += h; a.usd += fuelCost(r.fuel * h, f) + r.el * h * ASSUME.elec; };

const S = { t: -12, t0: 0, ships: [], hist: [], policy: 'fcfs', avoided: zero(), lastH: -99, log: [] };

function buildFleet() {
  S.ships = FLEET.map(([name, cls, built, k, term, st, d, x], i) => {
    const c = CLS[cls];
    const s = {
      id: 'S' + String(i + 1).padStart(2, '0'), name, cls, built, tier: tierOf(built), term, cargo: x.cargo || 'Lightered bulk',
      dwt: Math.round(c.dwt * k / 100) * 100, mcr: Math.round(c.mcr * k / 10) * 10, vd: c.vd, fuel: x.fuel || 0,
      auxK: x.auxK || +(1 + gauss() * .09).toFixed(2), boK: x.boK || +(1 + gauss() * .1).toFixed(2), decl: x.auxK || x.boK ? 1 : 0,
      vIn: x.v || 12, dark: x.dark || 0, v: 0, crs: Math.round(rnd() * 360), pos: [21.7, 91.64], act: {}, trail: [], ph: 'sea', st, since: S.t
    };
    s.svc = (TERM[term] || { svc: 0 }).svc * (0.8 + rnd() * .45);
    s.stay = x.stay; reset(s);
    if (st === 'anchor') { s.spot = d; s.pos = SPOTS[d[0]][+d[1]].slice(); s.ph = 'anchor'; s.arr = S.t - x.w; addTo(s.call.anchor, estimate(s, 'anchor', 0), x.w, s.fuel); addTo(s.call.sea, estimate(s, 'sea', s.vIn), 3, s.fuel); }
    if (st === 'berth') { berthPos(s, term, d); s.slot = d; s.ph = 'berth'; s.left = x.left; const w = 20 + rnd() * 50; s.arr = S.t - w - 24; addTo(s.call.sea, estimate(s, 'sea', s.vIn), 3, s.fuel); addTo(s.call.anchor, estimate(s, 'anchor', 0), w, s.fuel); addTo(s.call.transit, estimate(s, 'transit', 7), 1.6, s.fuel); addTo(s.call.berth, estimate(s, 'berth', 0), Math.max(4, s.svc - s.left), s.fuel); s.waited = w; }
    if (st === 'away') { s.back = S.t + d; }
    if (st === 'light') { s.mother = d[0]; s.cyc = d[1]; }
    return s;
  });
}
function reset(s) { s.call = { sea: zero(), anchor: zero(), transit: zero(), berth: zero() }; s.arr = S.t; s.waited = 0; }
function berthPos(s, term, k) { const a = along(RIV, RCUM, TERM[term].at[k], -0.085); s.pos = a.p; s.crs = a.br; }
const byId = id => S.ships.find(s => s.id === id);
const visible = s => s.st !== 'away';

/* ---------- movement ---------- */
function freeSpot(z) { const used = new Set(S.ships.filter(s => s.spot).map(s => s.spot)); for (const k of z) for (let i = 0; i < SPOTS[k].length; i++) if (!used.has(k + i)) return k + i; return 'C7'; }
function startApproach(s) {
  reset(s); s.st = 'approach'; s.ph = 'sea'; s.act = {}; s.trail = [];
  s.spot = freeSpot(s.cls === 'bulkL' || s.cls === 'bulkM' ? 'ACB' : 'BCA');
  s.route = mk([...SEA_IN, SPOTS[s.spot[0]][+s.spot[1]]]); s.d = 0; s.v = s.vIn; s.pos = SEA_IN[0].slice();
}
function startTransit(s, slot) {
  s.waited = S.t - s.arr; s.slot = slot; s.st = 'transit'; s.ph = 'transit'; const from = s.pos.slice(); s.spot = null;
  const d = TERM[s.term].at[slot]; s.route = mk([from, GATE, ...riverTo(d), along(RIV, RCUM, d, -0.085).p]); s.d = 0;
}
function startOut(s) {
  const from = s.pos.slice(), sl = s.slot; s.st = 'out'; s.ph = 'transit'; s.slot = null; s.spot = null;
  const riv = sl != null ? riverTo(TERM[s.term].at[sl]).reverse() : [];
  s.route = mk([from, ...riv, ...SEA_OUT]); s.d = 0; s.rivLen = sl != null ? mk([from, ...riv, SEA_OUT[0]]).len : 0;
}
const slotBusy = (term, k) => S.ships.some(s => s.term === term && s.slot === k && (s.st === 'berth' || s.st === 'transit'));
const queueOf = term => S.ships.filter(s => s.term === term && s.st === 'anchor').sort((a, b) => a.arr - b.arr);

function step(h) {
  S.t += h;
  for (const s of S.ships) {
    if (s.st === 'away') { if (S.t >= s.back) startApproach(s); continue; }
    if (s.st === 'light') lighter(s, h);
    else if (s.st === 'berth') { s.v = 0; s.left -= h; if (s.left <= 0) startOut(s); }
    else if (s.st === 'anchor') {
      s.v = 0.1 + 0.1 * Math.abs(Math.sin(S.t * 3 + s.pos[1] * 900));
      s.crs = (s.crs + (tideHeading() - s.crs) * Math.min(1, h * 2) + 360) % 360;
      if (s.term === 'OA' && S.t - s.arr > s.stay) startOut(s);
    } else {
      const left = s.route.len - s.d;
      let tv = s.st === 'approach' ? (s.act.slow || s.vIn) : s.st === 'transit' ? (s.d < s.route.cum[1] ? 8.5 : 6.8) : (s.d < s.rivLen ? 7 : s.vIn * .95);
      if (s.st !== 'out') tv = Math.min(tv, 2 + left * 5);
      s.v += (tv - s.v) * Math.min(1, h * 9); s.d += s.v * h;
      const a = along(s.route.path, s.route.cum, s.d); s.pos = a.p; s.crs = a.br;
      if (s.st === 'out') s.ph = s.d < s.rivLen ? 'transit' : 'sea';
      if (left <= 0.04) {
        if (s.st === 'approach') { s.st = 'anchor'; s.ph = 'anchor'; s.arr = S.t; s.v = 0; delete s.act.slow; }
        else if (s.st === 'transit') { s.st = 'berth'; s.ph = 'berth'; s.v = 0; s.left = s.svc; berthPos(s, s.term, s.slot); }
        else { s.st = 'away'; s.back = S.t + 5 + rnd() * 26; s.v = 0; continue; }
      }
    }
    const r = rate(s), b = rate(s, true);
    addTo(s.call[s.ph], r, h, r.f);
    for (const k of ['co2', 'sox', 'nox', 'fuel']) S.avoided[k] += (b[k] - r[k]) * h;
    S.avoided.co2 -= r.grid * h;
  }
  /* berth allocation */
  for (const t in TERM) for (let k = 0; k < TERM[t].at.length; k++) if (!slotBusy(t, k)) {
    const q = queueOf(t); if (!q.length) break;
    startTransit(S.policy === 'opt' && q.length > 1 ? planBerths(t).best.order[0] : q[0], k);
  }
  if (S.t - S.lastH >= 1 / 12 - 1e-6) { S.lastH = S.t; sample(); }
}
const tideHeading = () => Math.sin(S.t / 12.42 * 6.283) > 0 ? 350 : 172;
function lighter(s, h) {
  s.end ||= 9.2 + .28 * (S.ships.indexOf(s) % 5);
  const m = S.ships[s.mother], mp = visible(m) && m.st === 'anchor' ? m.pos : SPOTS.A[4];
  if (!s.route || s.moved !== mp[0]) { s.moved = mp[0]; s.route = mk([[mp[0] + (s.cyc > .5 ? .0035 : -.0035), mp[1] + .005], GATE, ...riverTo(s.end), along(RIV, RCUM, s.end, -.05).p]); }
  /* cycle: load 0 to .28, inward .28 to .5, discharge .5 to .78, outward .78 to 1; 15 hours */
  s.cyc = (s.cyc + h / 15) % 1; const c = s.cyc, L = s.route.len;
  const q = c < .28 ? 0 : c < .5 ? (c - .28) / .22 : c < .78 ? 1 : 1 - (c - .78) / .22;
  const a = along(s.route.path, s.route.cum, q * L); s.pos = a.p; const mov = q > 0 && q < 1;
  s.v = mov ? L / (.22 * 15) : 0; s.crs = mov && c > .78 ? (a.br + 180) % 360 : a.br;
  s.ph = mov ? 'transit' : q ? 'berth' : 'anchor';
}

/* current hourly rate; base=true ignores measures, on an equal-distance footing for slow steaming */
function rate(s, base) {
  if (!base) return estimate(s, s.ph, s.v, s.act);
  if (s.act.slow && s.st === 'approach') {
    const r = estimate(s, 'sea', s.vIn), k = s.v / s.vIn, m = estimate(s, 'sea', 0);
    for (const x of ['co2', 'sox', 'nox', 'fuel']) r[x] = m[x] + (r[x] - m[x]) * k;
    return r;
  }
  return estimate(s, s.ph, s.v, {});
}
const total = s => { const z = zero(); for (const p of PH) for (const k in z) z[k] += s.call[p][k]; return z; };

function sample() {
  const h = { t: S.t, by: {}, pts: [] };
  for (const p of PH) h.by[p] = [0, 0, 0];
  for (const s of S.ships) if (visible(s)) {
    const r = rate(s); h.by[s.ph][0] += r.co2; h.by[s.ph][1] += r.sox; h.by[s.ph][2] += r.nox;
    h.pts.push(s.pos[0], s.pos[1], r.co2, r.sox, r.nox);
    if (s.v > 1) { s.trail.push(s.pos.slice()); if (s.trail.length > 18) s.trail.shift(); }
  }
  S.hist.push(h); if (S.hist.length > 145) S.hist.shift();
}

/* ---------- AIS and radar matching ---------- */
/* Each sensor sees the true position with its own noise. Contacts are paired nearest first inside a 0.2 nm gate. */
function fuse() {
  const ais = [], rad = [];
  for (const s of S.ships) if (visible(s)) {
    const j = m => [s.pos[0] + gauss(Math.random) * m / 111320, s.pos[1] + gauss(Math.random) * m / (111320 * KX)];
    if (!s.dark) ais.push({ s, p: j(12) });
    if (nm(s.pos, PATENGA) < RADAR_NM) rad.push({ s, p: j(45) });
  }
  const pairs = [];
  ais.forEach((a, i) => rad.forEach((r, k) => { const d = nm(a.p, r.p); if (d < 0.2) pairs.push([d, i, k]); }));
  pairs.sort((x, y) => x[0] - y[0]);
  const ua = new Set, ur = new Set, out = {}; let sum = 0, n = 0, wrong = 0;
  for (const [d, i, k] of pairs) if (!ua.has(i) && !ur.has(k)) { ua.add(i); ur.add(k); out[ais[i].s.id] = { src: 'AIS + radar', gap: d * 1852 }; sum += d * 1852; n++; if (ais[i].s !== rad[k].s) wrong++; }
  ais.forEach((a, i) => { if (!ua.has(i)) out[a.s.id] = { src: 'AIS only' }; });
  rad.forEach((r, k) => { if (!ur.has(k) && !out[r.s.id]) out[r.s.id] = { src: 'Radar only' }; });
  for (const s of S.ships) if (visible(s) && !out[s.id]) out[s.id] = { src: 'Radar only' };
  return { by: out, rad, matched: n, wrong, mean: n ? sum / n : 0, aisOnly: ais.length - ua.size, radOnly: rad.length - ur.size };
}

/* ---------- peer model: ridge regression trained in the browser on simulated port-call records ---------- */
const CK = Object.keys(CLS), NF = CK.length * 4 + 5;
function feats(s, ph, v) {
  const x = new Float64Array(NF), i = PH.indexOf(ph); x[CK.indexOf(s.cls) * 4 + i] = 1;
  const o = CK.length * 4, vr = v > .6 ? Math.log(clamp(v / s.vd, .2, 1)) : 0;
  x[o] = Math.log(s.dwt / CLS[s.cls].dwt); x[o + 1] = i === 0 ? vr : 0; x[o + 2] = i === 2 ? vr : 0; x[o + 3] = i === 0 ? vr * vr : 0; x[o + 4] = s.fuel;
  return x;
}
function trainPeers() {
  const r = rng(77), X = [], Y = [], P = [];
  for (let n = 0; n < 2400; n++) {
    const cls = CK[Math.floor(r() * CK.length)], c = CLS[cls], k = .8 + r() * .4, b = 1996 + Math.floor(r() * 26), ph = PH[Math.floor(r() * 4)];
    const s = { cls, dwt: c.dwt * k, mcr: c.mcr * k * (1 + gauss(r) * .05), vd: c.vd, tier: tierOf(b), fuel: r() < .15 ? 1 : 0, auxK: Math.exp(gauss(r) * .13), boK: Math.exp(gauss(r) * .16) };
    const v = ph === 'sea' ? c.vd * (.55 + r() * .35) : ph === 'transit' ? c.vd * (.33 + r() * .3) : 0;
    X.push(feats(s, ph, v)); Y.push(Math.log(estimate(s, ph, v).co2)); P.push(ph);
  }
  const nT = 1800, A = Array.from({ length: NF }, () => new Float64Array(NF + 1));
  for (let n = 0; n < nT; n++) { const x = X[n], nz = []; x.forEach((v, i) => v && nz.push(i)); for (const i of nz) { for (const j of nz) A[i][j] += x[i] * x[j]; A[i][NF] += x[i] * Y[n]; } }
  for (let i = 0; i < NF; i++) A[i][i] += .05;
  for (let i = 0; i < NF; i++) { let p = i; for (let k = i + 1; k < NF; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;[A[i], A[p]] = [A[p], A[i]]; for (let k = 0; k < NF; k++) if (k !== i && A[k][i]) { const f = A[k][i] / A[i][i]; for (let j = i; j <= NF; j++) A[k][j] -= f * A[i][j]; } }
  const w = A.map((row, i) => row[NF] / row[i]), dot = x => x.reduce((a, v, i) => a + v * w[i], 0);
  let ss = 0, st = 0, mape = 0, m = 0; const sg = {}, cnt = {}; for (let n = nT; n < X.length; n++) m += Y[n] / (X.length - nT);
  for (let n = nT; n < X.length; n++) { const e = Y[n] - dot(X[n]); ss += e * e; st += (Y[n] - m) ** 2; mape += Math.abs(Math.exp(-e) - 1); sg[P[n]] = (sg[P[n]] || 0) + e * e; cnt[P[n]] = (cnt[P[n]] || 0) + 1; }
  for (const p in sg) sg[p] = Math.max(.05, Math.sqrt(sg[p] / cnt[p]));
  return { dot, sg, r2: 1 - ss / st, mape: mape / (X.length - nT), n: nT, test: X.length - nT };
}
let PEER = null;
function peer(s) {
  const r = rate(s), ex = Math.exp(PEER.dot(feats(s, s.ph, s.v))), z = Math.log(r.co2 / ex) / PEER.sg[s.ph];
  const why = [], c = CLS[s.cls], i = PH.indexOf(s.ph);
  if (s.auxK > 1.2 && !s.act.aux) why.push(`declared auxiliary load is ${Math.round(c.ae[i] * s.auxK)} kW, against ${c.ae[i]} kW typical for its class`);
  if (s.boK > 1.2 && c.bo[i] && !s.act.boiler) why.push(`declared boiler load is ${Math.round((s.boK - 1) * 100)}% above the class value`);
  return { r, ex, z, over: r.co2 / ex - 1, why, flag: z > 2 };
}

/* ---------- pollution field: Gaussian plume shape, reported only as a relative index ---------- */
const GR = { s: 22.00, n: 22.36, w: 91.62, e: 91.98, nx: 140, ny: 150 };
const cell = (i, j) => [GR.n - (j + .5) * (GR.n - GR.s) / GR.ny, GR.w + (i + .5) * (GR.e - GR.w) / GR.nx];
const WIND = { from: 340, kn: 7 };
function plumeField(pol) {
  const F = new Float32Array(GR.nx * GR.ny), u = Math.max(1, WIND.kn * .514), th = (WIND.from + 180) * Math.PI / 180, dx = Math.sin(th), dy = Math.cos(th);
  const src = S.ships.filter(visible).map(s => ({ s, q: rate(s)[pol], x: s.pos[1] * 111320 * KX, y: s.pos[0] * 111320 }));
  for (let j = 0; j < GR.ny; j++) for (let i = 0; i < GR.nx; i++) {
    const c = cell(i, j), X = c[1] * 111320 * KX, Y = c[0] * 111320; let v = 0;
    for (const a of src) {
      const ex = X - a.x, ny = Y - a.y, d = ex * dx + ny * dy; if (d < -350) continue;
      const D = d + 450, sy = .08 * D / Math.sqrt(1 + .0001 * D) + 90, cr = ex * dy - ny * dx; if (cr > 3.5 * sy || cr < -3.5 * sy) continue;
      const sz = .06 * D / Math.sqrt(1 + .0015 * D) + 12;
      v += a.q / (Math.PI * u * sy * sz) * Math.exp(-cr * cr / (2 * sy * sy)) * Math.exp(-800 / (sz * sz));
    }
    F[j * GR.nx + i] = v;
  }
  return F;
}
/* emission density: where the last 12 hours of estimated emissions were released */
function densityField(pol) {
  const F = new Float32Array(GR.nx * GR.ny), k = { co2: 2, sox: 3, nox: 4 }[pol];
  for (const h of S.hist) for (let n = 0; n < h.pts.length; n += 5) {
    const ci = Math.floor((h.pts[n + 1] - GR.w) / (GR.e - GR.w) * GR.nx), cj = Math.floor((GR.n - h.pts[n]) / (GR.n - GR.s) * GR.ny);
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const i = ci + a, j = cj + b; if (i >= 0 && j >= 0 && i < GR.nx && j < GR.ny) F[j * GR.nx + i] += h.pts[n + k] * Math.exp(-(a * a + b * b) / 2.6); }
  }
  return F;
}
const quant = (F, q) => { const a = Array.from(F).filter(v => v > 0).sort((x, y) => x - y); return a[Math.floor(a.length * q)] || 1; };
function inPoly(p, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][0] > p[0]) !== (r[j][0] > p[0]) && p[1] < (r[j][1] - r[i][1]) * (p[0] - r[i][0]) / (r[j][0] - r[i][0]) + r[i][1]) c = !c; return c; }
const onLand = p => GEO.land.some(g => inPoly(p, g[0]) && !g.slice(1).some(h => inPoly(p, h)));
const RECEPT = [['Patenga', 22.243, 91.795], ['Halishahar', 22.318, 91.784], ['Agrabad', 22.326, 91.812], ['Karnaphuli left bank', 22.300, 91.815], ['Anwara coast', 22.205, 91.825], ['Export processing zone', 22.292, 91.780]];
const fieldAt = (F, la, lo) => { const i = clamp(Math.floor((lo - GR.w) / (GR.e - GR.w) * GR.nx), 0, GR.nx - 1), j = clamp(Math.floor((GR.n - la) / (GR.n - GR.s) * GR.ny), 0, GR.ny - 1); return F[j * GR.nx + i]; };

/* ---------- hotspots: density-based clustering (DBSCAN) of emitting ships ---------- */
function hotspots(pol) {
  const P = S.ships.filter(s => visible(s) && s.pos[0] > 22.05).map(s => ({ s, q: rate(s)[pol], c: 0 })), MIN = 3; let n = 0;
  /* berths sit closer together than anchored ships, so the river uses a shorter link distance */
  const inRiver = s => s.pos[0] > 22.225 && s.pos[1] > 91.79;
  const near = p => P.filter(o => inRiver(o.s) === inRiver(p.s) && nm(p.s.pos, o.s.pos) <= (inRiver(p.s) ? .6 : 1.5));
  for (const p of P) { if (p.c) continue; const N = near(p); if (N.length < MIN) { p.c = -1; continue; } n++; p.c = n; const Q = N.slice(); while (Q.length) { const o = Q.pop(); if (o.c === -1) o.c = n; if (o.c) continue; o.c = n; const M = near(o); if (M.length >= MIN) Q.push(...M); } }
  const all = S.ships.filter(visible).reduce((a, s) => a + rate(s)[pol], 0), out = [];
  for (let k = 1; k <= n; k++) {
    const m = P.filter(p => p.c === k).sort((a, b) => b.q - a.q), q = m.reduce((a, p) => a + p.q, 0);
    const c = [m.reduce((a, p) => a + p.s.pos[0] * p.q, 0) / q, m.reduce((a, p) => a + p.s.pos[1] * p.q, 0) / q];
    let z = ZONES[0]; for (const o of ZONES) if (nm(c, [o[1], o[2]]) < nm(c, [z[1], z[2]])) z = o;
    out.push({ n: z[0], c, q, share: q / all, m, r: Math.max(.7, ...m.map(p => nm(c, p.s.pos))) + .25 });
  }
  out.sort((a, b) => b.q - a.q);
  const seen = {}; for (const o of out) { seen[o.n] = (seen[o.n] || 0) + 1; if (seen[o.n] > 1) o.n += ' (' + ['', '', 'second', 'third', 'fourth'][seen[o.n]] + ' group)'; }
  return out;
}

/* ---------- berth sequence: exhaustive search over the waiting queue ---------- */
const MAXDELAY = 24;
function planBerths(term) {
  const q = queueOf(term).slice(0, 7), T = TERM[term];
  const free0 = T.at.map((_, k) => { const s = S.ships.find(x => x.term === term && x.slot === k && (x.st === 'berth' || x.st === 'transit')); return !s ? 0 : s.st === 'berth' ? Math.max(0, s.left) + 1.5 : s.svc + 2; });
  const w = q.map(s => rate(s).co2), run = o => { const f = free0.slice(), st = []; let c = 0, h = 0; for (const i of o) { let k = 0; for (let m = 1; m < f.length; m++) if (f[m] < f[k]) k = m; st[i] = f[k]; c += w[i] * f[k]; h += f[k]; f[k] += q[i].svc + 2; } return { st, co2: c, h }; };
  const base = q.map((_, i) => i), fcfs = run(base); let best = { ...fcfs, o: base }, n = 0;
  (function perm(a, rest) { if (!rest.length) { n++; const r = run(a); if (r.co2 < best.co2 - 1 && r.st.every((t, i) => t - fcfs.st[i] <= MAXDELAY)) best = { ...r, o: a }; return; } rest.forEach((x, i) => perm([...a, x], [...rest.slice(0, i), ...rest.slice(i + 1)])); })([], base);
  return { term, q, n, fcfs: { ...fcfs, order: q }, best: { ...best, order: best.o.map(i => q[i]) }, save: fcfs.co2 - best.co2, hours: fcfs.h - best.h };
}
/* expected wait for a ship still at sea: join the back of the queue */
function expectedWait(s) {
  if (s.term === 'OA') return 0;
  const p = planBerths(s.term), f = TERM[s.term].at.map((_, k) => { const x = S.ships.find(o => o.term === s.term && o.slot === k && (o.st === 'berth' || o.st === 'transit')); return !x ? 0 : x.st === 'berth' ? x.left + 1.5 : x.svc + 2; });
  for (const o of p.fcfs.order) { const k = f.indexOf(Math.min(...f)); f[k] += o.svc + 2; }
  return Math.max(0, Math.min(...f) - (s.route.len - s.d) / s.v);
}
/* hours a ship is expected to stay in its present phase */
function remaining(s) {
  if (s.st === 'berth') return Math.max(1, s.left);
  if (s.st === 'anchor') { if (s.term === 'OA') return Math.max(1, s.stay - (S.t - s.arr)); const p = planBerths(s.term), i = p.q.indexOf(s); return i < 0 ? 48 : Math.max(1, p.fcfs.st[i]); }
  if (s.route && s.d != null) return Math.max(.2, (s.route.len - s.d) / Math.max(s.v, 3));
  return 1;
}

/* ---------- reduction measures ---------- */
const MEAS = {
  slow: { n: 'Slow down to arrive on time', who: 'VTS and ship master' },
  aux: { n: 'Cut spare generator load', who: 'Ship chief engineer' },
  boiler: { n: 'Turn down the boiler', who: 'Ship chief engineer' },
  fuel: { n: 'Switch to 0.10% sulphur fuel', who: 'Ship operator' },
  shore: { n: 'Connect to shore power', who: 'Port authority and terminal', need: 'Needs shore power equipment at the berth and a compatible ship' }
};
function options(s) {
  if (!visible(s) || s.cls === 'light') return [];
  const out = [], now = estimate(s, s.ph, s.v, s.act), H = Math.min(24, remaining(s));
  const push = (k, r, h, why, extra = {}) => {
    const d = { co2: (now.co2 - r.co2 - (r.grid - now.grid)) * h, sox: (now.sox - r.sox) * h, nox: (now.nox - r.nox) * h };
    const usd = fuelCost(now.fuel * h, now.f) - fuelCost(r.fuel * h, r.f) - (r.el - now.el) * h * ASSUME.elec;
    out.push({ s, k, h, d, usd, dmg: damage(d), val: damage(d) + usd, why, on: false, ...extra });
  };
  if (s.st === 'approach' && !s.act.slow) {
    const L = s.route.len - s.d, w = expectedWait(s), v2 = Math.max(8, +(L / (L / s.v + w)).toFixed(1));
    if (w > 2 && L > 3 && v2 < s.vIn - 1) {
      const a = estimate(s, 'sea', s.vIn), b = estimate(s, 'sea', v2), z = estimate(s, 'sea', 0), h1 = L / s.vIn, h2 = L / v2, d = {};
      for (const x of ['co2', 'sox', 'nox', 'fuel']) d[x] = (a[x] - z[x]) * h1 - (b[x] - z[x]) * h2;
      const usd = fuelCost(d.fuel, a.f);
      out.push({ s, k: 'slow', v2, h: h2, d, usd, dmg: damage(d), val: damage(d) + usd, why: `Its berth is not expected for another ${Math.round(w + h1)} h, so arriving at ${s.vIn}\u00a0kn only adds waiting. Slowing to ${v2}\u00a0kn cuts main engine fuel over the last ${L.toFixed(0)} nm.` });
    }
  }
  const c = CLS[s.cls], i = PH.indexOf(s.ph);
  if ((s.ph === 'anchor' || s.ph === 'berth') && !(s.act.shore && s.ph === 'berth')) {
    if (!s.act.aux && s.auxK > 1.12) push('aux', estimate(s, s.ph, s.v, { ...s.act, aux: 1 }), H, `Declared load is ${Math.round(c.ae[i] * s.auxK)} kW; ${c.ae[i]} kW is typical. Ask whether a spare generator is running and can stop.`);
    if (!s.act.boiler && c.bo[i] >= 100 && !(s.ph === 'berth' && /tank|chem|gas/.test(s.cls))) push('boiler', estimate(s, s.ph, s.v, { ...s.act, boiler: 1 }), H, `Waiting ships rarely need full steam. The estimate assumes a 30% cut in boiler load.`);
    if (!s.act.fuel && !s.fuel) push('fuel', estimate(s, s.ph, s.v, { ...s.act, fuel: 1 }), H, `Cuts sulphur from the funnel by about four fifths while the ship is close to Patenga and the city.`);
  }
  if (s.ph === 'berth' && s.st === 'berth' && !s.act.shore) push('shore', estimate(s, s.ph, 0, { ...s.act, shore: 1 }), H, `Generators off at the berth. The CO₂ saving is net of grid power at ${ASSUME.grid} kg per kWh. SOx and NOx savings are local to the port.`, { need: MEAS.shore.need });
  return out.filter(o => o.d.co2 > 1 || o.d.sox > .2);
}
const allOptions = () => S.ships.flatMap(options);
/* combined effect now of switching on every measure in keys, without double counting */
function combined(keys) {
  const z = { now: zero(), then: zero() };
  for (const s of S.ships) if (visible(s)) {
    const a = rate(s), act = { ...s.act }; for (const o of options(s)) if (keys.includes(o.k) && o.k !== 'slow') act[o.k] = 1;
    const b = estimate(s, s.ph, s.v, act);
    for (const k of ['co2', 'sox', 'nox', 'fuel']) { z.now[k] += a[k]; z.then[k] += b[k]; } z.now.co2 += a.grid; z.then.co2 += b.grid;
  }
  return z;
}
function apply(s, k, v2) { s.act[k] = k === 'slow' ? v2 : 1; }

/* ---------- start ---------- */
function boot() { buildFleet(); while (S.t < 0) step(1 / 30); S.avoided = zero(); PEER = trainPeers(); S.t0 = Date.now(); }
const clock = (t = S.t) => new Date(S.t0 + t * 3600e3);
if (typeof module !== 'undefined') module.exports = { S, boot, step, rate, peer, hotspots, planBerths, allOptions, plumeField, densityField, fuse, total, damage, quant, visible, CLS, TERM, get PEER() { return PEER; }, onLand, RCUM, nm, estimate, queueOf, apply, remaining };
