# Page modules: contract and data

One page, one clock, one selection. `app.js` owns both and calls the modules. A module draws and sends wishes over the bus. It never keeps its own time.

    src/export_page.py   data/*.json, orbits.npz  ->  page/src/data/bundle.json
    page/build.mjs       page/src  ->  index.html (one file, opens from file://)
    page/check.mjs       tests and screenshots (headless Chrome)

## Work on one module without disturbing the others

Each module has one JS file, one CSS file and, if wanted, one check file:

| module | JS (exports) | CSS | host element | tool slot |
|---|---|---|---|---|
| stage | `stage.js` (`OrbitStage`) | `css/stage.css` | `#stage` | in the pane |
| attview | `attview.js` (`AttitudeStage`) | `css/attview.css` | `#att` | in the pane |
| card | `card.js` (`StateCard`) | `css/card.css` | `#card` (over the top right corner of `#att`, as tall as its content; width `--cw`; `data-card="off"` on the root hides it) | |
| lanes | `lanes.js` (`HistoryLanes`) | `css/lanes.css` | `#tab-history` | `#tools-history` |
| panels | `panels.js` (`PanelStates`, `Strategy`, `SlewPower`) | `css/panels.css` | `#tab-panels`, `#tab-strategy`, `#tab-slew` | `#tools-panels`, `#tools-strategy`, `#tools-slew` |

The tool slots lie in the tab row, left of the time controls: about 330 px at 1440, 200 px at 1280, 120 px at 1101, 810 px at 1920; anything wider is cut. They are hidden from 1100 to 861 px and move under the tabs below that. Replace the re-export in `<module>.js` with the real class. Leave `stubs/` alone: builds with `--modules` use the placeholders for every module that is not named.

    node page/build.mjs --modules lanes                       # my module, the rest placeholders -> work/build/lanes.html
    node page/check.mjs --modules lanes                       # build that, then test it (also page/checks/lanes.mjs)
    node page/check.mjs --modules lanes --shot out.png --hash "sat=B&w=low" --size 1440x900 --clip "#lower"
    node page/check.mjs --shot out.png --hash "t=2025-02-26T00:00Z&sat=A" --keys "] ]" --eval "__droab.sel.st.phi" --play 1500 --dpr 2
    node page/build.mjs                                       # everything -> index.html

`page/checks/integration.mjs` tests the page as one thing (needs every module): the same numbers and status words on card, lanes, stages and clock at about 70 times per spacecraft, links, window sizes, frame time in playback, touch.
`page/checks/regressions.mjs` holds one check for every fault that a review found once. Add to it when you fix something.
`page/checks/<module>.mjs`: `export default async ({ page, check, open, close, load, ROOT, SHOTS }) => { check(ok, 'name', detail) }`. `page` is a Playwright page at 1440x900, `open(hash, '390x844', { mobile: true })` opens another one, `load('history_A.json')` reads from `data/`.
`data.js`, `ephem.js`, `attitude.js`, `astro.js` have no DOM at load time, so Node can import them: `loadBundle(readFileSync('page/src/data/bundle.json', 'utf8'))`.
In the page `window.__droab` holds `{ D, bus, clock, sel, mods, seek, setSat, setFrame, setTab, setWindow, pickWindow }`.

## Class contract

    new X(host, D, bus)      build DOM inside host; host is position: relative
    update(sel)              selection, time or window changed (up to 60 times a second in playback); keep it cheap, cache by sel.sat / sel.window
    resize()                 the host changed size; update(sel) follows
    setActive(bool)          tab shown or hidden; update and frame are not called while hidden; resize() and update(sel) follow on showing
    frame(now, dt)           optional, every animation frame while active (camera damping, own animations); draw only when something changed

An exception in a module is logged once, the module is stopped and the page goes on.

### sel
| field | |
|---|---|
| `sat` | `'A'` or `'B'` |
| `frame` | `'se'`, `'eci'`, `'em'`; `F` is the frame matrix at `t` (below) |
| `tab` | `'history'`, `'panels'`, `'strategy'`, `'slew'` |
| `t` | UTC in ms since 1970; all times on the page have this unit |
| `st` | `D.att.stateAt(sat, t)` |
| `other` | `{ sat, name, r (ICRF km), source }` of the other spacecraft |
| `window`, `windowKey` | `[t0, t1]`; `'paper'`, `'low'`, `'all'` or `null` |
| `playing`, `rate` | rate in simulated hours per second |
| `show.q` | the attitude to draw. In playback it turns from dwell to dwell in 0.8 s, otherwise it equals `st.q`. Use it for the live body; use `st` for numbers |
| `show.turning` | `null` or `{ f 0..1, angle, kind }` during such a turn |
| `show.wing` | `{ from, to, f }`: `sc.setWingBlend(from, to, f)` |

`sel` is the same object in every call. Copy what you want to compare.

### Bus
In: `emit('seek', t)`, `('window', [t0, t1], key?)`, `('pickWindow', 'paper'|'low'|'all')`, `('sat', 'A'|'B')`, `('frame', key)`, `('tab', name)`, `('play', true|false|undefined)`, `('redraw')` (ask for one more update), `('toast', text)`. The app clamps times and windows. The strategy tab emits `'step'` (0..5), which the app keeps in the link. Modules may use names of their own; `on(name, fn)` returns a function that stops listening.

## D
| | |
|---|---|
| `D.meta` | `t0, t1` (whole period), `step_s, n` (1 h grid), `theta_max`, `source_text` (orbit source name to a sentence), `interpolation_error_km` |
| `D.eph`, `D.att` | services, below |
| `D.sat.A`, `D.sat.B` | see next table |
| `D.geometry` | for `buildSpacecraft(D.geometry, sat, ...)` in `spacecraft.js` |
| `D.regions` | `analytic['lunar' / '3:2']` (`F_G`, `F_SGO_polygons`, `tip`, `thresholds`, `k_theta`, `k_phi`), `maps.A / .B` (`phi_max[]`, `alpha_hat[]`, `kind`, `solved.at(row, col)`, `power.at(row, col)`, `ttc.at(row, col)` in deg or null; rows alpha_hat, columns phi_max; `paper_region`, `paper_points`), `observed.A / .B` (margins per state on the paper cycle) |
| `D.cases` | Fig 26: `cases[]` = `case1`, `case2` (phi_max 3.5 deg as drawn), `case2_label` (3 deg as printed), with `series { t_days, phi, theta, I, antenna, seg }` |
| `D.slewPower.A / .B` | Fig C.27: `t_min[]`, `panel_W[]`, `battery_W[]`, `load_W[]`, `sum_W[]`, `start`, `end`, `table` (Table C.11). Flight telemetry |
| `D.paper` | Tables 1, 3, 6, 7, 8 and `inconsistencies[]` |
| `D.about` | `facts[]` with status and source keys, `sources{}`, `scale` (m per H_e) |
| `D.assets` | `earth`, `night`, `moon` (img elements, equirectangular, longitude 0 in the middle), `hip` (`{ n, stars }`, packed), `ref` (`{ lines, names }`) as in change6 `c3d/js/scene.js` |

### D.sat[X]
`name`, `key`, `other`, `object`, `Imin` (A), `notes` (the caveats of the history file), `stats`, `eph.sample(t)`, `eph.path(frame, a, b, step)`

- `segments[]`: `{ i, t0, t1, mode 0 safety | 1 payload, dwell 0..3 | null, antenna 1 (+Z) | 2 (-Z), panel (index, -1 = Table 5 state), q, sigma [sz, sy, sx], span, source, mPhi, tPhi, mTheta, tTheta, phiPeak, thetaPeak, Imin, continued, shade 0|1 }`. Margins include both exact ends. In payload mode `q` is a list of quaternions at the times `qt`; use `D.att.quatAt(seg, t)`. Colour: `segColor(seg)` in `util.js`, always with `D.att.label(seg)`.
- `panelStates[]`: `{ index, date, t, end, eta, n, nUnit, phi_max, alpha_hat, headroom_A, headroom_pct, maneuver_s, level, dist_to_boundary_deg, region_kind, in_FSGO, wing, splay_deg, splay_range, bend_deg { pY, mY } }`. `paperPanel`: the state used in the paper cycle (index -1). `wing` is the index for `setWingState`. Splay and bend are model values.
- `slews[]`, `spans[]`, `plan = { segments, slews, spans }`; for switches use `D.att.switches`.
- `lowMargin[]`: `{ t0, t1, level 'critical'|'tight', reason, source, values { headroom_pct_min, power_deg_min, ttc_deg_min, ..._t, I_min_A, spare_A_min }, t0_basis, t1_basis, share, paper_cycle_overlap? }`. `headroomWindows[]`: current headroom only. `lowMarginByConstraint[]`: one list per limit.
- `eclipses[]`: `{ t0, t1, body, hours, max_hidden_fraction, I_lowest_A, orbit_source }`. Not in the plan.
- `orbit`: `sources[]`, `breaks[] { t, jump_km, kind }`, `seams[]`, `extrapolation_start`, `extrapolated`, `note`.
- `paperCycle`: `t0, t1, T_days, panel, alpha`, `sgo` (`t_hat[]` ideal times, `windows[[a, b]]`, `pareto[] { t_days, power, ttc, front 0|1, pick }`, `t_switch[]`, `q[]`, `sigma[]`, `antenna[]`, `margins`, `margins_exact_ends`, `segment_margins`), `sqp` (the final plan, same fields), `ms_sqp`, `payload { t0, t1, target 'earth'|'moon', axis_body, gamma_deg, margins }`, `slews`, `slews_sgo`, `comparison[] { quantity, paper, ours, difference, unit, note }`, `figure_check[]`, `with_flight_state` (DRO-B only). All switch times are UTC ms; `pareto.t_days` and the digitised curves are days since `t0`.
- `digitised`: `alpha`, `stars[]`, `sgo / sqp / payload .phi / .theta / .I`, each `{ t_days[], v[] }`, `pareto[]`, `pareto_stars[]`, `figures` (names for the source note).

### D.att (attitude.js)
- `stateAt(sat, t)`:
  - dwell: `seg, segment, mode 'safety'|'payload', dwell, label 'σ₁'|'σ₁′'|'γₚ' (the dash marks a new plan that goes on with the dwell of the same number), plain 'sigma-1'|'gamma-p', q, sigma, M, antenna, antennaName, target null|'earth'|'moon', dwellStart, dwellEnd, prevSwitch, nextSwitch, cycle { t0, t1, kind, whole }, cycleDay, cycleLength, inPaperCycle, reconstructed`
  - angles (deg): `phi, theta, theta1 (from +Z), alpha, alphaHat, psi (payload axis to its target), phiMax, thetaMax, marginPhi, marginTheta, marginPhiPct, marginThetaPct`
  - power: `I, eta, Imin, headroomA, headroomPct (eta over I_min), spareA (I over I_min)`
  - state in force: `panelIndex, panel, wing, flight` (flight-table state of that day), `flightDiffers` (true in the DRO-B paper cycle), `flightPhi, flightI` (the same attitude with the panels measured in flight), `powerLevel` and `linkLevel` (one status per limit: power is the worse of current and angle), `low` (window of the history file or null, on whole hours), `level 'critical'|'tight'|null` (status of this moment: the worst of flight state, power angle and antenna angle), `eclipse`
  - vectors, ICRF: `rSat, vSat, rMoon, rSun` (km, geocentric), units `toEarth, toSun, toMoon, nICRF, antennaICRF, payloadICRF`; body frame `n, payloadBody`; `rangeEarth, rangeMoon, rangeSun`
  - Sun-Earth rotating frame (deg, 0..360, Sun near 180): `lonEarth, latEarth, lonAntenna, latAntenna, lonNormal, latNormal, lonSun`
  - orbit: `orbitSource, sourceText, breakBefore`
- `series(sat)`: typed arrays on the 1 h grid, `t`, `n` and `alpha phi theta I phiMax eta antenna mode seg panelIndex lonEarth latEarth lonAntenna latAntenna lonNormal latNormal lonSun sz sy sx flightPhiMax flightEta flightI`. Cached.
- `segmentSeries(sat, k)`: the same names inside dwell k with both exact ends. Draw curves from these, one dwell at a time, so no line crosses a switch. Longitudes and sz, sx wrap; lift the pen at a wrap.
- `planSeries(sat, plan)`: `t, day, seg, alpha, phi, theta, I` for any plan of the paper cycle (`paperCycle.sgo`, `paperCycle.sqp`).
- `switches(sat)`: `{ t, i, angle, kind 'switch'|'payload'|'seam', reason, from, to, antennaFrom, antennaTo, axis (ICRF) }`; `cycles(sat)`, `cycleAt(sat, t)`; `minMargins(sat, t0, t1)`: `{ power, ttc, current }`, each `{ value, t }`.
- `segIndex, flightIndex, panelOf, quatAt, label, plain`.

### D.eph (ephem.js)
- `sampleSat(sat, t, out?)`: `{ rv, source, arc, breakBefore }`; `moon(t)`, `sun(t)`: `[x, y, z, vx, vy, vz]`, geocentric ICRF, km, km/s.
- `path(body 'A'|'B'|'moon', frameKey, a, b, stepMs)`: list of pieces `{ t, xyz (frame km), arc }`. A new piece starts at every track break. Never join them.
- `frame(key, t, F?)`: `F.R` rows are the frame axes in ICRF. `se` = the paper's ECSER (x from the Sun to the Earth, so the Sun is on -x; z ecliptic north). `em` also scales positions by `F.s`, so the Moon and L1..L5 stay put; ranges must come from `st`, not from frame coordinates.
- `toFrame(F, r)` for positions, `dirToFrame(F, u)` for directions, `lagrange(t)`: ICRF km for `L1..L5`, `SE-L1`, `SE-L2`.

### astro.js and util.js
- Scene axes: frame `(x, y, z)` is drawn at three.js `(x, z, -y)`: `toScene(v, k)`. Orientation of a body model: `obj.quaternion.set(...bodyToScene(F, q))`. A direction from `dirToFrame` goes through `toScene` too.
- Quaternions `[x, y, z, w]`, body to ICRF: `qRot, qMul, qConj, slerp, qDelta, qToMat, qFromMat, qToEuler`. `angle(a, b)` in deg. `earthRotation(t)` for the globe.
- `COL` (colour roles), `mix`, `SOURCE` (the three names for where a thing comes from), `segColor`, `FONT`, `MARK`, `FRAMES`, `el`, `segmented`, `hiCanvas`, `fmtUTC`, `fmtDate`, `fmtDay`, `num`, `deg`, `km`, `span`, `clamp`, `parseUTC`, `DAY`, `HOUR`. Numbers use a true minus sign (`num`).
- CSS helpers: `.btn`, `.btn.ic`, `.btn.sm-btn`, `.seg`, `.chk`, `.over.tl/.tr/.bl/.br` (overlay corners of a pane), `.halo`, `.muted`, `.faint`, `.tnum`, `.crit`, `.tight`.

## Words and marks, the same everywhere
- Source: `flight data`, `paper plan`, `our reconstruction` (`SOURCE` in util.js). The line under the title bar follows the tab and the clock. Solid dwell blocks are the paper plan, outlined ones our reconstruction.
- Hatching means low margin and nothing else.
- `spare now` is I minus the need, `spare at best` is η minus the need.
- `measured panels` are the flight table of these days; say this instead of "flight state".
- Power has one status, on the angle, on the current, in lanes, card, table and tooltip.

## Lanes
Three canvases: base (curves), top (clock line, crosshair, dots) and ink (all texts). The clock line passes behind the texts. A margin label stands inside its own dwell or is left out; the lowest one of the window and the payload mode may stand beside it on a plate. Pointing lane: every dwell on one turn, axis between 0 and 360 deg, so no band wraps. Current lane: square-root scale on both sides of the need.

## Attitude stage
`dressMaterials(sc)` in spacecraft.js makes the cells readable against the sky (fill from the camera, light lines, capped glint). The Sun stays the key light. The dashed outline is a straight wing. Wing bends are model values and say so. The orbit stage uses the same detailed model in its Follow view, built at the first use.

## Conventions
- phi = angle between R n and the Sun; theta = angle between the antenna in use and the Earth; I = eta cos(phi); phi_max = arccos(I_min / eta); theta_max = 72 deg. Body axes are those of Fig 15.
- A dwell covers `[t0, t1)`. A payload interval also holds its end.
- In the DRO-B paper cycle the plan uses the Table 5 state (`phiMax`, `eta`), while the flight table (`flightPhiMax`, `flightEta`, `lowMargin`) says otherwise. Show both.
- `node page/check.mjs --only numbers` compares phi, theta, I, alpha, the limits, antenna, mode and dwell with `data/history_X.json` at all 12,505 samples of both spacecraft.
