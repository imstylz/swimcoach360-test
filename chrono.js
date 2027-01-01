/* SwimCoach 360 — chronomètre (version 1.2)
   Deux modes : « solo » (1 nageur, repères aux 15 m) et « multi » (2 ou 3 nageurs, départ commun).
   Les temps sont NON OFFICIELS : ils vont dans l'onglet « Chronos » et ne comptent jamais comme meilleurs temps. */
'use strict';

const RUN_KEY = STORE + '-chrono';
const MIN_GAP = 3000;            // ms : un deuxième appui plus rapide est ignoré
const DRIFT = 250;               // ms : au-delà, le téléphone a dormi et le temps est à vérifier
const MAX_AGE = 2 * 3600 * 1000; // une course de plus de 2 h est une course oubliée

const C = { mode: 'solo', stroke: 'Libre', dist: 100, step: 50, off: {}, sel: [], lanes: {}, group: 'Tous', goal: '' };
let run = null, t0 = 0, raf = 0, lock = null;
if (!S.todo) S.todo = [];

/* ---------- Repères ---------- */
/** Ex. 200 m, bassin de 50 m, avancé : 15, 50, 65, 100, 115, 150, 165, 200. */
function buildMarks(dist, pool, step, fifteen) {
  const m = new Map();
  if (step) for (let d = step; d < dist; d += step) m.set(d, 'pass');
  if (fifteen) for (let w = 0; w + 15 < dist; w += pool) if (!m.has(w + 15)) m.set(w + 15, w === 0 ? 'start15' : 'turn15');
  m.set(dist, 'end');
  return [...m].map(([d, k]) => ({ d, k })).sort((a, b) => a.d - b.d);
}
function allMarks() { return buildMarks(C.dist, +S.meet.pool, C.step, C.mode === 'solo'); }
function activeMarks() { return allMarks().filter((m) => m.k === 'end' || !C.off[m.d]); }
function defaultStep() { C.step = C.dist <= 50 || (C.mode === 'solo' && S.meet.pool === '25') ? 25 : 50; C.off = {}; }
function hund(ms) { return Math.floor(ms / 10 + 1e-6) / 100; }
function clockText(ms) { return fmt(hund(Math.max(0, ms))); }

/* ---------- Préparation ---------- */
function renderChrono() {
  const max = C.mode === 'solo' ? 1 : 3, pool = S.meet.pool, marks = allMarks();
  const list = allSwimmers(), groups = ['Tous', ...new Set(list.map((s) => s.group).filter(Boolean))];
  C.sel = C.sel.filter((id) => list.some((s) => s.id === id)).slice(0, max);
  const seg = (attr, items, cur) => items.map(([v, l]) => '<button type="button" data-' + attr + '="' + esc(v) + '" class="' + (String(v) === String(cur) ? 'on' : '') + '">' + esc(l) + '</button>').join('');
  const steps = [25, 50, 100].filter((s) => s < C.dist && !(C.mode === 'solo' && pool === '50' && s === 25 && C.dist > 50)).map((s) => [s, 'Aux ' + s + ' m']).concat([[0, 'Aucun']]);
  const best = C.sel.length === 1 ? bestFor(C.sel[0]) : null;
  $('chronoBody').innerHTML = todoHtml() +
    '<button type="button" class="meetbar" data-c="meet">🏁 <b>' + esc(S.meet.name || 'Compétition à préciser') + '</b><small>' + esc(dateFr(S.meet.date)) + ' · toucher pour modifier</small></button>' +
    '<div class="seg">' + seg('mode', [['solo', '1 nageur (avancé)'], ['multi', '2 ou 3 nageurs']], C.mode) + '</div>' +
    '<h2>Bassin et épreuve</h2><div class="seg">' + seg('pool', [['25', '25 m'], ['50', '50 m']], pool) + '</div>' +
    '<div class="seg wrap">' + seg('stroke', STROKES.map((s) => [s, s]), C.stroke) + '</div>' +
    '<div class="seg wrap">' + seg('dist', DISTS[C.stroke].map((d) => [d, d]), C.dist) + '</div>' +
    '<h2>' + (C.mode === 'solo' ? 'Nageur' : 'Nageurs (' + C.sel.length + ' sur 3)') + '</h2>' +
    (groups.length > 1 ? '<div class="chips">' + seg('cgroup', groups.map((g) => [g, g]), C.group) + '</div>' : '') +
    '<div class="grid">' + (list.filter((s) => C.group === 'Tous' || s.group === C.group || C.sel.includes(s.id)).map((s) =>
      '<button type="button" data-csw="' + esc(s.id) + '" class="' + (C.sel.includes(s.id) ? 'on' : '') + '">' + esc(s.name || s.id) + '<small>' + esc(s.group || s.id) + '</small></button>').join('') || '<p class="hint">Ajoute d\'abord tes nageurs dans l\'onglet Nageurs.</p>') + '</div>' +
    (C.sel.length ? '<div class="splits">' + C.sel.map((id) => '<label>Corridor · ' + esc((swimmerById(id) || {}).name || id) + '<input inputmode="numeric" maxlength="2" data-lane="' + esc(id) + '" value="' + esc(C.lanes[id] || '') + '"></label>').join('') + '</div>' : '') +
    '<h2>Passages</h2><div class="seg wrap">' + seg('step', steps, C.step) + '</div>' +
    (C.mode === 'solo' ? '<p class="hint">Touche un repère pour le désactiver. Les 15 m sont pris après le départ et après chaque virage.</p>' +
      '<div class="chips">' + (marks.some((m) => m.k === 'turn15') ? '<button type="button" data-c="t15" class="' + (marks.some((m) => m.k === 'turn15' && !C.off[m.d]) ? 'on' : '') + '">Tous les 15 m après virage</button>' : '') + '</div>' +
      '<div class="chips marks">' + marks.map((m) => '<button type="button" data-mark="' + m.d + '"' + (m.k === 'end' ? ' disabled' : '') + ' class="' + (m.k === 'end' || !C.off[m.d] ? 'on' : '') + '">' + m.d + ' m</button>').join('') + '</div>' +
      '<label>Objectif (facultatif)' + (best ? ' · meilleur temps : ' + fmt(best) : '') + '<input id="cGoal" inputmode="decimal" placeholder="ex. 10532 = 1:05.32" value="' + esc(C.goal) + '"></label>' : '') +
    '<button type="button" class="btn primary huge" data-c="ready">Préparer le chronomètre</button><div class="spacer"></div>';
}
function bestFor(id) {
  const r = allRaces().filter((x) => x.swimmerId === id && x.event === eventName(C.dist, C.stroke) && x.pool === S.meet.pool && x.seconds > 0).map((x) => x.seconds);
  return r.length ? Math.min(...r) : null;
}
function todoHtml() {
  if (!S.todo.length) return '';
  return '<div class="card info"><h3>Temps officiels à inscrire</h3>' + S.todo.map((c) =>
    '<div class="todo"><button type="button" class="btn" data-fill="' + esc(c.id) + '">' + esc((swimmerById(c.swimmerId) || {}).name || c.swimmerId) + ' · ' + esc(c.event) + '<small>Chrono ' + (c.time ? esc(c.time) : 'incomplet') + (c.check ? ' ⚠' : '') + '</small></button>' +
    '<button type="button" class="x" data-forget="' + esc(c.id) + '" aria-label="Retirer de la liste">✕</button></div>').join('') + '<p class="hint">✕ retire de cette liste seulement. Le chrono reste enregistré.</p></div>';
}
$('view-chrono').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.mode) { C.mode = d.mode; defaultStep(); }
  else if (d.pool) { S.meet.pool = d.pool; save(); renderMeetBar(); renderSwInfo(); defaultStep(); }
  else if (d.stroke) { C.stroke = d.stroke; if (!DISTS[C.stroke].includes(C.dist)) C.dist = DISTS[C.stroke][0]; defaultStep(); }
  else if (d.dist) { C.dist = +d.dist; defaultStep(); }
  else if (d.step) { C.step = +d.step; C.off = {}; }
  else if (d.cgroup) C.group = d.cgroup;
  else if (d.mark) { if (C.off[d.mark]) delete C.off[d.mark]; else C.off[d.mark] = 1; }
  else if (d.csw) {
    const i = C.sel.indexOf(d.csw);
    if (i >= 0) C.sel.splice(i, 1);
    else if (C.mode === 'solo') C.sel = [d.csw];
    else if (C.sel.length >= 3) return toast('Maximum 3 nageurs');
    else C.sel.push(d.csw);
  }
  else if (d.fill) return fillRace(d.fill);
  else if (d.forget) { S.todo = S.todo.filter((c) => c.id !== d.forget); save(); }
  else if (d.c === 't15') { const t = allMarks().filter((m) => m.k === 'turn15'), on = t.some((m) => !C.off[m.d]); t.forEach((m) => { if (on) C.off[m.d] = 1; else delete C.off[m.d]; }); }
  else if (d.c === 'meet') { go('saisie'); $('meetEditor').classList.add('hidden'); $('meetBar').click(); return; }
  else if (d.c === 'ready') return ready();
  else return;
  const y = window.scrollY, g = $('chronoBody').querySelector('.grid'), gy = g ? g.scrollTop : 0;
  renderChrono(); window.scrollTo(0, y); $('chronoBody').querySelector('.grid').scrollTop = gy;
});
$('view-chrono').addEventListener('input', (e) => {
  if (e.target.dataset.lane) C.lanes[e.target.dataset.lane] = e.target.value.replace(/\D/g, '');
  if (e.target.id === 'cGoal') C.goal = e.target.value;
});

/* ---------- Course ---------- */
function ready() {
  if (!C.sel.length) return toast('Choisis un nageur');
  if (C.mode === 'multi' && C.sel.length < 2) return toast('Choisis 2 ou 3 nageurs');
  const goal = C.mode === 'solo' ? parseTime(C.goal) : null;
  if (C.mode === 'solo' && C.goal.trim() && !goal) return toast('Objectif : format non reconnu');
  const marks = activeMarks();
  run = {
    state: 'ready', mode: C.mode, event: eventName(C.dist, C.stroke), dist: C.dist, stroke: C.stroke, pool: S.meet.pool,
    meet: S.meet.name, date: S.meet.date, goal, w0: 0, check: false,
    lanes: C.sel.map((id) => { const s = swimmerById(id) || { id }; return { id: uid(), raceId: uid(), swimmerId: id, ref: s.pending ? s.ref : undefined, name: s.name || id, lane: C.lanes[id] || '', marks, t: [] }; })
  };
  screen();
}
/** Enregistre la course en cours ; la fermeture de l'app ne fait rien perdre. */
function persist() {
  try { if (run) localStorage.setItem(RUN_KEY, JSON.stringify(run)); else localStorage.removeItem(RUN_KEY); }
  catch (e) { toast('⚠ Mémoire du téléphone pleine : ne ferme pas l\'app'); }
}
/** performance.now() s'arrête quand certains téléphones dorment : on le recale sur l'heure de l'appareil. */
function resync() {
  const now = performance.now(), d = (Date.now() - run.w0) - (now - t0);
  if (d > DRIFT) { t0 -= d; run.check = true; persist(); note(); }
  else if (d < -DRIFT) { run.w0 += d; persist(); } // l'horloge de l'appareil a reculé : on garde la mesure monotone
}
/** Instant réel de l'appui, même si l'affichage est en retard. */
function stamp(e) { const n = performance.now(); return e && e.timeStamp > 0 && n - e.timeStamp >= 0 && n - e.timeStamp < 1000 ? e.timeStamp : n; }
function start(e) {
  if (!run || run.state !== 'ready') return;
  t0 = stamp(e); run.w0 = Date.now() - (performance.now() - t0); run.state = 'running';
  persist(); wake(); screen();
}
const lastT = (l) => { for (let i = l.t.length - 1; i >= 0; i--) if (l.t[i] != null) return l.t[i]; return 0; };
const done = (l) => l.t.length >= l.marks.length;
function pass(i, e) {
  const l = run && run.state === 'running' && run.lanes[i]; if (!l || done(l)) return;
  resync();
  const t = Math.round(stamp(e) - t0);
  if (t - lastT(l) < MIN_GAP) return flash(i, 'no');
  l.t.push(t); persist(); flash(i, 'ok'); paint();
  if (navigator.vibrate) navigator.vibrate(30);
}
function undo(i) { const l = run.lanes[i]; if (!l.t.length) return; l.t.pop(); persist(); paint(); }
function skip(i) { const l = run.lanes[i]; if (l.t.length >= l.marks.length - 1) return; l.t.push(null); persist(); paint(); }
function stopRun() { cancelAnimationFrame(raf); run.state = 'review'; persist(); unwake(); screen(); }
function closeRun() { cancelAnimationFrame(raf); run = null; persist(); unwake(); $('chronoRun').classList.add('hidden'); document.body.classList.remove('chrono-on'); renderChrono(); sync(); }
window.chronoActif = () => !!run && run.state === 'running';

async function wake() {
  try { lock = await navigator.wakeLock.request('screen'); if (!window.chronoActif()) unwake(); }
  catch (e) { lock = null; const n = $('rNote'); if (n && !run.check) n.textContent = 'Garde l\'écran allumé pendant la course'; }
}
function unwake() { if (lock) lock.release().catch(() => {}); lock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && window.chronoActif()) { resync(); wake(); } });

/* ---------- Écran de course ---------- */
function note() { const n = $('rNote'); if (n && run.check) n.textContent = '⚠ Interruption détectée : temps à vérifier'; }
function screen() {
  const box = $('chronoRun'); box.classList.remove('hidden'); document.body.classList.add('chrono-on');
  if (run.state === 'review') { box.className = 'chrono review'; return renderReview(); }
  box.className = 'chrono n' + run.lanes.length;
  const wait = run.state === 'ready';
  box.innerHTML = '<div class="rhead"><span>' + esc(run.event) + ' · ' + esc(run.pool) + ' m</span><span class="tag">Non officiel</span></div>' +
    '<div class="rclock" id="rClock">0.00</div><div class="hint center" id="rNote"></div><div class="rlanes">' +
    run.lanes.map((l, i) => '<div class="rlane l' + i + '"><button type="button" class="rpass" data-pass="' + i + '"' + (wait ? ' disabled' : '') + '><span class="rname">' + (l.lane ? '<b class="rcor">' + esc(l.lane) + '</b>' : '') + esc(l.name) + '</span><b class="rnext"></b><span class="rlast"></span></button>' +
      '<div class="rside"><button type="button" data-undo="' + i + '">↶<small>Annuler</small></button><button type="button" data-skip="' + i + '">⤼<small>Sauter</small></button></div></div>').join('') + '</div>' +
    (wait ? '<button type="button" class="rstart" id="rStart">DÉPART</button><button type="button" class="btn ghost center" id="rBack">← Retour</button>'
      : '<button type="button" class="rhold" id="rStop"><i></i><span></span></button>');
  if (wait) { $('rStart').addEventListener('pointerdown', start); $('rBack').onclick = closeRun; }
  else { hold($('rStop'), () => { if (run.lanes.some((l) => l.t.length)) stopRun(); else closeRun(); }); tick(); }
  paint(); note();
}
$('chronoRun').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button'); if (!b || !run) return;
  const d = b.dataset;
  if (d.pass) pass(+d.pass, e); else if (d.undo) undo(+d.undo); else if (d.skip) skip(+d.skip);
});
$('chronoRun').addEventListener('contextmenu', (e) => { if (window.chronoActif()) e.preventDefault(); });
/** Appui maintenu : évite d'arrêter par accident, sans fenêtre de confirmation. */
function hold(b, fn) {
  let h = 0; const stop = () => { clearTimeout(h); b.classList.remove('holding'); };
  b.addEventListener('pointerdown', () => { if (run.lanes.every(done)) return; b.classList.add('holding'); h = setTimeout(() => { stop(); fn(); }, 900); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((n) => b.addEventListener(n, stop));
  b.addEventListener('click', () => { if (run && run.state === 'running' && run.lanes.every(done)) fn(); });
}
function tick() {
  if (!window.chronoActif()) return;
  resync();
  const ms = run.lanes.every(done) ? Math.max(...run.lanes.map(lastT)) : performance.now() - t0;
  $('rClock').textContent = clockText(ms);
  raf = requestAnimationFrame(tick);
}
function flash(i, c) { const b = $('chronoRun').querySelector('[data-pass="' + i + '"]'); b.classList.remove('ok', 'no'); void b.offsetWidth; b.classList.add(c); }
function paint() {
  run.lanes.forEach((l, i) => {
    const el = $('chronoRun').querySelector('.rlane.l' + i), n = l.t.length, next = l.marks[n], fin = done(l);
    el.classList.toggle('fin', fin);
    el.querySelector('.rnext').textContent = fin ? clockText(l.t[n - 1]) : next.k === 'end' ? 'ARRIVÉE ' + next.d + ' m' : next.d + ' m';
    let txt = '';
    if (n) {
      const t = l.t[n - 1];
      if (t == null) txt = l.marks[n - 1].d + ' m sauté';
      else { const p = prevOf(l.t, n - 1); txt = l.marks[n - 1].d + ' m : ' + clockText(t) + (p ? ' (+' + fmt(hund(t) - hund(p)) + ')' : ''); }
      if (fin) txt = 'Arrivée' + (run.goal ? ' · ' + fmtDelta(hund(t) - run.goal) + ' vs objectif' : '');
    }
    el.querySelector('.rlast').textContent = txt;
    el.querySelector('[data-undo]').disabled = !n;
    el.querySelector('[data-skip]').disabled = run.state !== 'running' || n >= l.marks.length - 1;
  });
  const s = $('rStop');
  if (s) { const all = run.lanes.every(done); s.classList.toggle('all', all); s.querySelector('span').textContent = all ? 'Voir les temps' : run.lanes.some((l) => l.t.length) ? 'Maintenir pour arrêter' : 'Maintenir : faux départ'; }
}
function prevOf(t, i) { for (let k = i - 1; k >= 0; k--) if (t[k] != null) return t[k]; return null; }

/* ---------- Après la course : correction et analyse ---------- */
/** Lignes du tableau : portion depuis le dernier passage pris, vitesse, type de segment. */
function segments(l) {
  let pd = 0, pt = 0, ok = true;
  return l.marks.map((m, i) => {
    const s = l.t[i] == null ? null : hund(l.t[i]);
    if (s == null) { ok = false; return { d: m.d, k: m.k, cum: null, seg: null }; }
    const seg = Math.round((s - pt) * 100) / 100, dd = m.d - pd;
    // Sans repère à 15 m, la portion mélange le départ (ou le virage) et la nage : on ne la compte pas comme nage pure.
    const type = !ok ? dd + ' m' : m.k === 'start15' ? 'Départ' : m.k === 'turn15' ? 'Virage' : pd === 0 ? 'Dép.+nage' : pd % +run.pool === 0 ? 'Vir.+nage' : 'Nage';
    const r = { d: m.d, k: m.k, cum: s, seg, type, from: pd, v: seg > 0 ? dd / seg : null, bad: seg <= 0 };
    pd = m.d; pt = s; ok = true; return r;
  });
}
function renderReview() {
  $('chronoRun').innerHTML = '<div class="rhead"><span>' + esc(run.event) + ' · ' + esc(run.pool) + ' m</span><span class="tag">Non officiel</span></div>' +
    (run.check ? '<p class="card info">⚠ Le téléphone a été interrompu pendant la course. Vérifie les temps.</p>' : '') +
    run.lanes.map((l, i) => '<div class="card"><h3>' + (l.lane ? 'C' + esc(l.lane) + ' · ' : '') + esc(l.name) + '</h3><div data-table="' + i + '"></div></div>').join('') +
    '<p class="hint">Touche un temps cumulé pour le corriger.</p>' +
    '<button type="button" class="btn primary huge" id="rSave">Enregistrer les chronos</button>' +
    '<button type="button" class="rhold danger" id="rDrop"><i></i><span>Maintenir pour jeter cette course</span></button><div class="spacer"></div>';
  run.lanes.forEach((l, i) => reviewTable(i));
  $('rSave').onclick = saveRun;
  let h; const b = $('rDrop'), stop = () => { clearTimeout(h); b.classList.remove('holding'); };
  b.addEventListener('pointerdown', () => { b.classList.add('holding'); h = setTimeout(closeRun, 900); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((n) => b.addEventListener(n, stop));
  $('chronoRun').scrollTop = 0;
}
function reviewTable(i) {
  const l = run.lanes[i], sg = segments(l), box = $('chronoRun').querySelector('[data-table="' + i + '"]'), solo = run.mode === 'solo';
  const end = sg[sg.length - 1].cum;
  const avg = (type) => { const x = sg.filter((r) => r.type === type && r.seg > 0); return x.length ? x.reduce((a, r) => a + r.d - r.from, 0) / x.reduce((a, r) => a + r.seg, 0) : null; };
  const an = solo ? ['Départ', 'Nage', 'Virage'].map((t) => [t, avg(t)]).filter((x) => x[1]) : [];
  box.innerHTML = '<table><tr><th>Distance</th><th>Cumulé</th><th>Portion</th>' + (solo ? '<th>Segment</th><th>m/s</th>' : '') + '</tr>' + sg.map((r, k) =>
    '<tr><td>' + r.d + ' m</td><td><input inputmode="decimal" data-fix="' + i + '-' + k + '" value="' + (r.cum != null ? fmt(r.cum) : '') + '" placeholder="—"></td><td class="' + (r.bad ? 'delta-pos' : '') + '">' + (r.seg != null ? (r.bad ? '⚠ ' : '') + fmt(Math.abs(r.seg)) : '—') + '</td>' + (solo ? '<td>' + (r.type || '') + '</td><td>' + (r.v > 0 ? r.v.toFixed(2) : '') + '</td>' : '') + '</tr>').join('') + '</table>' +
    (an.length > 1 ? '<p class="hint">Vitesse moyenne : ' + an.map((x) => x[0].toLowerCase() + ' ' + x[1].toFixed(2) + ' m/s').join(' · ') + '. « Virage » = les 15 m après le mur.</p>' : '') +
    (run.goal && end ? '<p><b>Objectif ' + fmt(run.goal) + ' : ' + fmtDelta(end - run.goal) + ' s</b></p>' : '');
}
$('chronoRun').addEventListener('change', (e) => {
  const f = e.target.dataset.fix; if (!f) return;
  const [i, k] = f.split('-').map(Number), v = parseTime(e.target.value);
  if (e.target.value.trim() && !v) { toast('Format non reconnu'); return reviewTable(i); }
  const l = run.lanes[i]; while (l.t.length < l.marks.length) l.t.push(null);
  l.t[k] = v ? Math.round(v * 1000) : null; l.fixed = true; persist(); reviewTable(i);
});
function saveRun() {
  if (run.lanes.some((l) => segments(l).some((r) => r.bad))) return toast('Un temps est plus petit que le précédent : corrige-le');
  const keep = run.lanes.filter((l) => l.t.some((t) => t != null));
  if (!keep.length) return toast('Aucun temps à enregistrer');
  const nq = S.queue.length, todo = S.todo.slice();
  keep.forEach((l) => {
    const sg = segments(l), end = sg[sg.length - 1].cum;
    const c = {
      id: l.id, raceId: l.raceId, createdAt: Date.now(), swimmerId: l.swimmerId, swimmerRef: l.ref, meet: run.meet, date: run.date, pool: run.pool, event: run.event,
      mode: run.mode === 'solo' ? 'Individuel' : 'Multiple', lane: l.lane, time: end ? fmt(end) : '', seconds: end,
      passes: sg.filter((r) => r.cum != null).map((r) => ({ d: r.d, t: fmt(r.cum), seg: fmt(r.seg), from: r.from })),
      goal: run.goal ? fmt(run.goal) : '', check: run.check, fixed: !!l.fixed
    };
    S.queue.push({ type: 'addChrono', payload: c });
    S.todo.unshift({ id: c.id, raceId: c.raceId, swimmerId: c.swimmerId, swimmerRef: c.swimmerRef, meet: c.meet, date: c.date, pool: c.pool, event: c.event, dist: run.dist, stroke: run.stroke, time: c.time, check: c.check, cum: Object.fromEntries(c.passes.map((p) => [p.d, p.t])) });
  });
  S.todo = S.todo.slice(0, 40);
  if (!save()) { S.queue.length = nq; S.todo = todo; return; }
  toast('Chronos enregistrés ✓'); closeRun(); window.scrollTo(0, 0);
}
/** Ouvre le formulaire habituel, prérempli. Le temps officiel reste à inscrire par l'entraîneur. */
function fillRace(id) {
  const c = S.todo.find((x) => x.id === id); if (!c) return;
  S.meet = { name: c.meet || S.meet.name, date: c.date, pool: c.pool }; save();
  F.chrono = c; F.swimmer = c.swimmerId; F.group = 'Tous'; F.stroke = c.stroke; F.dist = c.dist;
  $('swSearch').value = ''; $('timeInput').value = '';
  renderMeetBar(); renderGroups(); renderGrid(); renderEventButtons(); renderSplits(); renderSwInfo();
  let n = 0;
  splitMarks().forEach((d) => { if (c.cum[d]) { $('splitInputs').querySelector('[data-split="' + d + '"]').value = c.cum[d]; n++; } });
  $('splitsBox').open = n > 0; renderSplitTable();
  go('saisie');
  $('timePreview').innerHTML = 'Chrono manuel : <b>' + esc(c.time || 'incomplet') + '</b> (non officiel). Inscris le temps officiel.';
  const on = $('swGrid').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  $('timeInput').scrollIntoView({ block: 'center' });
}

/* ---------- Reprise après fermeture ---------- */
(function restore() {
  try { run = JSON.parse(localStorage.getItem(RUN_KEY) || 'null'); } catch (e) { run = null; }
  if (!run || run.state === 'ready') { run = null; return; }
  if (run.state === 'running') {
    const age = Date.now() - run.w0;
    run.check = true;
    if (age < 0 || age > MAX_AGE) { if (run.lanes.some((l) => l.t.length)) run.state = 'review'; else { run = null; persist(); return; } }
    else { t0 = performance.now() - age; wake(); }
    persist();
  }
  screen();
})();
defaultStep();
