// Data panel: what the spacecraft does now, how much is left to each limit, and which panel state and orbit are behind it.  Section 3 of DESIGN.md.
// The DOM is built once; update() only writes texts and widths that changed, so it is cheap in playback.
// The panel is as tall as its content and lies over the top right corner of the attitude stage (app.js tells the stage how much it covers).
// One line per limit: name, value against limit, margin left, and a thin bar of that margin: a short bar means danger.  Power has one status
// (st.powerLevel), marked on the angle and on the current; the word stands once, in the head line.
import { MARK, clamp, el, fmtDay, fmtUTC, km, num, segColor, span } from './util.js';

const WORD = { critical: `${MARK.critical} critical`, tight: `${MARK.tight} tight` };
const shortUTC = ms => { const s = fmtUTC(ms); return `${fmtDay(Date.parse(s.replace(' ', 'T') + 'Z'))} ${s.slice(11)}`; };

export class StateCard {
  constructor(host, D, bus) {
    this.D = D; this.last = new Map(); const T = (k, cls = 'span', title) => this[k] = el(cls, title ? { title } : null);
    const meter = (k, name, title) => { const m = this[k] = { rest: el('i'), val: el('span.tnum'), left: el('span.sc-s.tnum') }; return m.box = el(`div.sc-m.${k}`, { title }, el('span.sc-n', name), m.val, m.left, el('div.sc-bar', m.rest)); };
    const rows = list => el('dl.sc-kv', ...list.map(([a, k, t, go]) => { this[k] = go || el('span.tnum'); return this[k + 'Row'] = el('div', t ? { title: t } : null, el('dt', a), el('dd', this[k])); }));
    const go = el('button.sc-go', { type: 'button', title: 'Go to the next switch', onclick: () => this.nextT != null && bus.emit('seek', this.nextT) });
    this.box = el('div.sc',
      el('div.sc-a', el('div.sc-head', T('sw', 'i.sc-sw'), T('name', 'b.sc-name'), T('mode', 'span.sc-mode'), T('chip', 'span.sc-chip')),
        this.warn = el('div.sc-warn', { hidden: true }, el('b', `${MARK.critical} plan needs better panels than flown`), T('warnI', 'span.tnum')),
        el('div.sc-dwell', T('done', 'i')),
        rows([['next', 'next', '', go], ['dwell', 'dwell', 'Start and end of this dwell, UTC. The bar above shows how much of it has passed.'], ['cycle', 'cycle', 'Day of the phase cycle. α: angle between the Sun and the Earth, seen from the spacecraft.']])),
      el('div.sc-b',
        meter('phi', 'φ Sun', 'φ: angle between the panel normal n and the Sun. It must stay below φ max = arccos(need / η). The bar shows the angle that is left.'),
        meter('cur', 'I current', 'Solar current I = η cos φ. It must stay above the need. The bar shows the current above the need, against the best of the whole period.'),
        meter('theta', 'θ Earth', 'θ: angle between the antenna in use and the Earth. It must stay below 72°. The bar shows the angle that is left.')),
      el('div.sc-c', rows([['panels', 'panel', 'Panel state in force: the day it was identified and its peak current η'], ['wings', 'wing', 'Angle between the cell sides of the two wings, a model value. α̂: angle between the panel normal and the +Z antenna.'], ['flight', 'flight', 'Panel state measured in flight for these days'],
        ['Euler', 'euler', 'Turns about Z, Y, X in this order, body to ICRF'], ['q', 'quat', 'Attitude quaternion x y z w, body to ICRF'], ['range', 'ranges', 'Distance to the centre of the Earth and of the Moon'], ['orbit', 'orbit', 'Source of the orbit']])));
    host.append(this.box);
  }
  setActive() {} resize() {}
  put(e, s) { if (this.last.get(e) !== s) { this.last.set(e, s); e.textContent = s; } }
  set(e, k, v) { const m = this.last.get(e.style) || {}; if (m[k] !== v) { m[k] = v; this.last.set(e.style, m); e.style.setProperty(k, v); } }
  cls(e, c) { if (e.className !== c) e.className = c; }
  hide(e, on) { if (e.hidden !== on) e.hidden = on; }
  meter(k, rest, level, val, left) { const m = this[k], l = rest < 0 ? 'critical' : level; this.set(m.rest, 'width', `${(100 * clamp(rest, 0, 1)).toFixed(1)}%`); this.put(m.val, val); this.put(m.left, `${l ? `${MARK[l]} ` : ''}${rest < 0 ? 'over' : `${left} left`}`); this.cls(m.box, `sc-m ${k} ${l || ''}`); }

  update({ st }) {
    const S = this.D.sat[st.sat], pay = st.mode === 'payload', sw = st.nextSwitch, G = st.segment, best = this.best?.[st.sat] ?? ((this.best ||= {})[st.sat] = Math.max(S.paperPanel.eta, ...S.panelStates.map(p => p.eta))), pl = st.powerLevel, tl = st.linkLevel;
    this.set(this.sw, 'background', segColor(G)); this.put(this.name, st.label); this.put(this.mode, pay ? 'Payload mode' : 'Safety mode');
    // where the plan uses other panels than those measured in flight the status is a sentence, not a badge over three calm bars
    const own = st.flightDiffers ? pl === 'critical' || tl === 'critical' ? 'critical' : pl || tl : st.level;
    this.put(this.chip, st.eclipse ? 'eclipse' : own ? WORD[own] : ''); this.cls(this.chip, `sc-chip ${st.eclipse ? 'ecl' : own || ''}`); this.chip.title = st.eclipse ? `${st.eclipse.body} covers up to ${Math.round(100 * st.eclipse.max_hidden_fraction)} % of the Sun. Not in the plan.` : st.low ? `${st.low.reason}: ${st.low.source}` : '';
    this.hide(this.warn, !st.flightDiffers); this.hide(this.flightRow, !st.flightDiffers);
    if (st.flightDiffers) { const f = st.flight; this.put(this.warnI, `measured ${fmtDay(f.t)}: ${num(st.flightI, 2)} A, need ${st.Imin} A`); this.warn.title = `The plan uses the panels of Table 5, with ${num(st.eta, 2)} A at best. In flight ${num(f.eta, 2)} A was measured for these days, with another panel normal. The same attitude then gives ${num(st.flightI, 2)} A now.`; this.put(this.flight, `${fmtDay(f.t)}, η ${num(f.eta, 2)} A, φ ≤ ${num(f.phi_max, 1)}°`); }
    this.set(this.done, 'width', `${(100 * clamp((st.t - st.dwellStart) / (st.dwellEnd - st.dwellStart), 0, 1)).toFixed(1)}%`); this.set(this.done, 'background', segColor(G));
    this.nextT = sw ? sw.t + (pay ? 1000 : 0) : null;      // a payload interval still holds its end
    this.put(this.next, sw ? `${sw.to} in ${span(sw.t - st.t)}, ${num(sw.angle, 0)}° turn` : 'last dwell of the data'); if (this.next.disabled !== !sw) this.next.disabled = !sw;
    this.put(this.dwell, `${shortUTC(st.dwellStart)} – ${shortUTC(st.dwellEnd)}`); this.put(this.cycle, `day ${num(st.cycleDay, 1)} of ${num(st.cycleLength, 1)}, α ${num(st.alpha, 1)}°`);
    this.meter('phi', st.marginPhi / st.phiMax, pl, `${num(st.phi, 1)}° ${st.marginPhi < 0 ? '>' : '≤'} ${num(st.phiMax, 1)}°`, `${num(st.marginPhi, 1)}°`);
    this.meter('cur', st.spareA / (best - st.Imin), pl, `${num(st.I, 2)} ${st.spareA < 0 ? '<' : '≥'} ${st.Imin} A`, `${num(st.spareA, 2)} A`);
    this.meter('theta', st.marginTheta / st.thetaMax, tl, `${num(st.theta, 1)}° ${st.marginTheta < 0 ? '>' : '≤'} 72°`, `${num(st.marginTheta, 1)}°`);
    const p = st.panel; this.put(this.panel, `${st.panelIndex < 0 ? 'Table 5' : fmtDay(Date.parse(`${p.date}T00:00Z`), true)}, η ${num(p.eta, 2)} A`); this.put(this.wing, `${num(p.splay_deg, 0)}° apart (model), α̂ ${num(p.alpha_hat, 1)}°`);
    this.put(this.euler, st.sigma.map((v, i) => `${'zyx'[i]} ${num(v, 1)}°`).join('  ')); this.put(this.quat, st.q.map(v => num(v, 4)).join(' '));
    this.put(this.ranges, `Earth ${km(st.rangeEarth).slice(0, -3)}, Moon ${km(st.rangeMoon)}`); this.put(this.orbit, { tracked: 'tracked', tracked_refit: 'tracked, refitted', paper_state: 'paper state vector', extrapolated: '△ extrapolated' }[st.orbitSource] || st.orbitSource); if (this.orbitRow.title !== st.sourceText) this.orbitRow.title = st.sourceText;
  }
}
