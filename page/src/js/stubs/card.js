// Placeholder of the state card: the main numbers as plain rows.
import { el, fmtUTC, num, km, segColor } from '../util.js';
export class StateCard {
  constructor(host, D, bus) { this.D = D; this.box = el('table', { style: { margin: '10px 12px', fontSize: '11px' } }); host.append(this.box); }
  setActive() {} resize() {}
  update({ st }) {
    const rows = [['UTC', fmtUTC(st.t)], ['Mode', `${st.label} ${st.mode}`, segColor(st.segment)], ['Day of cycle', `${num(st.cycleDay, 2)} of ${num(st.cycleLength, 1)}`], ['Next switch', st.nextSwitch ? `${fmtUTC(st.nextSwitch.t)}, ${num(st.nextSwitch.angle, 0)}°` : 'none'], ['φ', `${num(st.phi, 2)}° of ${num(st.phiMax, 2)}°`], ['θ', `${num(st.theta, 2)}° of 72° (${st.antennaName})`], ['Current', `${num(st.I, 3)} A of ${num(st.Imin, 0)} A`], ['α', `${num(st.alpha, 2)}°`], ['Panel state', st.panelIndex < 0 ? 'Table 5' : st.panel.date], ['Earth', km(st.rangeEarth)], ['Moon', km(st.rangeMoon)], ['Orbit', st.orbitSource.replace('_', ' ')], ['', 'placeholder: state card']];
    this.box.replaceChildren(...rows.map(([a, b, c]) => el('tr', el('td.muted', { style: { padding: '1px 10px 1px 0' } }, a), el('td.tnum', c ? { style: { color: c } } : null, b))));
  }
}
