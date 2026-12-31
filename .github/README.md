# DRO-A and DRO-B: attitude history of two spacecraft with bent solar wings

**Open the page: <https://exoplanet5.github.io/droab-attitude/>**

[![The page: attitudes along the orbit, the spacecraft with its bent wings, and the attitude history of DRO-A over 17 months](preview.jpg)](https://exoplanet5.github.io/droab-attitude/)

The upper stage that launched DRO-A and DRO-B in March 2024 failed, and the solar wings of both spacecraft were bent and lost
their drives. The wings cannot be steered, so each spacecraft turns its whole body. This page shows how: the orbit in
cislunar space, a 3D model of each spacecraft with its wings as they changed, and the attitude control history from
2024-08-28 to 2026-01-31.

It follows the method of

> Z. Wang et al., *Multi-constraint attitude planning and feasibility analysis for cislunar spacecraft with fixed solar panels*,
> Advances in Space Research 79 (2027) 2384–2408, [doi 10.1016/j.asr.2026.10.080](https://doi.org/10.1016/j.asr.2026.10.080)

This is an independent project. It is not connected with the authors or the mission team.

## What is measured and what is not

| | source |
|---|---|
| Panel states: direction and peak current of the equivalent panel on 19 dates; power during two turns | flight data, printed in the paper |
| Attitudes in two cycles: DRO-A 2025-01-30 to 02-28, DRO-B 2025-07-20 to 08-09 | the paper's offline plan, solved again here |
| All other attitudes | our reconstruction with the same method on the tracked orbits. It shows what the method gives, not what was flown |
| Shape of the wings on each date | a model: the smallest motion from Fig 15 of the paper that fits the flight data |

## How they cope

- **Bent wings.** The two wings count as one flat panel with a direction and a peak current. They can move in a maneuver, so
  both values are measured again and a new plan is made.
- **Cislunar orbit.** Seen from the spacecraft, the angle between the Sun and the Earth swings from 180° to 0° and back once per cycle: about 29 days for
  DRO-A, 20 for DRO-B. Four attitudes, each fixed to the stars for days, cover it. Two opposite antennas take turns.
- **Energy.** Each attitude must give the minimum current from sunlight alone, 13 A on DRO-A and 8 A on DRO-B. The battery helps
  during the turns.
- **Payload mode.** For a limited time one axis follows a target: DRO-A points an antenna at the Earth for three days, DRO-B a camera at the
  Moon for half a day.

The tightest periods by the flight table:

| | dates of the states | spare current | the Sun must stay within |
|---|---|---|---|
| DRO-A | 2025-07-07 to 2025-11-20 | 0.16 A above 13 A | 9.0° of the panel normal |
| DRO-B | 2025-06-25 to 2025-07-31 | 0.14 A above 8 A | 10.7° |

The dates are those on which a panel state was identified. A state may have begun earlier.

## Agreement with the paper, and open questions

The smallest margins of the final plans agree with the printed values to 0.01°: 28.24° and 20.36° for DRO-A, 32.28° and 21.01° for DRO-B (power angle,
antenna angle). The paper does not print the length of a cycle; we read it from the figures, and for DRO-B chose the value inside the reading error that fits
the printed margins.

- The state vector printed for DRO-A does not fit its printed date, 2025-01-30 14:00 UTC. Dated 2025-01-18 00:00 UTC it gives the curve of
  Fig 16, so the page uses that date. It then matches the object catalogued as DRO-B. We do not know why.
- The state vector printed for DRO-B gives the curve of Fig 19 but lies about 810,000 km from the tracked DRO-B on that day. This is not resolved.
- The DRO-B cycle is planned with a panel state of 9.89 A. The flight table gives 8.14 A and then 8.31 A for those days.
- Eclipses are not part of the paper's model or of this one. The page marks the five that occur on these orbits.

The **About** button on the page has the full list and explains every symbol.

## Using the page

`index.html` is one file with no network requests. It needs WebGL 2 and also opens from a local copy. Space plays, the arrow keys step by one hour,
`[` and `]` go to the previous and next attitude change, `L` goes to the lowest margin, `A` and `B` choose the spacecraft, `D` shows or hides the data panel. The address keeps the view, for example
[DRO-A in August 2025](https://exoplanet5.github.io/droab-attitude/#sat=A&t=2025-08-15T00:00Z&w=low). It was tested in Chrome, with phone sizes emulated,
and not in Safari or on a real phone.

## Building

| path | holds |
|---|---|
| `index.html` | the page |
| `page/src/js`, `page/src/css`, `page/src/style.css`, `page/src/index.template.html` | its source |
| `page/src/data/bundle.json` | all data of the page: orbits, attitudes, panel states, margins, geometry |
| `page/src/assets`, `page/src/vendor` | maps, stars, three.js |
| `page/build.mjs` | puts everything into `index.html` |

```sh
npm install esbuild
DROAB_ESBUILD="$PWD/node_modules/esbuild/lib/main.js" node page/build.mjs
```

The planning code, the tests and the source data are not in this repository.

## Sources and license

The code, the text and the results of this project are under the MIT License (`LICENSE`).

- Method, panel states and slew power: the paper above. The paper itself and its figures are not included.
- Tracked orbits: daily solutions by Bill Gray ([Project Pluto](https://www.projectpluto.com)). DRO-B from May to September 2025 is our own fit to these and to element sets of [Space-Track.org](https://www.space-track.org) (US Space Force), which are not included;
  after 2025-12-09 it is extrapolated.
- Moon and Sun: JPL DE440s.
- Third-party parts keep their own terms: three.js r170 (MIT), star data (ESA Hipparcos; d3-celestial, BSD 3-clause), Earth maps (NASA), Moon map (LROC WAC mosaic). See
  `page/src/assets/SOURCES.md`.

Illustration: Mickey
