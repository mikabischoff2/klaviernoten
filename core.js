// Rechenkern: Tonerkennung auswerten, Takt finden, Klaviersatz bauen, Dateien schreiben.
// Zeit wird in "Schritten" gezählt: 1 Schritt = 1 Sechzehntel, 4 Schritte = 1 Schlag.
const SR = 22050, HOP = 256, FPS = SR / HOP;
const WIN = SR * 2 - HOP, OVER = 30, WHOP = WIN - OVER * HOP;
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;

/* ---------- 1. Töne aus der Modellausgabe ---------- */
// F = Ton klingt, O = Ton beginnt; je Zeile 88 Tasten. rowTime = Zeit jeder Zeile in Sekunden.
function decodeNotes(F, O, n, rowTime, onT = 0.5, frT = 0.3, minLen = 9, gap = 11) {
  const K = 88, on = new Float32Array(O), rest = new Float32Array(F), out = [];
  let mo = 0, md = 0; const D = new Float32Array(n * K);
  for (let i = 2; i < n; i++) for (let k = 0; k < K; k++) {
    const q = i * K + k, d = Math.max(0, Math.min(F[q] - F[q - K], F[q] - F[q - 2 * K]));
    D[q] = d; if (d > md) md = d; if (O[q] > mo) mo = O[q];
  }
  if (md > 0) for (let q = 0; q < on.length; q++) on[q] = Math.max(on[q], D[q] * mo / md);
  const wipe = (i, k) => { rest[i * K + k] = 0; if (k < 87) rest[i * K + k + 1] = 0; if (k > 0) rest[i * K + k - 1] = 0; };
  const push = (a, b, k) => {
    let s = 0; for (let j = a; j < b; j++) s += F[j * K + k];
    out.push({ t0: rowTime[a], t1: rowTime[Math.min(b, n - 1)], m: k + 21, a: s / (b - a) });
  };
  for (let i = n - 2; i > 0; i--) for (let k = K - 1; k >= 0; k--) {
    const q = i * K + k;
    if (on[q] <= onT || on[q] <= on[q - K] || on[q] <= on[q + K]) continue;
    let j = i + 1, g = 0;
    while (j < n - 1 && g < gap) { g = rest[j * K + k] < frT ? g + 1 : 0; j++; }
    j -= g; if (j - i <= minLen) continue;
    push(i, j, k); for (let r = i; r < j; r++) wipe(r, k);
  }
  // Was laut klingt, aber keinen klaren Anschlag hatte (Gesang, Bläser)
  const c = []; for (let q = 0; q < rest.length; q++) if (rest[q] > frT) c.push(q);
  c.sort((x, y) => F[y] - F[x]);
  for (const q of c) {
    if (rest[q] <= frT) continue;
    const i0 = Math.floor(q / K), k = q % K; rest[q] = 0;
    let j = i0 + 1, g = 0;
    while (j < n - 1 && g < gap) { g = rest[j * K + k] < frT ? g + 1 : 0; wipe(j, k); j++; }
    const b = j - g; j = i0 - 1; g = 0;
    while (j > 0 && g < gap) { g = rest[j * K + k] < frT ? g + 1 : 0; wipe(j, k); j--; }
    const a = j + 1 + g; if (b - a > minLen) push(a, b, k);
  }
  return out.sort((x, y) => x.t0 - y.t0 || x.m - y.m);
}

/* ---------- 2. Takt ---------- */
function fftMag(x, N, cos, sin, re, im) {
  for (let i = 0, j = 0; i < N; i++) { re[j] = x[i]; im[j] = 0; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
  for (let s = 2; s <= N; s <<= 1) for (let i = 0, h = s >> 1, st = N / s; i < N; i += s) for (let k = 0; k < h; k++) {
    const c = cos[k * st], d = sin[k * st], a = i + k, b = a + h, tr = re[b] * c + im[b] * d, ti = im[b] * c - re[b] * d;
    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
  }
}
// Wie stark setzt zu jedem Zeitpunkt etwas Neues ein?
function onsetCurve(y) {
  const N = 1024, n = Math.floor(y.length / HOP), cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), w = new Float32Array(N);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const edges = []; for (let b = 0; b <= 40; b++) edges.push(Math.round(1.5 * Math.pow(300, b / 40)));
  let prev = new Float32Array(40), e = new Float32Array(n); const x = new Float32Array(N), re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < N; i++) x[i] = (y[f * HOP + i - N / 2] || 0) * w[i];
    fftMag(x, N, cos, sin, re, im);
    const cur = new Float32Array(40); let s = 0;
    for (let b = 0; b < 40; b++) {
      let p = 0; const z = Math.max(edges[b] + 1, edges[b + 1]);
      for (let k = edges[b]; k < z; k++) p += re[k] * re[k] + im[k] * im[k];
      cur[b] = Math.log10(1e-4 + p / (z - edges[b])); if (f) s += Math.max(0, cur[b] - prev[b]);
    }
    e[f] = s; prev = cur;
  }
  const o = new Float32Array(n); let m = 0, v = 0;
  for (let f = 0; f < n; f++) { let a = 0, c = 0; for (let j = Math.max(0, f - 43); j < Math.min(n, f + 43); j++) { a += e[j]; c++; } o[f] = Math.max(0, e[f] - a / c); m += o[f]; }
  m /= n; for (const q of o) v += (q - m) ** 2; v = Math.sqrt(v / n) || 1;
  return Array.from(o, q => +(q / v).toFixed(2));
}
function findTempo(env) {
  const n = env.length, m = env.reduce((a, b) => a + b, 0) / n, ac = l => {
    const f = Math.floor(l), r = l - f; let s = 0;
    for (let i = f + 1; i < n; i++) s += (env[i] - m) * ((env[i - f] - m) * (1 - r) + (env[i - f - 1] - m) * r);
    return s / n;
  };
  let best = 0, bpm = 100;
  for (let b = 50; b <= 200; b += 0.5) {
    const l = 60 / b * FPS, s = (ac(l) + 0.5 * ac(2 * l) + 0.25 * ac(4 * l)) * Math.exp(-0.5 * (Math.log2(b / 108) / 0.75) ** 2);
    if (s > best) { best = s; bpm = b; }
  }
  return bpm;
}
// Schläge verfolgen, auch wenn das Tempo etwas schwankt (dynamische Programmierung nach Ellis)
function trackBeats(env, bpm, dur) {
  const p = 60 / bpm * FPS, n = env.length, sc = new Float32Array(n), bk = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let b = 0, bi = -1;
    for (let u = Math.max(0, Math.round(t - 1.6 * p)); u <= t - 0.6 * p; u++) { const v = sc[u] - 120 * Math.log((t - u) / p) ** 2; if (v > b) { b = v; bi = u; } }
    sc[t] = env[t] + b; bk[t] = bi;
  }
  let t = n - 1; for (let u = Math.max(0, Math.floor(n - 1.2 * p)); u < n; u++) if (sc[u] > sc[t]) t = u;
  let B = []; while (t >= 0) { B.push(t / FPS); t = bk[t]; } B.reverse();
  if (B.length < 2) B = [0, 60 / bpm];
  const P = 60 / bpm;
  while (B[0] > 0) B.unshift(B[0] - P);
  for (let i = 0; i < 4; i++) B.unshift(B[0] - P);
  while (B[B.length - 1] < dur + 4 * P) B.push(B[B.length - 1] + P);
  return B;
}
function stepAt(B, t) {
  let a = 0, b = B.length - 1; while (b - a > 1) { const c = (a + b) >> 1; B[c] <= t ? a = c : b = c; }
  return 4 * (a + (t - B[a]) / (B[a + 1] - B[a]));
}
function timeAt(B, s) { const q = s / 4, i = clamp(Math.floor(q), 0, B.length - 2); return B[i] + (q - i) * (B[i + 1] - B[i]); }

/* ---------- 3. Tonart und Akkorde ---------- */
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function findKey(h) {
  let best = -9, r = { tonic: 0, minor: false };
  const mh = h.reduce((a, b) => a + b, 0) / 12;
  for (const [prof, minor] of [[MAJ, false], [MIN, true]]) { const mp = prof.reduce((a, b) => a + b, 0) / 12;
    for (let k = 0; k < 12; k++) { let a = 0, b = 0, c = 0; for (let i = 0; i < 12; i++) { const x = h[(i + k) % 12] - mh, y = prof[i] - mp; a += x * y; b += x * x; c += y * y; }
      const s = a / Math.sqrt(b * c || 1); if (s > best) { best = s; r = { tonic: k, minor }; } } }
  return r;
}
const fifths = k => mod((k.tonic + (k.minor ? 3 : 0)) * 7 + 5, 12) - 5;           // Vorzeichen: −5 … +6
const scaleOf = k => [0, 2, 4, 5, 7, 9, 11].map(x => (x + k.tonic + (k.minor ? 3 : 0)) % 12);
// ev: {s,e,m,a} in Schritten; segs: [[start,ende],…] → Akkord je Abschnitt (0–11 Dur, 12–23 Moll, −1 keiner)
function findChords(ev, segs, key, pen) {
  const sc = scaleOf(key), em = segs.map(([a, b]) => {
    const c = new Float32Array(12), ba = new Float32Array(12); let tot = 0, bt = 0;
    for (const n of ev) { const o = Math.min(b, n.e) - Math.max(a, n.s); if (o <= 0) continue; const w = o * n.a; c[n.m % 12] += w; tot += w; if (n.m < 53) { const wb = w * (n.s >= a && n.s < a + 1.5 ? 2 : 1); ba[n.m % 12] += wb; bt += wb; } }
    if (tot < 0.3 * (b - a)) return null;
    return Array.from({ length: 24 }, (_, i) => { const r = i % 12, t = (r + (i > 11 ? 3 : 4)) % 12, f = (r + 7) % 12, inn = c[r] + 1.1 * c[t] + 0.9 * c[f];
      return (inn - 0.45 * (tot - c[r] - c[t] - c[f])) / tot + (bt ? 0.45 * ba[r] / bt : 0) + (sc.includes(r) && sc.includes(t) && sc.includes(f) ? 0.12 : 0); });
  });
  const res = segs.map(() => -1); let i = 0;
  while (i < em.length) {
    if (!em[i]) { i++; continue; }
    let j = i; while (j < em.length && em[j]) j++;
    let S = em[i].slice(); const bk = [];
    for (let q = i + 1; q < j; q++) { const m = S.indexOf(Math.max(...S)), b = []; S = S.map((v, x) => { const jump = S[m] - pen; if (v >= jump) { b[x] = x; return v + em[q][x]; } b[x] = m; return jump + em[q][x]; }); bk.push(b); }
    let x = S.indexOf(Math.max(...S)); for (let q = j - 1; q >= i; q--) { res[q] = x; if (q > i) x = bk[q - i - 1][x]; }
    i = j;
  }
  return res;
}

/* ---------- 4. Analyse zusammensetzen ---------- */
// raw: {name,dur,notes,env}; opt: {bpm?,beats(3|4),shift}
function analyse(raw, opt = {}) {
  const meter = opt.beats || 4, bpm = opt.bpm || findTempo(raw.env), B = trackBeats(raw.env, bpm, raw.dur);
  let ev = raw.notes.map(n => ({ s: stepAt(B, n.t0), e: stepAt(B, n.t1), m: n.m, a: n.a }));
  let x = 0, y = 0; for (const n of ev) { x += n.a * Math.cos(Math.PI * n.s); y += n.a * Math.sin(Math.PI * n.s); }   // Rest-Versatz zum Achtelraster
  const off = clamp(Math.atan2(y, x) / Math.PI, -0.6, 0.6); ev.forEach(n => { n.s -= off; n.e -= off; });
  // Obertöne aussieben, die nur Schatten eines tieferen Tons sind
  ev = ev.filter(n => !ev.some(l => l !== n && [12, 19, 24, 28, 31].includes(n.m - l.m) && l.a > n.a * 1.35 && l.s < n.s + 0.7 && l.e > n.s + 0.5 * (n.e - n.s)));
  const h = new Array(12).fill(0); for (const n of ev) h[n.m % 12] += n.a * Math.min(8, n.e - n.s);
  const key = findKey(h), nb = B.length - 1;
  const bc = findChords(ev, Array.from({ length: nb }, (_, i) => [4 * i, 4 * i + 4]), key, 0.25), ph = new Array(meter).fill(0);
  for (let i = 1; i < nb; i++) { if (bc[i] >= 0 && bc[i] !== bc[i - 1]) ph[i % meter] += 1; }
  for (const n of ev) { const q = Math.round(n.s / 4); if (n.m < 53 && Math.abs(n.s / 4 - q) < 0.13) ph[mod(q, meter)] += 0.12 * n.a; }
  const first = ev.length ? Math.min(...ev.map(n => n.s)) : 0, last = ev.length ? Math.max(...ev.map(n => n.s)) + 2 : 16, bar = meter * 4;
  const phase = mod(ph.indexOf(Math.max(...ph)) + (opt.shift || 0), meter) * 4;
  let start = Math.floor((first + 0.5 - phase) / bar) * bar + phase, bars = Math.max(1, Math.ceil((last - 1 - start) / bar));
  const loud = b => ev.reduce((q, n) => q + n.a * Math.max(0, Math.min(n.e, start + b * bar + bar) - Math.max(n.s, start + b * bar)), 0) > 0.1 * bar;   // fast leere Takte am Rand weglassen
  while (bars > 1 && !loud(bars - 1)) bars--;
  while (bars > 1 && !loud(0)) { start += bar; bars--; }
  ev = ev.map(n => ({ ...n, s: n.s - start, e: n.e - start })).filter(n => n.s > -1);
  const seg = meter === 4 ? 8 : 12, segs = Array.from({ length: bars * bar / seg }, (_, i) => [i * seg, i * seg + seg]);
  const ch = findChords(ev, segs, key, 0.18);
  return { bpm, meter, bar, bars, key, ev, chords: segs.map(([s, e], i) => ({ s, d: e - s, c: ch[i] })), beats: B, start: start + off };
}

/* ---------- 5. Klaviersatz ---------- */
function quant(ev, g) { return ev.map(n => { const s = Math.round(n.s / g) * g; return { ...n, s, e: Math.max(s + g, Math.round(n.e / g) * g) }; }); }
// Sucht den plausibelsten einstimmigen Weg durch alle Töne: laut, hoch (oder tief), wenig Sprünge
function voice(ev, g, total, lo, hi, dir, rest) {
  const N = Math.ceil(total / g), at = Array.from({ length: N }, () => []);
  ev.forEach((n, id) => { if (n.m < lo || n.m > hi) return; for (let i = Math.max(0, n.s / g); i < Math.min(N, n.e / g); i++) at[i].push({ id, n, v: n.a + clamp(dir * (n.m - (dir > 0 ? 64 : 45)) / 12 * 0.16, -0.35, 0.25) }); });
  let prev = [{ id: -1, sc: 0, b: null }];
  for (let i = 0; i < N; i++) {
    const c = at[i].sort((a, b) => b.v - a.v).slice(0, 10).concat({ id: -1, v: rest });
    prev = c.map(x => { let bs = -1e9, b = null;
      for (const p of prev) { let s = p.sc; if (p.id !== x.id) { s -= 0.12; if (x.n) { if (x.n.s !== i * g) s -= 0.35; if (p.n) s -= 0.012 * Math.abs(p.n.m - x.n.m); } } if (s > bs) { bs = s; b = p; } }
      return { id: x.id, n: x.n, sc: bs + x.v, b, i }; });
  }
  let p = prev.reduce((a, b) => b.sc > a.sc ? b : a), path = []; while (p && p.b) { path[p.i] = p; p = p.b; }
  const out = []; path.forEach((q, i) => { const l = out[out.length - 1]; if (q.id < 0) return; if (l && l.id === q.id && l.s + l.d === i * g) l.d += g; else out.push({ id: q.id, s: i * g, d: g, p: [q.n.m] }); });
  return out.map(({ s, d, p }) => ({ s, d, p }));
}
const triad = c => c < 0 ? [] : [c % 12, (c % 12 + (c > 11 ? 3 : 4)) % 12, (c % 12 + 7) % 12];
const near = (pc, lo) => lo + mod(pc - lo, 12);
const PRESETS = { leicht: { right: 'melodie', left: 'grund', grid: 2 }, mittel: { right: 'melodie', left: 'gebrochen', grid: 2 }, voll: { right: 'akkorde', left: 'stride', grid: 1 }, alles: { right: 'alles', left: 'alles', grid: 1 } };
// o: {right,left,grid,shift(Halbtöne),oct}
function arrange(A, o) {
  const total = A.bars * A.bar, ev = quant(A.ev, o.grid).filter(n => n.s < total && n.e > 0).map(n => ({ ...n, s: Math.max(0, n.s), e: Math.min(total, n.e) })), sh = o.shift || 0;
  const ch = A.chords.map(c => ({ ...c, c: c.c < 0 ? -1 : mod(c.c % 12 + sh, 12) + (c.c > 11 ? 12 : 0) }));
  const chAt = s => ch[Math.min(ch.length - 1, Math.floor(s / ch[0].d))].c;
  let R, L;
  const hand = (lo, hi, top) => { const m = new Map(); for (const n of ev) { const x = n.m + sh; if (x < lo || x > hi || n.a < 0.34) continue; (m.get(n.s) || m.set(n.s, []).get(n.s)).push({ x, d: n.e - n.s, a: n.a }); }
    return [...m].sort((a, b) => a[0] - b[0]).map(([s, v]) => { v.sort((a, b) => top ? b.x - a.x : a.x - b.x); const k = v.filter((q, i) => v.findIndex(z => z.x === q.x) === i && Math.abs(q.x - v[0].x) <= 12).slice(0, 4); return { s, d: Math.max(...k.map(q => q.d)), p: k.map(q => q.x).sort((a, b) => a - b) }; }); };
  if (o.right === 'alles') R = hand(60, 96, true);
  else {
    R = voice(ev, o.grid, total, 55, 91, 1, 0.3);
    const md = median(R.flatMap(n => Array(n.d).fill(n.p[0] + sh)));
    const oc = 12 * ((o.oct || 0) + (R.length ? (md > 80 ? -1 : md < 62 ? 1 : 0) : 0));
    R.forEach(n => { n.p = [clamp(n.p[0] + sh + oc, 48, 100)]; });
    if (o.right === 'akkorde') R.forEach(n => { if (n.s % 4 || n.d < 2) return; const t = triad(chAt(n.s)), m = n.p[0], add = []; for (let x = m - 3; x > m - 12 && add.length < 2 && x >= 55; x--) if (t.includes(x % 12)) add.push(x); n.p = [...add.reverse(), m]; });
    if (o.left !== 'grund') for (let b = 0; b < A.bars; b++) { const a = b * A.bar, z = a + A.bar; if (R.some(n => n.s < z && n.s + n.d > a)) continue; for (const c of ch) if (c.s >= a && c.s < z && c.c >= 0) R.push({ s: c.s, d: c.d, p: triad(c.c).map(x => near(x, 60)).sort((x, y) => x - y) }); }
  }
  if (o.left === 'alles') L = hand(28, 59, false);
  else if (o.left === 'bass') { L = voice(ev, o.grid, total, 24, 55, -1, 0.25); L.forEach(n => { let x = n.p[0] + sh; while (x < 33) x += 12; while (x > 57) x -= 12; n.p = [x]; }); }
  else { L = []; ch.forEach((c, i) => { if (c.c < 0) return; const r = near(c.c % 12, 41), [, t, f] = triad(c.c);
      if (o.left === 'grund') { const l = L[L.length - 1]; if (c.s % A.bar && l && l.s + l.d === c.s && l.p[0] === r) l.d += c.d; else L.push({ s: c.s, d: c.d, p: [r] }); }
      else if (o.left === 'gebrochen') { const pat = A.meter === 3 ? [0, 7, 12, 7, 12, 7] : [0, 7, 12, 7]; pat.forEach((x, k) => L.push({ s: c.s + 2 * k, d: 2, p: [r + x] })); }
      else for (let k = 0; k < c.d / 4; k++) L.push(k === 0 ? { s: c.s, d: 4, p: [near(c.c % 12, 36)] } : { s: c.s + 4 * k, d: 4, p: [near(t, 48), near(f, 48), near(c.c % 12, 48)].sort((a, b) => a - b) }); }); }
  const tidy = v => { v.sort((a, b) => a.s - b.s); v.forEach((n, i) => { const nx = i + 1 < v.length ? v[i + 1].s : total; const g = nx - (n.s + n.d); if (g < 0 || g <= 2) n.d = Math.min(nx, (Math.floor(n.s / A.bar) + 1) * A.bar >= nx ? nx : Math.max(n.s + n.d, (Math.floor(n.s / A.bar) + 1) * A.bar)) - n.s; if (n.s + n.d > nx) n.d = nx - n.s; }); return v.filter(n => n.d > 0); };
  const key = { tonic: mod(A.key.tonic + sh, 12), minor: A.key.minor }, k5 = fifths(key);
  return { bars: A.bars, bar: A.bar, meter: A.meter, bpm: A.bpm, key, k5, R: tidy(R), L: tidy(L), chords: ch.filter((c, i) => c.c >= 0 && (!i || ch[i - 1].c !== c.c || c.s % (4 * A.bar) === 0)).map(c => ({ s: c.s, name: chordName(c.c, k5) })) };
}

/* ---------- 6. Notenschrift ---------- */
function spell(m, k5) { let f = mod(m * 7 + 1, 12) - 1; while (f < k5 - 3) f += 12; while (f > k5 + 8) f -= 12; const alter = Math.floor((f + 1) / 7); return { step: 'FCGDAEB'[mod(f + 1, 7)], alter, oct: Math.floor((m - alter) / 12) - 1 }; }
const acc = a => a < 0 ? 'b'.repeat(-a) : '#'.repeat(a);
function chordName(c, k5) { const s = spell(60 + c % 12, k5); return s.step + acc(s.alter) + (c > 11 ? 'm' : ''); }
const DE = { 'Bb': 'B', 'B': 'H', 'Eb': 'Es', 'Ab': 'As', 'Db': 'Des', 'Gb': 'Ges', 'Cb': 'Ces', 'F#': 'Fis', 'C#': 'Cis', 'G#': 'Gis', 'D#': 'Dis', 'A#': 'Ais' };
function keyName(k) { const s = spell(60 + k.tonic, fifths(k)), n = s.step + acc(s.alter), d = DE[n] || n; return k.minor ? d.toLowerCase() + '-Moll' : d + '-Dur'; }
// Eine Hand in schreibbare Notenwerte zerlegen: je Takt [{q,d,p|null,tie,ref}]
function tokens(S, v) {
  const out = Array.from({ length: S.bars }, () => []);
  const put = (s, d, n, ref) => { while (d > 0) { const b = Math.floor(s / S.bar), q = s - b * S.bar, room = Math.min(d, S.bar - q); let c;
      if (q % 4 === 0) c = [16, 12, 8, 6, 4, 3, 2, 1].find(x => x <= room && (n || x !== 6) && !(x === 8 && q % 8 && !n));
      else if (q % 2 === 0) c = (n ? [6, 4, 2, 1] : [2, 1]).find(x => x <= room); else c = Math.min(room, n && q % 4 === 1 ? (room >= 3 ? 3 : room) : 4 - q % 4);
      s += c; d -= c; out[b].push({ q, d: c, p: n ? n.p : null, tie: !!n && d > 0, ref }); } };
  let t = 0; v.forEach((n, i) => { if (n.s > t) put(t, n.s - t, null); put(n.s, n.d, n, i); t = n.s + n.d; }); if (t < S.bars * S.bar) put(t, S.bars * S.bar - t, null);
  return out;
}

/* ---------- 7. Dateien ---------- */
const xml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TYPE = { 16: ['whole'], 12: ['half', 1], 8: ['half'], 6: ['quarter', 1], 4: ['quarter'], 3: ['eighth', 1], 2: ['eighth'], 1: ['16th'] };
function toMusicXML(S, title) {
  const T = [tokens(S, S.R), tokens(S, S.L)]; let o = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n<score-partwise version="3.1"><work><work-title>${xml(title)}</work-title></work><part-list><score-part id="P1"><part-name>Klavier</part-name></score-part></part-list><part id="P1">`;
  const open = [false, false];
  for (let b = 0; b < S.bars; b++) {
    o += `<measure number="${b + 1}">`;
    if (!b) o += `<attributes><divisions>4</divisions><key><fifths>${S.k5}</fifths><mode>${S.key.minor ? 'minor' : 'major'}</mode></key><time><beats>${S.meter}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(S.bpm)}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${Math.round(S.bpm)}"/></direction>`;
    for (const c of S.chords) if (Math.floor(c.s / S.bar) === b) { const m = c.name.match(/^([A-G])([#b]*)(m?)$/); o += `<harmony><root><root-step>${m[1]}</root-step>${m[2] ? `<root-alter>${m[2][0] === '#' ? m[2].length : -m[2].length}</root-alter>` : ''}</root><kind>${m[3] ? 'minor' : 'major'}</kind>${c.s % S.bar ? `<offset>${c.s % S.bar}</offset>` : ''}<staff>1</staff></harmony>`; }
    T.forEach((t, st) => { if (st) o += `<backup><duration>${S.bar}</duration></backup>`;
      if (t[b].every(k => !k.p)) { o += `<note><rest measure="yes"/><duration>${S.bar}</duration><voice>${st * 4 + 1}</voice><staff>${st + 1}</staff></note>`; open[st] = false; return; }
      for (const k of t[b]) { const [ty, dot] = TYPE[k.d], tail = `<voice>${st * 4 + 1}</voice><type>${ty}</type>${dot ? '<dot/>' : ''}<staff>${st + 1}</staff>`;
        if (!k.p) { o += `<note><rest/><duration>${k.d}</duration>${tail}</note>`; open[st] = false; continue; }
        k.p.forEach((m, i) => { const s = spell(m, S.k5), a = open[st], z = k.tie; o += `<note>${i ? '<chord/>' : ''}<pitch><step>${s.step}</step>${s.alter ? `<alter>${s.alter}</alter>` : ''}<octave>${s.oct}</octave></pitch><duration>${k.d}</duration>${a ? '<tie type="stop"/>' : ''}${z ? '<tie type="start"/>' : ''}${tail}${a || z ? `<notations>${a ? '<tied type="stop"/>' : ''}${z ? '<tied type="start"/>' : ''}</notations>` : ''}</note>`; });
        open[st] = k.tie; } });
    if (b === S.bars - 1) o += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
    o += '</measure>';
  }
  return o + '</part></score-partwise>';
}
function toMidi(S) {
  const vl = n => { const o = [n & 127]; while (n >>= 7) o.unshift((n & 127) | 128); return o; }, TPS = 120, us = Math.round(6e7 / S.bpm);
  const chunk = (id, d) => [...id].map(c => c.charCodeAt(0)).concat([d.length >>> 24, d.length >>> 16 & 255, d.length >>> 8 & 255, d.length & 255], d);
  const track = (v, ch, vel) => { const e = []; for (const n of v) for (const m of n.p) { e.push([n.s * TPS, 1, m]); e.push([(n.s + n.d) * TPS - 10, 0, m]); } e.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let t = 0; const d = [0, 0xC0 | ch, 0]; for (const [q, on, m] of e) { d.push(...vl(q - t), (on ? 0x90 : 0x80) | ch, m, on ? vel : 0); t = q; } d.push(0, 0xFF, 0x2F, 0); return chunk('MTrk', d); };
  return new Uint8Array([...chunk('MThd', [0, 1, 0, 3, 480 >> 8, 480 & 255]), ...chunk('MTrk', [0, 0xFF, 0x51, 3, us >> 16, us >> 8 & 255, us & 255, 0, 0xFF, 0x58, 4, S.meter, 2, 24, 8, 0, 0xFF, 0x59, 2, S.k5 & 255, S.key.minor ? 1 : 0, 0, 0xFF, 0x2F, 0]), ...track(S.R, 0, 88), ...track(S.L, 1, 66)]);
}
// JPEG-Seiten zu einer A4-PDF
function toPdf(pages) {
  const parts = [], off = []; let len = 0; const enc = new TextEncoder(), add = x => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; }, obj = f => { off.push(len); add(`${off.length} 0 obj\n`); f(); add('\nendobj\n'); };
  add('%PDF-1.4\n'); obj(() => add('<</Type/Catalog/Pages 2 0 R>>')); obj(() => add(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
  pages.forEach((p, i) => { const n = 3 + i * 3, c = 'q 595 0 0 842 0 0 cm /I Do Q'; obj(() => add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`)); obj(() => { add(`<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.data.length}>>stream\n`); add(p.data); add('\nendstream'); }); obj(() => add(`<</Length ${c.length}>>stream\n${c}\nendstream`)); });
  const x = len; add(`xref\n0 ${off.length + 1}\n0000000000 65535 f \n${off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${off.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
if (typeof module !== 'undefined') module.exports = { SR, HOP, WIN, OVER, WHOP, FPS, decodeNotes, onsetCurve, findTempo, trackBeats, analyse, arrange, PRESETS, tokens, toMusicXML, toMidi, keyName, chordName, fifths, timeAt, stepAt };
