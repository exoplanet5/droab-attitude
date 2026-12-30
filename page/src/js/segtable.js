// The dwells of the visible window as an HTML table with CSV download.  Used by lanes.js.
// Margins are the smallest ones inside each dwell, both exact ends included.  In payload mode the attitude changes, so the table gives it at the start of the interval; the CSV adds the end.
import { MARK, SOURCE, el, fmtUTC, num, segColor, DAY } from './util.js';
import { angleLevel as lv, powerStatus } from './attitude.js';
import { qToEuler } from './astro.js';

const HEAD = [['Dwell', 'Mode and dwell. Green: payload mode'], ['Start, UTC', ''], ['Days', 'Length of the dwell'], ['Antenna', 'Antenna in use'], ['sz, °', 'Euler angle about Z, deg, body to ICRF, Z-Y-X order'], ['sy, °', 'Euler angle about Y, deg'], ['sx, °', 'Euler angle about X, deg'], ['Quaternion x, y, z, w', 'Body to ICRF'], ['Turn', 'Angle of the turn into this dwell'], ['φ margin', 'Smallest distance to φ max'], ['θ margin', 'Smallest distance to 72°'], ['Lowest I', 'Lowest current in the dwell'], ['Panel state', 'Date of the panel state used'], ['Source', 'Paper plan, solved again, or our reconstruction with the same method']];

export class SegmentTable {
  constructor(host, D, bus) {
    Object.assign(this, { D, bus, on: false, key: '', rows: [], cur: -1 }); this.count = el('span'); this.box = el('div.segtab', { hidden: true }, el('div.segtab-bar', this.count, el('span.faint.wide', 'Smallest margins in each dwell, planned offline. Click a row to go there.'), el('span.grow'), el('button.btn.sm-btn', { type: 'button', title: 'Download the rows of this table', onclick: () => this.save() }, 'Download CSV')), this.scroll = el('div.segtab-scroll', { tabindex: 0, role: 'region', 'aria-label': 'Dwells in the time window' })); host.append(this.box);
  }
  place(on, top) { this.on = on; this.box.hidden = !on; this.box.style.top = `${top}px`; this.key = ''; }
  data(sel) {
    const { D } = this, S = D.sat[sel.sat], [a, b] = sel.window, sw = D.att.switches(sel.sat); return S.segments.filter(s => s.t1 > a && s.t0 < b).map(s => { const z = D.att.segmentSeries(sel.sat, s.i), p = D.att.panelOf(sel.sat, s); let I = Infinity; for (const v of z.I) if (v < I) I = v; const q = D.att.quatAt(s, s.t0), q1 = D.att.quatAt(s, s.t1); return { s, p, q, q1, e: s.mode ? qToEuler(q) : s.sigma, e1: s.mode ? qToEuler(q1) : s.sigma, I, turn: s.i ? sw[s.i - 1] : null, paper: s.t0 >= S.paperCycle.t0 && s.t0 < S.paperCycle.t1 }; });
  }
  update(sel) {
    if (!this.on) return; const key = [sel.sat, ...sel.window].join(); if (key !== this.key) { this.key = key; this.sat = sel.sat; this.list = this.data(sel); this.build(); this.cur = -1; }
    if (sel.st.seg !== this.cur) { this.cur = sel.st.seg; this.list.forEach((r, i) => { const on = r.s.i === this.cur, tr = this.rows[i]; tr.classList.toggle('now', on); if (on) tr.setAttribute('aria-current', 'true'); else tr.removeAttribute('aria-current'); }); }
  }
  build() {
    const td = (v, c) => el('td' + (c ? '.' + c : ''), v), m = (v, l = lv(v)) => { return el('td.n', l ? el('i.' + (l === 'critical' ? 'crit' : 'tight'), { title: l }, `${MARK[l]} `) : null, `${num(v)}°`); }, S = this.D.sat[this.sat];
    this.rows = this.list.map(({ s, p, q, e, I, turn, paper }) => el('tr', { onclick: () => this.bus.emit('seek', Math.max(s.t0, this.D.meta.t0)) }, el('th', { scope: 'row', style: `--c:${segColor(s)}` }, el('button', { type: 'button', title: 'Go to the start of this dwell', onkeydown: ev => { if (ev.key === ' ' || ev.key === 'Enter') ev.stopPropagation(); } }, `${this.D.att.label(s)}${s.mode ? ' payload' : ''}`)), td(fmtUTC(s.t0)), td(num((s.t1 - s.t0) / DAY), 'n'), td(s.antenna === 1 ? '+Z' : '−Z'), ...e.map(v => td(num(v), 'n')), td(q.map(v => num(v, 4)).join('  '), 'q'), td(turn ? `${num(turn.angle, 0)}°` : '–', 'n'), m(s.mPhi, powerStatus(s, p)), m(s.mTheta), td(`${num(I, 2)} A`, 'n'), td(s.panel < 0 ? 'Table 5' : p.date), td(paper ? SOURCE.paper : SOURCE.ours)));
    this.scroll.replaceChildren(el('table', el('caption', `Dwells of ${S.name}, ${fmtUTC(this.list[0]?.s.t0 ?? 0)} to ${fmtUTC(this.list.at(-1)?.s.t1 ?? 0)} UTC`), el('thead', el('tr', null, HEAD.map(([h, t]) => el('th', { scope: 'col', title: t || null }, h)))), el('tbody', null, this.rows))); this.count.textContent = `${this.rows.length} ${this.rows.length === 1 ? 'dwell' : 'dwells'} in this window`;
  }
  csv() {
    const S = this.D.sat[this.sat], iso = t => new Date(Math.round(t / 1000) * 1000).toISOString().replace('.000Z', 'Z'), f = (v, d) => Number(v).toFixed(d), head = 'spacecraft,start_utc,end_utc,days,mode,dwell,antenna,sz_deg,sy_deg,sx_deg,qx,qy,qz,qw,end_sz_deg,end_sy_deg,end_sx_deg,end_qx,end_qy,end_qz,end_qw,turn_into_dwell_deg,min_power_margin_deg,min_power_margin_utc,min_antenna_margin_deg,min_antenna_margin_utc,lowest_current_A,current_needed_A,panel_state,plan'.split(',');
    const rows = this.list.map(({ s, p, q, q1, e, e1, I, turn, paper }) => [S.name, iso(s.t0), iso(s.t1), f((s.t1 - s.t0) / DAY, 4), s.mode ? 'payload' : 'safety', this.D.att.plain(s), s.antenna === 1 ? '+Z' : '-Z', ...e.map(v => f(v, 4)), ...q.map(v => f(v, 7)), ...e1.map(v => f(v, 4)), ...q1.map(v => f(v, 7)), turn ? f(turn.angle, 2) : '', f(s.mPhi, 3), iso(s.tPhi), f(s.mTheta, 3), iso(s.tTheta), f(I, 4), S.Imin, s.panel < 0 ? 'Table 5' : p.date, paper ? 'paper plan (solved again)' : 'our reconstruction']);
    return ['# Planned offline, not telemetry. Attitude: body to ICRF, Euler angles Z-Y-X, quaternion x y z w. Payload mode changes attitude between start and end.', head.join(','), ...rows.map(r => r.join(','))].join('\n') + '\n';
  }
  save() { const u = URL.createObjectURL(new Blob([this.csv()], { type: 'text/csv' })), d = t => fmtUTC(t).slice(0, 10), a = el('a', { href: u, download: `${this.D.sat[this.sat].name}_dwells_${d(this.list[0].s.t0)}_${d(this.list.at(-1).s.t1)}.csv` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
}
