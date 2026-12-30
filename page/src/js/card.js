// State card: what the spacecraft does now, how much is left to each limit, and which panel state and orbit are behind it.  Section 3 of DESIGN.md.
// The DOM is built once; update() only writes texts and widths that changed, so it is cheap in playback.
// All three bars show the margin that is left: a short bar means danger.  Power has one status (st.powerLevel), written on the angle and on the current.
import { MARK, clamp, el, fmtDay, fmtUTC, km, num, segColor, span } from './util.js';

const WORD = { critical: `${MARK.critical} critical`, tight: `${MARK.tight} tight` };
const shortUTC = ms => { const s = fmtUTC(ms); return `${fmtDay(Date.parse(s.replace(' ', 'T') + 'Z'))} ${s.slice(11)}`; };

export class StateCard {
  constructor(host, D, bus) {
    this.D = D; this.last = new Map(); this.sat = null; const T = (k, cls = 'span') => this[k] = el(cls);
    const meter = (k, sym, name, title) => { const m = this[k] = { rest: el('i'), val: el('span.tnum'), left: el('span.tnum'), right: el('span.tnum'), box: null }; m.box = el(`div.sc-m.${k}`, { title }, el('div.sc-l', el('span', el('b', sym), ` ${name}`), m.val), el('div.sc-bar', m.rest), el('div.sc-l.sc-s', m.left, m.right)); return m.box; };
    const go = (k, cls, title, fn) => this[k] = el(`button.sc-go${cls}`, { type: 'button', title, onclick: fn });
    const rows = list => el('dl.sc-kv', ...list.map(([a, k, t]) => { this[k] = el('dd.tnum', t ? { title: t } : null); return this[k + 'Row'] = el('div', el('dt', a), this[k]); }));
    this.box = el('div.sc', el('div.sc-head', T('sw', 'i.sc-sw'), T('name', 'b.sc-name'), T('mode', 'span.sc-mode'), T('chip', 'span.sc-chip')), T('how', 'div.sc-how'),
      this.warn = el('div.sc-warn', { hidden: true }, el('b', `${MARK.critical} plan needs better panels than flown`), T('warnI', 'span.tnum')),
      el('div.sc-l.sc-utc', T('utc', 'b.tnum'), T('day', 'span.tnum')),
      el('div.sc-dwell', T('done', 'i')), el('div.sc-l.sc-s', T('from', 'span.tnum'), T('to', 'span.tnum')),
      go('next', '', 'Go to the next switch', () => this.nextT != null && bus.emit('seek', this.nextT)),
      meter('phi', 'φ', 'cells to the Sun', 'φ: angle between the panel normal n and the Sun. Limit φ max = arccos(need / η). The bar shows the angle that is left.'), meter('cur', 'I', 'solar current', 'I = η cos φ. The bar shows the current above the need, against the best of the whole period.'), meter('theta', 'θ', 'antenna to Earth', 'θ: angle between the antenna in use and the Earth. Limit 72°. The bar shows the angle that is left.'),
      rows([['α', 'alpha', 'Angle between the Sun and the Earth, seen from the spacecraft'], ['Panels', 'panel', ''], ['', 'panel2', 'α̂: angle between the panel normal and the +Z antenna. Apart: angle between the cell sides of the two wings, a model value.']]),
      this.more = el('details.sc-more', el('summary', 'More', T('moreHint', 'span')), rows([['q', 'quat', 'Attitude quaternion x y z w, body to ICRF'], ['Euler', 'euler', 'Turns about Z, Y, X in this order, body to ICRF, in degrees'], ['Measured', 'flight', ''], ['Range', 'ranges', 'Distance to the centre of the Earth and of the Moon'], ['Orbit', 'orbit', '']])),
      T('note', 'p.sc-note'));
    this.moreHint.textContent = ' quaternion, Euler, range, orbit'; host.append(this.box);
  }
  setActive() {} resize() {}
  put(e, s) { if (this.last.get(e) !== s) { this.last.set(e, s); e.textContent = s; } }
  set(e, k, v) { const m = this.last.get(e.style) || {}; if (m[k] !== v) { m[k] = v; this.last.set(e.style, m); e.style.setProperty(k, v); } }
  cls(e, c) { if (e.className !== c) e.className = c; }
  meter(k, rest, level, val, left, right) { const m = this[k]; this.set(m.rest, 'width', `${(100 * clamp(rest, 0, 1)).toFixed(1)}%`); this.put(m.val, val); this.put(m.left, rest < 0 ? `${MARK.critical} over the limit` : level ? `${WORD[level]} · ${left}` : left); this.put(m.right, right); this.cls(m.box, `sc-m ${k} ${rest < 0 ? 'critical' : level || ''}`); }

  update({ st }) {
    const S = this.D.sat[st.sat], pay = st.mode === 'payload', sw = st.nextSwitch, G = st.segment, best = this.best?.[st.sat] ?? ((this.best ||= {})[st.sat] = Math.max(S.paperPanel.eta, ...S.panelStates.map(p => p.eta))), pl = st.powerLevel, tl = st.linkLevel;
    this.set(this.sw, 'background', segColor(G)); this.put(this.name, st.label); this.put(this.mode, pay ? 'Payload mode' : 'Safety mode');
    // where the plan uses other panels than those measured in flight the status is a sentence, not a badge over three calm bars
    const own = st.flightDiffers ? pl === 'critical' || tl === 'critical' ? 'critical' : pl || tl : st.level;
    this.put(this.chip, st.eclipse ? 'eclipse' : own ? WORD[own] : ''); this.cls(this.chip, `sc-chip ${st.eclipse ? 'ecl' : own || ''}`); this.chip.title = st.eclipse ? `${st.eclipse.body} covers up to ${Math.round(100 * st.eclipse.max_hidden_fraction)} % of the Sun. Not in the plan.` : st.low ? `${st.low.reason}: ${st.low.source}` : '';
    this.put(this.how, pay ? st.target === 'earth' ? '+Z antenna tracks the Earth' : '−X camera tracks the Moon' : `Fixed to the stars, ${st.antennaName} to Earth`);
    this.warn.hidden = !st.flightDiffers; this.flightRow.hidden = !st.flightDiffers; this.alphaRow.hidden = st.flightDiffers;      // the warning takes its place
    if (st.flightDiffers) { const f = st.flight; this.put(this.warnI, `measured ${fmtDay(f.t)}: ${num(st.flightI, 2)} A, need ${st.Imin} A`); this.warn.title = `The plan uses the panels of Table 5, with ${num(st.eta, 2)} A at best. In flight ${num(f.eta, 2)} A was measured for these days, with another panel normal. The same attitude then gives ${num(st.flightI, 2)} A now.`; this.put(this.flight, `${fmtDay(f.t)}, η ${num(f.eta, 2)} A, φ max ${num(f.phi_max, 1)}°`); }
    this.put(this.utc, `${fmtUTC(st.t)} UTC`); this.put(this.day, `day ${num(st.cycleDay, 1)} / ${num(st.cycleLength, 1)}`); this.day.title = st.inPaperCycle ? 'Day of the cycle planned in the paper' : 'Day of the phase cycle, our reconstruction';
    this.set(this.done, 'width', `${(100 * clamp((st.t - st.dwellStart) / (st.dwellEnd - st.dwellStart), 0, 1)).toFixed(1)}%`); this.set(this.done, 'background', segColor(G)); this.put(this.from, shortUTC(st.dwellStart)); this.put(this.to, shortUTC(st.dwellEnd));
    this.nextT = sw ? sw.t + (pay ? 1000 : 0) : null;      // a payload interval still holds its end
    this.put(this.next, sw ? `Next: ${sw.to} in ${span(sw.t - st.t)}, ${num(sw.angle, 0)}° turn` : 'Last dwell of the data'); this.next.disabled = !sw;
    this.meter('phi', st.marginPhi / st.phiMax, pl, `${num(st.phi, 1)}° of ${num(st.phiMax, 1)}°`, `${num(st.marginPhi, 1)}° left`, `${num(st.marginPhiPct, 0)} % of ${pl ? '' : 'the '}limit`);
    this.meter('cur', st.spareA / (best - st.Imin), pl, `${num(st.I, 2)} A, need ${st.Imin} A`, pl ? `${num(st.spareA, 2)} A` : `${num(st.spareA, 2)} A spare now`, `${num(100 * st.spareA / st.Imin, 1)} % above ${pl ? '' : 'the '}need`);
    this.meter('theta', st.marginTheta / st.thetaMax, tl, `${num(st.theta, 1)}° of 72°`, `${num(st.marginTheta, 1)}° left`, `${num(st.marginThetaPct, 0)} % of ${tl ? '' : 'the '}limit`);
    const p = st.panel; this.put(this.panel, st.panelIndex < 0 ? `Table 5, η ${num(p.eta, 2)} A` : `${p.date}, η ${num(p.eta, 2)} A`); this.put(this.panel2, `α̂ ${num(p.alpha_hat, 1)}°, ${num(p.splay_deg, 0)}° apart (model)`);
    this.put(this.alpha, `${num(st.alpha, 1)}° Sun to Earth`); this.put(this.quat, st.q.map(v => num(v, 4).padStart(7)).join(' ')); this.put(this.euler, st.sigma.map((v, i) => `s${'zyx'[i]} ${num(v, 1)}°`).join(' '));
    this.put(this.ranges, `Earth ${km(st.rangeEarth).slice(0, -3)}, Moon ${km(st.rangeMoon)}`); this.put(this.orbit, { tracked: 'tracked', tracked_refit: 'tracked, refitted', paper_state: 'paper state vector', extrapolated: '△ extrapolated' }[st.orbitSource] || st.orbitSource); this.orbit.title = st.sourceText;
    this.put(this.note, st.inPaperCycle ? 'paper plan, solved again, not telemetry' : 'our reconstruction, not telemetry');
  }
}
