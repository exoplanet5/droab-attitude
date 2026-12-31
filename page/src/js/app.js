// Page wiring: one clock, one selection, one frame loop.  Modules draw; they never keep their own time.  See README.md.
import { loadBundle } from './data.js';
import { Clock, SPEEDS } from './clock.js';
import { Bus, DAY, HOUR, FRAMES, SOURCE, clamp, el, fmtUTC, num, parseUTC, segmented, span, warmFonts } from './util.js';
import { slerp } from './astro.js';
import { OrbitStage } from './stage.js';
import { AttitudeStage } from './attview.js';
import { StateCard } from './card.js';
import { HistoryLanes } from './lanes.js';
import { PanelStates, Strategy, SlewPower } from './panels.js';

const $ = id => document.getElementById(id), json = id => JSON.parse($(id).textContent);
const TABS = [['history', 'Attitude history', 'History'], ['panels', 'Panel states', 'Panels'], ['strategy', 'Planning strategy', 'Strategy'], ['slew', 'Slew power', 'Slews']];      // key, name, short name
const OPEN_AT = { A: Date.UTC(2025, 1, 26), B: Date.UTC(2025, 6, 20, 14) };       // inside the payload interval of each paper cycle
const TURN_MS = 800;                                                              // wall time of a slew shown during playback

function start() {
  const D = loadBundle(json('d-bundle'), { earth: $('img-earth'), night: $('img-night'), moon: $('img-moon'), hip: json('d-hip'), ref: json('d-ref') });
  const bus = new Bus(), clock = new Clock(D.meta.t0, D.meta.t1, OPEN_AT.A);
  const sel = { sat: 'A', frame: 'se', tab: 'history', window: [D.meta.t0, D.meta.t1], windowKey: 'paper', t: clock.t, st: null, F: null, other: null, playing: false, rate: clock.rate, show: null, card: true };
  let dirty = true, hashTimer = 0, stratStep = 0, ownRate = false;      // stratStep: the open step of the strategy tab; ownRate: the reader chose a speed
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------------------------------------------------------------- windows
  const windowOf = (key, sat) => {
    const S = D.sat[sat], c = S.paperCycle; if (key === 'paper') { const p = .02 * (c.t1 - c.t0); return [c.t0 - p, c.t1 + p]; }
    if (key === 'low') { const w = S.headroomWindows.find(x => x.level === 'critical'), p = Math.max(5 * DAY, .1 * (w.t1 - w.t0)); return [w.t0 - p, w.t1 + p]; }
    return [D.meta.t0, D.meta.t1];
  };
  const homeOf = (key, sat) => { if (key !== 'low') return OPEN_AT[sat]; const w = D.sat[sat].headroomWindows.find(x => x.level === 'critical'), c = D.sat[sat].paperCycle; return D.att.minMargins(sat, w.t0, Math.min(w.t1, c.t0 > w.t0 && c.t0 < w.t1 ? c.t0 - HOUR : w.t1) - 1).power.t; };
  function setWindow(w, key = null) {
    let [a, b] = w; const min = 6 * HOUR, L = clamp(b - a, min, D.meta.t1 - D.meta.t0); a = clamp(a, D.meta.t0, D.meta.t1 - L); sel.window = [a, a + L]; sel.windowKey = key; cWin.set(key); if (key && !ownRate) { clock.rate = sel.rate = key === 'all' ? 120 : 24; if (speed) speed.value = clock.rate; } touch();
  }
  function pickWindow(key) { setWindow(windowOf(key, sel.sat), key); if (key !== 'all' && (clock.t < sel.window[0] || clock.t > sel.window[1])) seek(homeOf(key, sel.sat)); }
  function follow() {      // playback leaves the window, or starts outside it: turn the page
    const [a, b] = sel.window, L = b - a; if (clock.t < a || clock.t > b - .01 * L && b < D.meta.t1) setWindow([clock.t - .06 * L, clock.t + .94 * L]);
  }

  // ---------------------------------------------------------------- actions
  const touch = () => { dirty = true; };
  function seek(t) { clock.seek(t); touch(); }
  function setSat(s) { if (s !== 'A' && s !== 'B' || s === sel.sat) return; sel.sat = s; cSat.set(s); document.documentElement.dataset.sat = s; if (sel.windowKey) pickWindow(sel.windowKey); touch(); }
  function setFrame(f) { if (!Object.hasOwn(FRAMES, f)) f = 'se'; sel.frame = f; cFrame.set(f); touch(); }
  function setTab(t) {
    if (!TABS.some(x => x[0] === t)) return; sel.tab = t;
    for (const [k] of TABS) { const on = k === t; $('tab-' + k).hidden = !on; $('tools-' + k).hidden = !on; $('tb-' + k).setAttribute('aria-selected', String(on)); $('tb-' + k).tabIndex = on ? 0 : -1; const m = mods.find(x => x.tab === k); if (m) { m.active = on; run(m, 'setActive', on); if (on) run(m, 'resize'); } } note(); touch();
    // phone: the tab bar is pinned under the two pictures; bring the top of the new tab right below it
    if (narrow.matches && !side.matches && ready) { const M = $('main'), pin = $('tabs').offsetHeight + $('stage').offsetHeight + $('att').offsetHeight; requestAnimationFrame(() => { const e = $('tools').offsetHeight ? $('tools') : $('tab-' + t); M.scrollTop += e.getBoundingClientRect().top - M.getBoundingClientRect().top - pin; }); }
  }
  /** Where the things in view come from: follows the tab, and in the history the clock. */
  function note() {
    const paper = !sel.st || sel.st.inPaperCycle, [k, s] = sel.tab === 'slew' ? ['flight', `${SOURCE.flight}: telemetry`] : sel.tab === 'panels' ? ['flight', `${SOURCE.flight}, wing pose is a model`] : sel.tab === 'strategy' ? ['paper', `${SOURCE.paper}, solved again`] : paper ? ['paper', `${SOURCE.paper}, not telemetry`] : ['ours', `${SOURCE.ours}, not telemetry`], e = $('src-note'), i = s.search(/[:,]/) < 0 ? s.length : s.search(/[:,]/);
    if (e.textContent !== s) { e.children[0].textContent = s.slice(0, i); e.children[1].textContent = s.slice(i); e.dataset.kind = k; }      // narrow title bars show the first part only
  }
  function step(d) { seek(Math.round((clock.t + d) / HOUR) * HOUR); }
  function jumpSwitch(dir) { const a = D.att.switches(sel.sat), n = dir > 0 ? a.find(w => w.t > clock.t + 1000) : a.findLast(w => w.t < clock.t - 1000); if (n) { seek(n.t); if (D.att.segIndex(sel.sat, n.t) < n.i) seek(n.t + 1000); /* a payload interval still holds its end */ toast(`${n.from} to ${n.to} · ${num(n.angle, 0)}° turn · ${fmtUTC(n.t)} UTC`); reveal(); } }
  function jumpPanel(dir) { const a = D.sat[sel.sat].panelStates, n = dir > 0 ? a.find(p => p.t > clock.t + 1000) : a.findLast(p => p.t < clock.t - 1000); if (n) { seek(n.t); toast(`Panel state of ${n.date} · φ max ${num(n.phi_max)}° · ${num(n.eta, 2)} A`); reveal(); } }
  function jumpLowest() {
    const c = D.sat[sel.sat].paperCycle, m = D.att.minMargins(sel.sat, ...(sel.windowKey === 'paper' ? [c.t0, c.t1 - 1] : sel.window)), ttc = Math.abs(clock.t - m.power.t) < 1000, q = ttc ? m.ttc : m.power;
    seek(q.t); toast(`Lowest ${ttc ? 'antenna' : 'power'} margin in this window: ${num(q.value)}° · ${fmtUTC(q.t)} UTC`);
  }
  function reveal() { const [a, b] = sel.window; if (clock.t < a || clock.t > b) { const L = b - a; setWindow([clock.t - L / 2, clock.t + L / 2]); } }
  bus.on('seek', seek); bus.on('window', (w, key) => setWindow(w, key || null)); bus.on('pickWindow', pickWindow); bus.on('sat', setSat); bus.on('frame', setFrame); bus.on('tab', setTab); bus.on('play', on => clock.play(on)); bus.on('redraw', touch); bus.on('toast', s => toast(s)); bus.on('step', i => { stratStep = i; touch(); });
  let toastTimer = 0; const toast = s => { const e = $('toast'); e.textContent = s; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 2600); };

  // ---------------------------------------------------------------- title bar, tabs, transport
  const speed = $('tr-speed');
  const two = (lg, sm) => { const f = document.createDocumentFragment(); f.append(el('span.lg', lg), el('span.sm', sm)); return f; };
  const cSat = segmented([['A', 'DRO-A', 'Show DRO-A (key A)'], ['B', 'DRO-B', 'Show DRO-B (key B)']], 'A', setSat, 'Spacecraft'); $('c-sat').append(cSat);
  const cFrame = segmented(Object.values(FRAMES).map((f, i) => [f.key, f.label === f.short ? f.label : two(f.label, f.short), `${f.note} (key ${i + 1})`]), 'se', setFrame, 'Reference frame'); $('c-frame').append(cFrame);
  const cWin = segmented([['paper', two('Paper cycle', 'Paper'), 'The cycle planned in the paper'], ['low', two('Low margin', 'Low'), 'The weeks with the least spare current'], ['all', two('Whole mission', 'All'), '28 Aug 2024 to 31 Jan 2026']], 'paper', pickWindow, 'Time window'); $('c-window').append(cWin);
  for (const [k, name, short] of TABS) $('tabs').append(el('button', { id: 'tb-' + k, type: 'button', role: 'tab', 'aria-controls': 'tab-' + k, onclick: () => setTab(k) }, two(name, short)));
  $('tabs').addEventListener('keydown', e => { const i = TABS.findIndex(x => x[0] === sel.tab), d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const k = TABS[(i + d + TABS.length) % TABS.length][0]; setTab(k); $('tb-' + k).focus(); });
  const on = (id, fn) => $(id).addEventListener('click', fn);
  on('tr-prev', () => jumpSwitch(-1)); on('tr-next', () => jumpSwitch(1)); on('tr-dayb', () => step(-DAY)); on('tr-dayf', () => step(DAY)); on('tr-hourb', () => step(-HOUR)); on('tr-hourf', () => step(HOUR)); on('tr-play', () => clock.play());
  clock.onplay = p => { sel.playing = p; const b = $('tr-play'); b.classList.toggle('on', p); b.setAttribute('aria-label', p ? 'Pause' : 'Play'); b.title = (p ? 'Pause' : 'Play') + ' (space)'; touch(); };
  for (const [v, name] of SPEEDS) speed.append(el('option', { value: v }, name)); speed.value = clock.rate; speed.addEventListener('change', () => { ownRate = true; clock.rate = sel.rate = +speed.value; touch(); });
  const utc = $('tr-utc'); const commit = () => { const t = parseUTC(utc.value); if (Number.isFinite(t) && t >= D.meta.t0 && t <= D.meta.t1) { seek(t); reveal(); utc.removeAttribute('aria-invalid'); } else { utc.setAttribute('aria-invalid', 'true'); toast(Number.isFinite(t) ? 'The data run from 2024-08-28 to 2026-01-31.' : 'Type a real UTC date and time, such as 2025-02-26 12:00.'); } };
  utc.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); utc.select(); } else if (e.key === 'Escape') { utc.blur(); } e.stopPropagation(); }); utc.addEventListener('blur', () => { utc.removeAttribute('aria-invalid'); utc.value = fmtUTC(clock.t); }); utc.addEventListener('focus', () => utc.select());

  // ---------------------------------------------------------------- divider
  const root = document.documentElement, div = $('divider'); let share = null;
  const setShare = v => { share = v == null ? null : clamp(v, .22, .78); if (share == null) root.style.removeProperty('--upper'); else root.style.setProperty('--upper', `${(100 * share).toFixed(2)}%`); };
  div.addEventListener('pointerdown', e => { e.preventDefault(); div.setPointerCapture(e.pointerId); const b = $('main').getBoundingClientRect(), move = q => setShare((q.clientY - b.top) / b.height), up = () => { div.removeEventListener('pointermove', move); div.removeEventListener('pointerup', up); div.removeEventListener('pointercancel', up); }; div.addEventListener('pointermove', move); div.addEventListener('pointerup', up); div.addEventListener('pointercancel', up); });
  div.addEventListener('dblclick', () => setShare(null)); div.addEventListener('keydown', e => { const d = { ArrowUp: -.03, ArrowDown: .03 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); setShare((share ?? $('upper').getBoundingClientRect().height / $('main').getBoundingClientRect().height) + d); } });

  // phone on its side: the card has no column of its own, it follows the tabs in the part that scrolls
  const narrow = matchMedia('(max-width: 860px)'); let ready = false; const side = matchMedia('(max-width: 960px) and (max-height: 500px)'), dockCard = () => $(side.matches ? 'lower' : 'upper').append($('card')); side.addEventListener('change', dockCard); dockCard();
  function setCard(on) { sel.card = !!on; if (sel.card) delete root.dataset.card; else root.dataset.card = 'off'; $('btn-card').setAttribute('aria-pressed', String(sel.card)); touch(); }
  on('btn-card', () => setCard(!sel.card));
  /** Tell the attitude stage how much of its corner the data panel covers. */
  function cover() { const a = $('att').getBoundingClientRect(), c = $('card').getBoundingClientRect(), over = c.width > 0 && !narrow.matches && !side.matches; run(mods.find(m => m.name === 'attitude'), 'setCover', over ? Math.round(a.right - c.left) : 0, over ? Math.round(c.bottom - a.top) : 0); }

  // ---------------------------------------------------------------- about, keyboard
  const about = $('about'); on('btn-about', () => about.showModal()); on('about-close', () => about.close()); about.addEventListener('click', e => { if (e.target === about) about.close(); });
  addEventListener('change', e => { if (e.target.matches('input[type="checkbox"], select') && !e.target.matches(':focus-visible')) e.target.blur(); });      // after a mouse click the keys go to the page again
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || about.open || (e.target.type === 'checkbox' ? e.key === ' ' : /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))) return; const s = e.shiftKey;
    const f = { ' ': () => clock.play(), ArrowLeft: () => step(s ? -DAY : -HOUR), ArrowRight: () => step(s ? DAY : HOUR), '[': () => jumpSwitch(-1), ']': () => jumpSwitch(1), ',': () => jumpPanel(-1), '.': () => jumpPanel(1), l: jumpLowest, L: jumpLowest, 1: () => setFrame('se'), 2: () => setFrame('eci'), 3: () => setFrame('em'), a: () => setSat('A'), b: () => setSat('B'), d: () => setCard(!sel.card), '?': () => about.showModal() }[e.key];
    if (f) { e.preventDefault(); f(); }
  });

  // ---------------------------------------------------------------- modules
  const mods = [];
  function make(name, host, build, tab) { const m = { name, host, tab, active: true, x: null }; try { m.x = build(host); } catch (e) { fail(m, e); } mods.push(m); new ResizeObserver(() => { if (m.active) { run(m, 'resize'); touch(); } }).observe(host); return m; }
  function fail(m, e) { console.error(`module ${m.name}:`, e); m.x = null; m.host.append(el('p.broken', `The ${m.name} panel stopped: ${e.message}`)); }
  function run(m, fn, ...a) { if (!m.x || !m.x[fn]) return; try { return m.x[fn](...a); } catch (e) { fail(m, e); } }
  make('orbit', $('stage'), h => new OrbitStage(h, D, bus)); make('attitude', $('att'), h => new AttitudeStage(h, D, bus)); make('state', $('card'), h => new StateCard(h, D, bus));
  make('history', $('tab-history'), h => new HistoryLanes(h, D, bus), 'history'); make('panel states', $('tab-panels'), h => new PanelStates(h, D, bus), 'panels'); make('strategy', $('tab-strategy'), h => new Strategy(h, D, bus), 'strategy'); make('slew power', $('tab-slew'), h => new SlewPower(h, D, bus), 'slew');

  const coverRO = new ResizeObserver(cover); coverRO.observe($('card')); coverRO.observe($('att'));

  // ---------------------------------------------------------------- displayed attitude: a turn takes TURN_MS of wall time in playback, none when scrubbing
  const show = { sat: null, seg: -1, q: null, turn: null, wing: 0, wingFrom: 0, blend: null };
  const ease = f => f < .5 ? 4 * f * f * f : 1 - (2 - 2 * f) ** 3 / 2;
  function display(st, now, moved) {
    if (calm.matches) { Object.assign(show, { sat: st.sat, seg: st.seg, q: st.q, turn: null, wing: st.wing, blend: null }); return { q: st.q, turning: null, wing: { from: st.wing, to: st.wing, f: 1 } }; }      // the reader asked for no motion
    const wallLeft = (st.dwellEnd - st.dwellStart) / HOUR / clock.rate * 1000, dur = clamp(.35 * wallLeft, 120, TURN_MS), next = clock.playing && show.sat === st.sat && st.seg === show.seg + 1;
    if (next) { show.turn = { from: show.q, at: now, dur, angle: st.prevSwitch.angle, kind: st.prevSwitch.kind }; } else if (show.sat !== st.sat || st.seg !== show.seg || moved && !clock.playing) show.turn = null;
    if (st.wing !== show.wing || show.sat !== st.sat) { show.blend = clock.playing && show.sat === st.sat ? { from: show.wing, at: now, dur: TURN_MS } : null; show.wing = st.wing; }
    let f = 1, g = 1; if (show.turn) { f = (now - show.turn.at) / show.turn.dur; if (f >= 1) { show.turn = null; f = 1; } } if (show.blend) { g = (now - show.blend.at) / show.blend.dur; if (g >= 1) { show.blend = null; g = 1; } }
    show.q = show.turn ? slerp(show.turn.from, st.q, ease(Math.max(0, f))) : st.q; show.sat = st.sat; show.seg = st.seg;
    return { q: show.q, turning: show.turn ? { f: ease(Math.max(0, f)), angle: show.turn.angle, kind: show.turn.kind } : null, wing: { from: show.blend ? show.blend.from : st.wing, to: st.wing, f: show.blend ? ease(Math.max(0, g)) : 1 } };
  }

  // ---------------------------------------------------------------- frame loop
  const F = { R: new Float64Array(9), s: 1, key: '' }; let shownT = NaN, prev = 0;
  function frame(now) {
    if (clock.tick(now)) { follow(); dirty = true; }
    if (dirty || show.turn || show.blend) {
      dirty = false; const st = D.att.stateAt(sel.sat, clock.t), o = D.sat[sel.sat].other, os = D.eph.sampleSat(o, clock.t); D.eph.frame(sel.frame, clock.t, F);
      Object.assign(sel, { t: clock.t, st, F, playing: clock.playing, rate: clock.rate, other: { sat: o, name: D.sat[o].name, r: [os.rv[0], os.rv[1], os.rv[2]], source: os.source }, show: display(st, now, clock.t !== shownT) }); shownT = clock.t; note();
      if (document.activeElement !== utc) utc.value = fmtUTC(clock.t); for (const m of mods) if (m.active) run(m, 'update', sel); if (!hashTimer) hashTimer = setTimeout(writeHash, 400);
    }
    for (const m of mods) if (m.active) run(m, 'frame', now, prev ? now - prev : 0); prev = now; requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- hash: t, sat, frame, tab, step (strategy tab), w (paper | low | all | from..to), data=off (data panel hidden)
  const iso = t => new Date(Math.round(t / 1000) * 1000).toISOString().replace(/:00\.000Z$|\.000Z$/, 'Z');
  function writeHash() { hashTimer = 0; const w = sel.windowKey || sel.window.map(iso).join('..'); try { history.replaceState(null, '', `#t=${iso(Math.ceil(sel.t / 1000) * 1000)}&sat=${sel.sat}&frame=${sel.frame}&tab=${sel.tab}${sel.tab === 'strategy' ? `&step=${stratStep + 1}` : ''}&w=${w}${sel.card ? '' : '&data=off'}`); } catch { /* some viewers refuse */ } }
  function readHash() {
    const q = new URLSearchParams(location.hash.slice(1)), s = q.get('sat'), w = q.get('w') || 'paper', t = parseUTC(q.get('t') || ''); if (s === 'B') { sel.sat = 'B'; cSat.set('B'); } else { sel.sat = 'A'; cSat.set('A'); } root.dataset.sat = sel.sat; setFrame(q.get('frame') || 'se'); setCard(q.get('data') !== 'off');
    clock.seek(Number.isFinite(t) ? t : homeOf(['paper', 'low', 'all'].includes(w) ? w : 'paper', sel.sat)); if (['paper', 'low', 'all'].includes(w)) setWindow(windowOf(w, sel.sat), w); else { const [a, b] = w.split('..').map(parseUTC); if (b > a) setWindow([a, b]); else setWindow(windowOf('paper', sel.sat), 'paper'); }
    if (Number.isFinite(t) && !q.get('w')) reveal(); setTab(TABS.some(x => x[0] === q.get('tab')) ? q.get('tab') : 'history'); if (+q.get('step')) mods.find(m => m.tab === 'strategy').x?.go(+q.get('step') - 1); touch();
  }
  addEventListener('hashchange', readHash); readHash(); ready = true;
  window.__droab = { D, bus, clock, sel, mods: Object.fromEntries(mods.map(m => [m.name, m])), seek, setSat, setFrame, setTab, setWindow, pickWindow, setCard, frames: 0 };
  requestAnimationFrame(now => { frame(now); document.documentElement.dataset.ready = '1'; setTimeout(warmFonts, 60); });
}
start();
