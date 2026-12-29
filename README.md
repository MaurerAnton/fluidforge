# FluidForge

[![CI](https://github.com/MaurerAnton/fluidforge/actions/workflows/ci.yml/badge.svg)](https://github.com/MaurerAnton/fluidforge/actions/workflows/ci.yml)
[![Desktop Builds](https://github.com/MaurerAnton/fluidforge/actions/workflows/desktop-build.yml/badge.svg)](https://github.com/MaurerAnton/fluidforge/actions/workflows/desktop-build.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-blue.svg)](LICENSE)

**FluidForge** is a 100% free and open-source, cross-platform multi-domain CAD schematic editor and real-time engineering simulator for **Pneumatics, Vacuum, Hydraulics, Proportional Fluid Power, Electrics & Electronics, Digital Logic, GRAFCET (IEC 60848), and PLC (IEC 61131-3 Structured Text & Ladder Diagram)**.

Designed from the ground up as a modern, standards-compliant FOSS alternative to proprietary automation and fluid-power simulation suites, FluidForge runs natively in the browser, as a cross-platform desktop application (Linux, Windows, macOS), and as a headless CLI for automated testing and batch engineering documentation.

## Feature Matrix

| Domain / Capability | Implemented Features |
| :--- | :--- |
| **Pneumatics & Vacuum** | Compressible ideal-gas chamber pressure solver, ISO 6358 subsonic/choked orifice flow ($C, b, q_{NN}$), air supply, FRL service unit, start-up valve, silencer, accumulators, manifolds, configurable 2/2, 3/2, 4/2, 4/3, 5/2, 5/3 directional valves (manual, mechanical, pneumatic pilot, solenoid, proportional, spring return, closed/exhaust/pressure/tandem/float centers), MPYE proportional 5/3 valve, throttle, throttle-check, check, pilot-to-open check, shuttle (OR), two-pressure (AND), quick-exhaust, pressure regulator/relief/sequence, time-delay, pneumatic counter, two-hand start block, TAA/TAB step sequencers, single/double-acting/rodless/tandem/multiposition cylinders (bore, rod, stroke, mass, load, inclination, Stribeck friction, end-position cushioning, force profile, distance rules), fluidic muscle, rotary motor, semi-rotary vane drive, Venturi vacuum generator, suction cup, vacuum/pressure/flow gauges & sensors |
| **Hydraulics & Proportional** | Weakly compressible hydraulic fluid solver (bulk modulus $\beta$, temperature-dependent viscosity $\nu$, laminar/turbulent flow transition), fixed & variable displacement pumps, tank/reservoir, pressure relief/reducing/sequence/counterbalance valves, 2/2, 3/2, 4/2, 4/3 & proportional directional valves, pressure-compensated flow control, pilot check, hydraulic cylinders & motors, hydro-pneumatic accumulators |
| **Electrics & Control** | Real Modified Nodal Analysis (MNA) linear/nonlinear solver, 24V/0V/variable DC & AC/waveform generators (sine, square, triangle, ramp, pulse), resistors, potentiometers, capacitors, inductors, diodes, Zener, LEDs, switches (NO/NC/CO, pushbutton, detent, emergency mushroom stop, roller limit, reed/magnetic, inductive, capacitive, optical, pressure — IEC & NEMA), relays, TON/TOF/wiping/counter/latching/PNOZ safety relays, valve & proportional solenoids, lamps, blinking indicators, buzzers, DC & AC rotating motors, continuous **PID controller**, comparator, signal converter, fuses, voltmeters, ammeters, stopwatch, short-circuit detection |
| **Digital Logic** | IEC 60617-12 & LOGO!-compatible blocks: HI/LO, AND, AND-edge, OR, NOT, NAND, NOR, XOR, XNOR, SR/RS/D/JK/T flip-flops, impulse & wiping relays, TON/TOF/retentive-TON timers, up/down counters, symmetric & asynchronous pulse/clock generators, time switch, comparator, 7-segment display, electric ↔ digital I/O bridges |
| **GRAFCET (IEC/DIN EN 60848)** | Complete `GrafEdit`, `GrafView` (Observation), and `GrafControl` (Control) modes; initial/normal/enclosing/macro steps; transitions with boolean, rising/falling edge (`RE`/`FE`/`↑`/`↓`), time-delay/time-limit (`t1/X/t2`, `0.5s/X8`), and numeric expressions; continuous, conditional, stored-on-activation, stored-on-deactivation, and transition actions; partial GRAFCETs; compulsory forcing commands (`Gxx {INIT}`, `Gxx {*}`, `Gxx {}`, `Gxx {1,2}`); AND/OR divergence & convergence; GRAFCET-PLC (`8I8Q`, `16I16Q`, configurable); live monitoring assertions |
| **PLC (IEC 61131-3)** | Built-in **Structured Text (ST)** compiler & VM (`IF/ELSIF/ELSE`, `CASE`, `FOR/WHILE`, `TON/TOF/TP`, `CTU/CTD`, `R_TRIG/F_TRIG`, `SR/RS`) and **Ladder Diagram (LD)** engine coupled directly to schematic I/O |
| **Instrumentation & Diagrams** | Multi-channel **Oscilloscope** (timebase, trigger, cursors, zoom), live **State Diagrams**, **Displacement-Step (Functional) Diagrams**, virtual measuring probes, CSV/JSON trace export |
| **Failure Simulation & Diagnosis** | Configurable failure models (open/short coil, stuck spool, clogged throttle, internal/external leakage, wire break, stuck sensor, blown fuse, pressure loss) + hidden-fault student diagnosis & repair mode |
| **CAD, Reports & Interop** | HiDPI Canvas2D editor, orthogonal Manhattan auto-router with line jumps, ISO A4–A0 drawing frames with customizable title blocks & current-path zones, layers, undo/redo, ERC/DRC drawing checker, relay contact-image cross-references, BOM/Parts List, Terminal Strip & Cable Lists (CSV/HTML/JSON/Markdown), clean-room **FluidSIM `.circ` / `.fsprj` importer & exporter** (`fluidtools2`–`fluidtools8`), **DXF** import/export, **SVG** & vector **PDF** export, external WebSocket/JSON-RPC virtual I/O bridge |

## Architecture

FluidForge is structured as an ESM TypeScript monorepo requiring **Node.js 24+** with minimal dependencies:

- `packages/core` (`@fluidforge/core`) — Data model, 135+ component registry, ERC/DRC checker, undo/redo history, orthogonal router, cross-references, and BOM/terminal/cable report generators.
- `packages/symbols` (`@fluidforge/symbols`) — Procedural ISO 1219-1, IEC 60617, IEC 60617-12, and IEC 60848 vector symbol renderer for Canvas2D and SVG with live physical animations.
- `packages/physics` (`@fluidforge/physics`) — Multi-domain co-simulation engine (Pneumatics, Hydraulics, Electrical MNA, Digital, GRAFCET IEC 60848, PLC IEC 61131-3 ST & Ladder, Fault Injection, State/Oscilloscope Recorder, External I/O Bridge).
- `packages/formats` (`@fluidforge/formats`) — Clean-room `.circ`/`.fsprj` importer & exporter, DXF R12/R2000 importer & exporter, SVG & pure-TypeScript vector PDF 1.4 exporters, and tabular report exporters.
- `packages/examples` (`@fluidforge/examples`) — 16+ original AGPL-3.0-only example circuits and didactic tutorials spanning every engineering domain.
- `packages/cli` (`@fluidforge/cli`) — Headless CLI for batch simulation, ERC validation, `.circ`/`.fsprj` conversion, and automated report/vector exports.
- `packages/ui` (`@fluidforge/ui`) — Interactive browser/desktop CAD & simulation frontend.
- `apps/desktop` — Cross-platform Electron desktop shell (packaged automatically in GitHub Actions CI for Linux, Windows, and macOS).

See [ARCHITECTURE.md](ARCHITECTURE.md) for mathematical equations, solver algorithms, and file format specifications.

## Quick Start

```bash
# Install workspace dependencies
npm install

# Run full automated test suite (Node 24 native TypeScript)
npm test

# Strict TypeScript type-check across all packages
npm run typecheck

# Run the headless CLI
npm run cli -- --help
npm run cli -- examples
npm run cli -- simulate --example electropneumatic-latch --duration 3.0 --csv trace.csv

# Start local web development server (optional; production bundles are built in CI)
npm run dev:web
```

## License

FluidForge is free software licensed strictly under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**. See [LICENSE](LICENSE) for the full license text.
