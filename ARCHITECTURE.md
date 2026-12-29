# FluidForge Architecture & Mathematical Specification

## 1. Multi-Domain Co-Simulation Kernel (`@fluidforge/physics`)

FluidForge executes a deterministic, tightly coupled multi-domain simulation step with configurable base step $\Delta t$ (default $2\text{ ms}$) and adaptive internal sub-stepping for stiff pneumatic/hydraulic chambers and electrical transient elements:

1. **External & Interactive Inputs**: Apply user clicks (pushbuttons, detent switches, manual valve overrides), external I/O bridge overrides, and active fault injections.
2. **Mechanical → Sensor Feedback**: Evaluate cylinder positions against distance rules, reed/magnetic/inductive/capacitive/optical proximity switches, roller limit switches, and pressure/vacuum/flow switches.
3. **Digital Logic & PLC / GRAFCET Scan**:
   - Evaluate IEC 60617-12 / LOGO! gates, flip-flops, timers (`TON`/`TOF`/`TP`), and counters (`CTU`/`CTD`).
   - Execute IEC 61131-3 PLC programs (Structured Text VM and Ladder Diagram rungs).
   - Execute IEC 60848 GRAFCET evolution rules (synchronization, selection, transient steps, edge detection `RE`/`FE`, time qualifiers `t1/X/t2`, partial GRAFCETs, compulsory forcing commands `Gxx {INIT | * | {} | s1,s2}`, continuous/conditional/stored actions, and GRAFCET-PLC I/O).
4. **Electrical Modified Nodal Analysis (MNA)**:
   - Construct the nodal conductance matrix $G$, voltage-source incidence matrix $B$, and right-hand-side vector $[I; V]$:
     $$\begin{bmatrix} G & B \\ B^T & 0 \end{bmatrix} \begin{bmatrix} v \\ j \end{bmatrix} = \begin{bmatrix} i_s \\ e_s \end{bmatrix}$$
   - Solve with Gaussian elimination with partial pivoting (and Newton-Raphson iterations for nonlinear diodes, LEDs, Zener diodes, and active switching).
   - Companion models (Backward Euler) integrate capacitors ($G_C = C/\Delta t$, $I_{eq} = G_C v_{prev}$) and inductors ($G_L = \Delta t / L$, $I_{eq} = i_{prev}$).
   - Detect short-circuit currents, trip fuses, update relays (with coil pull-in threshold $v_{\min}$, `onDelayTime`, `offDelayTime`), solenoids, DC/AC rotating motor back-EMF & angular velocity, lamps, buzzers, and continuous PID controllers.
5. **Electromechanical & Valve Spool Dynamics**:
   - Compute net spool force from left/right solenoid force, pneumatic/hydraulic pilot pressures, manual override, and return spring force; update discrete or proportional spool position with switching delay (`onDelay` / `offDelay`).
6. **Compressible Pneumatics Solver (ISO 6358)**:
   - Orifice mass/volume flow between chamber pressures $p_1 \ge p_2$ using sonic conductance $C$ (derived from nominal flow $q_{NN}$ at $p_1 = 6\text{ bar abs}$, $\Delta p = 1\text{ bar}$) and critical pressure ratio $b \approx 0.528$:
     $$q_n = \begin{cases} C \cdot p_1 \sqrt{\frac{T_0}{T}} & \text{if } \frac{p_2}{p_1} \le b \text{ (choked)} \\ C \cdot p_1 \sqrt{\frac{T_0}{T}} \sqrt{1 - \left(\frac{p_2/p_1 - b}{1 - b}\right)^2} & \text{if } \frac{p_2}{p_1} > b \text{ (subsonic)} \end{cases}$$
   - Chamber pressure evolution via ideal-gas mass conservation:
     $$\frac{dp}{dt} = \frac{\kappa}{V(x)}\left(p_0 q_{n,\text{net}} \frac{T}{T_0} - p \frac{dV}{dt}\right)$$
   - Iterative nodal pressure equilibration handles manifolds, T-junctions, throttle-check valves, shuttle (OR), two-pressure (AND), quick-exhaust, pressure regulators, relief/sequence valves, and Venturi vacuum generators.
7. **Weakly Compressible Hydraulics Solver**:
   - Orifice flow combining laminar Poiseuille and turbulent orifice regimes:
     $$Q = C_d A \sqrt{\frac{2 |\Delta p|}{\rho}} \operatorname{sgn}(\Delta p)$$
     with smooth low-$\Delta p$ linearization governed by kinematic viscosity $\nu$ to ensure numerical stability.
   - Chamber compressibility via effective bulk modulus $\beta$:
     $$\frac{dp}{dt} = \frac{\beta}{V(x)}\left(Q_{\text{net}} - \frac{dV}{dt}\right)$$
8. **Actuator Mechanics**:
   - Force balance for linear cylinders:
     $$m \ddot{x} = p_A A_p - p_B A_r - p_{\text{atm}}(A_p - A_r) - F_{\text{spring}}(x) - F_{\text{friction}}(\dot{x}) - F_{\text{ext}}(x) - m g \sin\alpha - F_{\text{cushion}}(x, \dot{x})$$
   - Includes Stribeck static/dynamic friction, viscous damping, end-position cushioning, hard-stop clamping with momentum absorption, and rotary motor / semi-rotary vane angular dynamics.
9. **Instrumentation & Recording**:
   - Record oscilloscope waveforms, state diagram series, and displacement-step transitions; publish updates to the optional external WebSocket/JSON-RPC I/O bridge.

## 2. Clean-Room `.circ` / `.fsprj` Compatibility (`@fluidforge/formats`)

FluidForge provides a clean-room parser, semantic mapper, and exporter for gzip-compressed `fluidtools2`–`fluidtools8` XML circuit files and `.fsprj` project archives:
- Pure-TypeScript XML DOM parser + Web/Node `CompressionStream`/`DecompressionStream` gzip codec (zero native or external dependencies).
- Decodes little-endian IEEE 754 double-precision hex geometry (`<line>` as 4 doubles `x1, x2, y1, y2`, `<polyline>` as interleaved coordinates) into embedded fallback vector symbols whenever a custom symbol is encountered.
- Maps semantic `object-ref` identifiers (`Pneu.*`, `Hyd.*`, `ET.*`, `Digital.*`, `Grafcet.*`, `Mech.*`), parameters, `<group>` assemblies, `<connect>` topology, `<link-props>` solenoid/relay/distance-rule linkages, and GRAFCET steps/transitions/actions directly into live FluidForge simulation models.

## 3. Clean-Room Licensing Policy

All source code, vector symbols, example circuits, documentation, and tests in this repository are original work licensed strictly under **GNU AGPL v3.0 only (`AGPL-3.0-only`)**.
