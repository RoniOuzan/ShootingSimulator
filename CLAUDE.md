# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An FRC shooter ballistics simulator. A Java backend simulates projectile trajectories (drag, spin, obstacles, shooter hardware limits) and searches for the best shot. A React frontend configures the simulation, visualizes results, and fits polynomial models that it exports as Java code for the robot.

Two projects; only the packaged app joins them (the backend's jar contains the built frontend):
- `ShootingSimulator-Backend/`: Java 17, Maven (wrapper included), WebSocket server on `ws://localhost:8080`
- `ShootingSimulator-Frontend/`: React 19 + TypeScript + Vite 8 (React Compiler enabled via Babel), Plotly + Recharts

## Commands

Everything is driven from the frontend folder (Windows; the launcher calls `mvnw.cmd`):

```powershell
cd ShootingSimulator-Frontend
npm run app          # the app, same as Start-App.bat: builds what changed, then runs the one jar
npm run dev          # for editing: Vite + a solver that restarts on .java changes, opens the browser
npm run build:phone  # the phone version, into dist-phone/ (npm run dev:phone tries it on port 5174)
npm start            # Vite only (http://localhost:5173)
npm run build        # tsc -b && vite build (this is the type check)
npm run lint         # eslint
```

`Start-App.bat` runs `ShootingSimulator-Frontend/scripts/launch.mjs`, which finds a JDK (JAVA_HOME, PATH, or WPILib's), builds only when the sources' fingerprint differs from `target/built-from.json`, and runs `target/shooting-simulator.jar` (`app/App`). That one program is the solver, the page's server (`PageServer`) and opens the window (`AppWindow`: Chrome, Edge or the default browser). It exits 5 s after the last page disconnects (`IdleWatch`; the wait is for refreshes), and closing the console window stops it too. A second start only opens another window. Never stop other Java programs: the launcher stops only this project's own `SimulatorServer` when an older version left one on port 8080. The page must stay on `http://localhost:5173`, in the app and in dev mode, because localStorage (settings, shots) belongs to that address. `--no-window` starts either mode without the browser. Do not bring back nodemon: it restarts the solver when the console closes, which left it running.

Backend alone:

```powershell
cd ShootingSimulator-Backend
.\mvnw.cmd compile exec:java "-Dexec.mainClass=com.shooting_simulator.SimulatorServer"
```

The pom compiles for Java 17, which the WPILib 2026 installer brings. `mvnw.cmd` uses `JAVA_HOME`, or `java` on PATH if that is unset, so either must point to JDK 17 or newer.

### Backend tests (JUnit 5)

```powershell
cd ShootingSimulator-Backend
.\mvnw.cmd test
.\mvnw.cmd test "-Dtest=ChooserTest"                              # one class
.\mvnw.cmd test "-Dtest=TrajectorySolverPhysicsTest#backspinLiftsTheBall"  # one method
```

- `TrajectorySolverPhysicsTest`: with no drag and no lift, the solver must match the closed-form parabola exactly. Also covers drag, spin, every shape against a simulation with tiny steps, obstacles, hardware limits, and the sign of `radialVelocity` (positive means moving toward the target).
- `ChooserTest`: property checks for both `SimulationType`s, plus **golden values** at FAST resolution. A deliberate change to the physics or the cost function will fail the golden table. Re-check the new numbers and update the table in the same change.
- `HitChanceTest`: compares the chance to score with brute force (every pitch and speed on a fine grid simulated one by one), and checks that OPTIMAL told the shooter's real balance of errors (`pitchPerSpeed`) has the best chance of any shot the shooter can make: plain, near obstacles that cut or split the scoring speeds, with a strict entry angle, and at a vertical target. Also that the shot ignores `angleError`/`velocityError`, that `errorRoom` is the biggest ellipse that scores, that the shot at a vertical target does not jump with distance, that the flywheel limits do not cut the scoring speeds the tolerance is measured from, and that OPTIMAL lands close to the shot FRC 4414's app shows for the same setup.
- `ShootingModelTest`: runs the exported robot code in `robot/` with no simulator. Generated derivatives must match finite differences, and `getPreset` feedforward must match how its setpoints change over time.
- `WillHitTargetTest`: over a grid of pitch/speed errors around each chooser's best shot, whenever the robot's `willHitTarget` says shoot, the simulated shot must hit even with the hardware off by its error margin. Its cases include an obstacle, a vertical target and zero-width tolerances, which broke earlier versions.
- `SurfacePacketTest`: sends a surface request shaped exactly like the Surface tab's (the shooter height arrives as `origin.initialY`) and checks every grid point and cell centre against the simulator run directly. Also that both sweeps reach the end of their range and send `settings` back.
- `QuickShotPacketTest`: the shot the Live simulator and Optimal tabs show while a slider moves (`quickShot`) must be exactly the best shot of the full reply their charts are drawn from.
- `ShotTestPacketTest`: sends a request shaped like the Shot test tab's and checks that the share of fired shots that miss matches `HitChance` (plain, next to an obstacle, vertical target), and that paths, landings and seeds are right.
- `RapidFireTest`: the motors give their data sheet's torque and free speed, the battery and stator limits hold, one ball takes the momentum a hand calculation gives, and a burst is the same as a simulation with tiny time steps. `ShotTestPacketTest` checks that fired bursts miss as often as the average it reports.
- `CalibratorTest`: makes up a shooter (wheel efficiency over hood angle, drag, lift), generates noisy shots from it, and checks the calibration finds those values again. Standing shots must leave lift undetermined; driving shots must pin it down, for a ball's spin and for another shape's lift coefficient.
- `ShooterMechanismTest`: the exported hood/wheel conversion must be the same shot as its `ShootingPreset`, its feedforward must match finite differences (including the efficiency's slope), and its sensor-based `willHitTarget` must agree with the physical one.
- `ShotLoggerTest`: runs the exported `ShotLogger` on `FakeFlywheel`, a made-up robot whose wheel is slowed by every ball and measured with noise: every shot logged once with the right values, none logged when only the setpoint changes. `CalibratorTest` also runs the whole chain, from logged shots to the calibration.
- `SidewaysDrivingTest`: fires the exported code's shots in its own 3D flight (the simulator is a side view) while the robot also drives sideways: they must land where the shot without sideways motion does, and `willHitTarget` may only say shoot when the ball scores.
- `JsonTest`: every request and reply is the same through the browser's `web/Json` as through Gson.
- `AppTest`: when the app stops by itself, and that the page server serves only the page's files.
- `TestFixtures` holds the shared config, mirroring the frontend's `DEFAULT_CONFIG`.

The frontend has no tests.

## Architecture

### Request/response protocol

The frontend holds one WebSocket (`App.tsx`, auto-reconnects every 3 s). Every message in both directions is `{ type, data }` (`json/BasePacket`).

- `SimulatorServer.onMessage` sends each message to a thread pool; `PacketHandler` maps `type` to a `DataPacket` class, Gson-deserializes `data` into it, and calls `packet.handle(replies)`. The handler replies with `replies.send(type, payload)` (`ReplySender`), so it does not know whether it runs on a PC or in a browser.
- Incoming types → reply types:
  - `calculate` (SimulatorPacket) → `results`
  - `quickShot` (QuickShotPacket) → `quickShotResults` (only the best shot: what every tab asks while a slider moves)
  - `optimal` (OptimalPacket) → `optimalResults`
  - `sweep` (SweepPacket) → `sweepResults`
  - `surface` (SurfacePacket) → `surfaceResults`
  - `shotTest` (ShotTestPacket) → `shotTestResults` (`settings` comes back as it was sent, so the frontend draws a result with the settings it was fired with; `calculate`, `quickShot`, `optimal`, `sweep` and `surface` do the same)
  - `calibrate` (CalibratePacket) → `calibrationResults` (`{result, error}`)
  - Long sweeps also stream `progress` (`{progress, eta}`).
- To add a request type, write a `DataPacket` in `json/`, register it in `PacketHandler.packetTypes`, and handle its reply type in `App.tsx` `onmessage`. Any non-`progress` reply clears the "calculating" state.
- Packet fields are public and filled by Gson by name, so the JSON keys the frontend sends (built from `SharedConfig` in `types.ts`) must match the Java field and record-component names exactly. Enum-like values (`resolutionMode`, `simulationType`, `axis`, `shape`) are sent as strings and parsed with `valueOf`.
- **In the browser** (`web/`, for phones): `mvnw process-classes -Pweb` turns the same packets and solver into JavaScript with TeaVM (`target/web/solver.js`, entry `WebSolver.handle`). TeaVM has no reflection for records, so `web/Json` replaces Gson there, and a class outside the packages listed in `WebReflection` loses its fields. TeaVM lacks some of Java's library, which only its build reports: use `Parallel.range` instead of `IntStream.parallel()`.
- Gson customizations live in `util/json/JsonUtil`: polymorphic `Obstacle` (`ObstacleDeserializer` → `CircleObstacle`/`PolygonObstacle`), the `Map<Translation2d, Double>` serializer, and NaN/Infinity serialization.

### Simulation core (`simulation/`)

- `physics/TrajectorySolver` flies a single shot (exit velocity + pitch, plus the robot's `radialVelocity` added to vx) with `AerodynamicsModel` (drag and lift from `PhysicalValues`, shape from `ProjectileShape`). `Flight` does the steps: RK4, 50 ms long, with a cubic curve inside each step to find where it passes the target, check obstacles and take the drawn samples (every `SAMPLE_PERIOD`). Use `simulateHit` when only the landing matters: it keeps no path and is much faster than `simulateTrajectory`. A BALL's lift comes from `spinRPSPerMS`; every other shape flies flat with a fixed lift coefficient, `liftCoeff` or else the shape's default (the frontend's `DEFAULT_LIFT_COEFF` must match those defaults). It records `Sample`s and marks a hit when the projectile enters the target box (`Resolution.targetTolerance`) within the allowed hit-angle range. It throws if the angle or velocity is outside the hardware limits.
- `Chooser` (abstract) runs a golden-section search over pitch angle for each shot phase (`SHOT_PHASES`: high/lob vs. flat), minimizing `getCostAtAngle`. There are two implementations:
  - `TrajectoryCenterChooser` aims at the target center and computes robustness (velocity/angle error sensitivity) and cost sweeps.
  - `optimal/TrajectoryOptimalChooser` picks the shot with the most room for error anywhere in the target: where the biggest ellipse fits in the area of scoring pitches and speeds, `pitchPerSpeed` (default 10) degrees wide per 1 m/s of height. It does not use the shooter's measured errors, only that balance; more shoots flatter. The biggest ellipse hardly changes over many pitches, so it minimises `HitChance`'s miss chance for errors of that shape (0.1 m/s) instead, which gives the same shot but changes smoothly with distance. Its cost is that miss chance (1% costs 0.5 at a robustness weight of 1) plus the same other weights as CENTER, and two small fixed terms for shots that are nearly certain, where the miss chance alone can't tell them apart: its logarithm (`SCALE_ROOM`), so room for error still counts, and a preference for less exit speed (`PREFER_SLOWER`). Without them the shot at a vertical target, where a wide range of pitches is equally good, jumps with distance and the polynomials can't follow. It ignores `velocityRobustness`/`angleRobustness`, which are CENTER's probe steps and imply a balance of 5° per m/s.
- `HitChance` is the chance to score with normally distributed pitch and speed errors, one standard deviation each being `angleError`/`velocityError` (the same numbers the tolerance uses as a fixed margin). It finds the ranges of speed that score at each pitch (`scoringSpeeds`: usually one, cut or split by obstacles and the entry angle), so it needs no random sampling and is smooth enough to fit polynomials to. Compare shots by `missChance`, not `hitChance`, which rounds to 1. The default constructor uses the expected errors, for the chance that is shown and for `ShotTest`; OPTIMAL picks with a second one that has assumed errors. CENTER does not use it to choose, but the Live simulator shows it for its shot (`Trajectory.hitChance`).
- `ShotTest` fires a chosen shot many times with random errors (the same normal distribution as `HitChance`) and simulates each one. It measures by sampling what `HitChance` calculates, so the two must agree. CENTER and OPTIMAL get the same errors, from one seed.
- `rapidfire/` is the flywheel of the Shot test's rapid fire mode. Every ball takes its momentum from the wheel (`Flywheel.drop`: the same share of its speed at any speed), and the motors (`Motor`, WPILib's `DCMotor` numbers) push it back within 12 V, the stator and the supply limit, times `push`, the share a real controller uses. A ball that comes before the wheel is back leaves slower. `RapidFire` keeps a table of the recovery, so the thousands of balls behind the graph of scored balls per rate of fire are quick. Everything there is an exit speed; `efficiency` turns it into the wheel's surface speed. It does not change which shot is chosen: Optimal is already within a few percent of the least energy that scores.
- `SimulationType` (CENTER/OPTIMAL) is the factory the sweep and shot test packets use to choose a chooser.
- Resolution presets (`CenterResolution`, `OptimalResolution`: FAST/BALANCED/ACCURATE/ORBIT) set the time step and the search tolerances. The time step hardly matters for accuracy (RK4 is exact to well under 0.1 mm at all of them); the search tolerances do.
- `Tolerance` stores the asymmetric velocity/angle error window and the error-ellipse angle around the best shot. Both choosers start from an estimate, then `Chooser.shrinkUntilEveryShotInsideHits` walks outward from the best shot along rays through the ellipse and scales it down to stop just before the first shot that misses with the hardware error added (zero if the best shot itself fails that). The ellipse is the (velocity, pitch) axes rotated by `ellipseAngle`; the simulator, the frontend's `ToleranceGraph` and the exported `ShootingModel` must all use that same rotation.
- Coordinates: 2D side view in meters. The target is around `target.center`; sweeps place the shooter at `x = -distance`.
- **Radial velocity sign:** positive means the robot is moving *toward* the target. This holds in the simulator (added to +x) and in the exported robot code (`decomposeVelocity`). The rate of change of distance is therefore `-radialVelocity`, and the chain-rule feedforward in `ShootingModel` depends on that. Changing the convention on one side alone breaks the exported feedforward. `ShootingModelTest` catches that only when the backend `robot/` copies are kept in sync with the template.
- `SurfacePacket` sweeps a (distance × radial velocity) grid with a parallel stream. Results are rounded to 3 decimals; points with no solution are `null`. It also solves the centre of every grid cell (`cellCenters` in the reply), which the fit never sees: the frontend measures the export's error there. This roughly doubles a surface sweep's time.
- `calibration/Calibrator` fits real shots (distance, radial velocity, hood angle, wheel surface speed, where it landed). For a flight model it inverts each shot to the exit speed that lands it there, so the wheel efficiency `eta = exit / wheel` at that hood angle, and fits eta as a line over hood angle (weighted so it minimises landing misses). When asked it grid-searches drag and lift (spin for a BALL, `liftCoeff` otherwise, judged on the same lift-coefficient scale) for the flight whose line explains every shot best, and reports how tightly each is pinned down (`FITTED`/`LOOSE`/`UNDETERMINED`, keeping the current value when undetermined). Standing shots cannot separate lift from eta; driving shots can. `Mechanism` maps hood angle to pitch as a line.
- `SimulatorPacket` and `OptimalPacket` thin out trajectory samples (`thin`, every 5th) before sending, and send shots that are only a point in a chart without samples (`withoutPath`). The samples are nearly the whole reply: with all of them it was 4–5 MB, which took longer to send than to solve.

### Model export (frontend → robot code)

`surface/SurfaceSweepView` fits polynomials to the surface data with `surface/polynomialFit.ts` (the degrees are in `shooterConfig.ts`: 7). It must fit on scaled inputs: on raw distances the library (`ml-regression-multivariate-linear`) loses its precision above degree 5 and the fit falls apart without an error. The pitch polynomial is also kept at or past the pivot limit wherever the shot is held there (`fitPolynomialPastLimits`), because the robot reads from it whether the pivot is at its limit. That can bend a curve of one degree a lot and hardly touch the next, so `fitPitch` tries degrees 7 to 9 and keeps the most accurate, judged also at the cell centres. The tolerances and their tilt are fitted only to points at a corner of a cell the robot may shoot in: next to the last safe shot they fall straight to 0, which a polynomial can't follow. The accuracy panel rates those same points by the error 99% of them stay within, so a few points beside such a drop don't make a good fit "poor"; the worst point is in the tooltip, and the cell margins below still cover it. The 3D graphs draw the polynomials (and the tolerances) only at those same points: further out they run off to hundreds of m/s and would squash everything else flat. The exported weights need significant digits, not decimals: d^7 is millions. `surface/CodeExporter.tsx` contains string templates that generate `ShootingModel.java` and `GeneratedShooterModel.java`. The copies in the backend's `robot/` folder are output of that generator, kept for reference and tested by `ShootingModelTest`. They can lag behind the template, so the tests check the backend copy, not the current template. `GeneratedShooterModel.java` says DO NOT EDIT: change the template in `CodeExporter.tsx` instead. The export also records the sweep grid (`getGridDistances`, `getGridRadialVelocities`) and, per grid cell, whether the robot may shoot there (`getShotCells`: a shot that still hits with the hardware error at all four corners and the centre) and the fit's measured error there (`getCellVelocityMargins`, `getCellPitchMargins`: what the exported code computes vs the simulator, at the corners and centre). `ShootingModel.getPreset` clamps distance and radial velocity to the grid and sets `ShootingPreset.inRange = false` outside it or in a cell with no shot; `willHitTarget` returns false there, and elsewhere takes the cell's margins off the tolerances. It also holds the pitch within the pivot limits (`getMinAngle`/`getMaxAngle`) and the flywheel speed within `getMinFlywheelVelocity`/`getMaxFlywheelVelocity`, with no feedforward on whichever is held.

Sideways driving is not in the polynomials, which only know distance and radial velocity. `getPreset` subtracts the robot's sideways velocity from the shot as a vector (`ShotVector`), which changes yaw, pitch and speed together and is exact: over the field the ball flies the same shot as without sideways motion. Never subtract the radial velocity too, it is already in the polynomials. This lowers the pitch; when the pivot can't go that low it starts from a higher shot along the tolerance ellipse's tilt. `willHitTarget` does the opposite with the measured shot before checking the tolerances.

`ShootingModel` stays physical (pitch and exit speed); the shooter's calibration is a separate generated file, `ShooterMechanism.java`, from `surface/mechanismExport.ts` (no imports, so Node can run it). It converts each preset to hood angle and wheel surface speed with chain-rule feedforward, and checks `willHitTarget` from hood and wheel sensor readings. Its backend copy in `robot/` is written by the template itself with `npm run generate:mechanism` (`scripts/generate-mechanism.mjs`, the Calibration tab's example shooter), so unlike the other copies it never lags: rerun it after changing the template. The same command writes `ShotLogger.java` from `surface/shotLoggerExport.ts`: the robot calls it every loop, it notices a shot by the wheel slowing down below its setpoint (or by a sensor), and writes everything but the landing to a CSV file. The Calibration tab's `parseCsv` reads those columns by name, so both must change together. It uses only plain Java and `Translation2d`, because 2027 has no `SmartDashboard`. The calibration it uses is saved by the Calibration tab's "Use in the robot export" (`export_mechanism` in localStorage, held in `App.tsx`); without one it exports hood = pitch and wheel speed = exit speed. `GeneratedShooterProfile.java` in the root package is an older generated format and nothing references it.

The export has a WPILib 2026/2027 switch (`export_wpilibYear` in localStorage, default 2027). `javaHeader` in `mechanismExport.ts` holds the only difference, the packages: `edu.wpi.first` → `org.wpilib`, and new projects' `frc.robot` → `first.robot`. The rest of the templates must use only what both versions have: no `kZero`/`ZERO`, and `angleOf(...)` instead of `Translation2d.getAngle()`, which returns an `Optional` in 2027. Checked against the source of `v2027.1-1.0-beta`; check again when the 2027 release is out.

`util/math/geometry` and `util/math/interpolation` are WPILib-style copies (`Translation2d`, `Rotation2d`, `Pose2d`, …), so the generated code runs on the robot.

### Frontend layout

- `App.tsx` owns the connection to the solver (`solver/useSolver`), all result state, and `SharedConfig` (persisted to localStorage through `usePersistedState`). A ring's unset inner radius is filled in there (`innerRadiusOf`), so the sidebar and every request use the same one. Changing `DEFAULT_CONFIG` has no effect for users who already have a saved config until they press reset in the sidebar.
- While a slider moves, `solver/useNewestAnswer` asks only for the best shot (`useBestShot`), one request at a time and always for the newest settings, so nothing queues up. The charts and the faint paths (`useCharts`) follow once the settings have been still for 150 ms, and are dimmed or hidden until they are for the settings shown. `App.tsx` keeps the newest best shot of each aim mode in `shots`, which the Quick shot, Live simulator and Optimal tabs share.
- The Surface tab fits and exports with the settings that came back with the surface, never the current sidebar: new pivot or flywheel limits on an old fit would be wrong robot code. When they differ, it and the Distance sweep show a `StaleNote`.
- `TrajectoryCanvas` frames the shooter, target and best path by itself (`fitView`) until the user zooms or pans; its own "Reset view" button goes back to that. Fingers and the mouse behave differently on purpose: a finger on empty space scrolls the page (or moves a zoomed view), a tap never moves the shooter, and a finger moves the shooter along one axis only. Whether a touch may scroll is decided in `touchstart`; later is too late for the browser. The shooter's x is negative in the data and shown as a distance (`DistanceSlider`).
- **Phone version**: the same page built with `--mode phone` (`SOLVES_HERE`), which needs no computer. `solver/useSolver` connects to the WebSocket on a PC, and to `solver.js` (TeaVM) in a worker on a phone; `quickShot`, the charts, and the sweeps each get their own worker, so nothing slow holds up the shot that follows a slider. The `phone()` plugin in `vite.config.ts` adds `solver.js`, the `phone/` folder (icons, manifest) and `sw.js`, which keeps every file on the phone for use without internet. An update is used only after every open page is closed, because the tabs are loaded lazily and an open page still needs its old files. Its paths must stay relative: it is not at the top of its website. `.github/workflows/phone.yml` puts it on GitHub Pages on every push to main.
- **Settings link** (`share/settingsLink.ts`): each device saves its own settings, so "Copy link for phone" puts the config, calibration and aim mode after the `#` of the phone page's address (`PHONE_PAGE`). Anyone can write such a link, so `checkConfig` copies only known fields of the right type: add new settings there too, or the link drops them.
- Below 700 px (`PHONE` in `hooks/useMediaQuery.ts`, and the same width in `phone.css`) it looks like a phone app: the tabs are a bar at the bottom (`PhoneTabs`), the last ones behind "More", the header is the tab's name and a settings button, and the settings are a sheet over everything. What is read lies on the page in big type, what is touched is on a card without an outline, and the field picture has no frame. `phone.css` holds the shared part and is imported last in `App.tsx`; a component that is loaded with a tab has its phone styles in its own file, because its CSS arrives later and would win. A tab's order there is: its settings, its button (sticky, so it is always in reach), its result, which `hooks/useScrollToResult` scrolls to. Its text must fit both, so no "on the right" or "in the sidebar": say "in Settings".
- Numbers use `--font-number`: the monospaced font on a PC and the phone's own font on a phone, whose code font is ugly. Code uses `--font-mono`. `:hover` styles go inside `@media (hover: hover)`, or they stay on what a finger tapped last.
- Below 1100 px (`NARROW` in `hooks/useMediaQuery.ts` and the media query in `App.css`, keep them equal) each tab is one scrolling column and the configuration is a drawer.
- `gamePieces.ts` holds the game pieces of past seasons, as sizes and weights from the game manuals (each exception is noted there) and an estimated drag. Add the next season's piece at the top. The user's own projectiles (`GamePieces`, saved as `ownGamePieces`) are kept by name: `aerodynamics.pieceName` says which one the settings are, and every change to them is saved under it.
- `SharedConfigSidebar` edits the config shared by all the tabs. Each tab view builds its own request payload from it:
  - `quick/` → `quickShot` (the Quick shot tab, made for phones; shares the distance and aim mode with the other tabs, asks one question at a time and dims the numbers until they are for the distance shown)
  - `visualizer/` → `calculate`
  - `optimal/` → `optimal`
  - `shots/` → `shotTest` (the Shot test tab: animates both modes' shots on one clock; `shotTest.ts` holds the timing, scales and the verdict, which calls a gap luck unless the shots only one mode scored are clearly uneven; "Rapid fire" adds `rapidFire` to the request, whose flywheel is saved as `shots_rapidFire` and starts as last year's robot: its inertia from its `kA`, a guessed push. The page shows the inertia as the weight of a solid wheel, which people know; it hardly changes the best rate of fire)
  - `sweep/` → `sweep`
  - `surface/` → `surface`
  - `calibration/` → `calibrate` (shots, settings and example data live in its own localStorage keys; rows without a landing are left out of the fit; a result is shown only while the shots are the ones it was fitted to; Apply writes drag and spin or lift coefficient into `SharedConfig.aerodynamics`, only if the shape has not changed since the fit)
- Many payload and result types are `any`, so `npm run build` does not catch mismatches with the backend's JSON.

## Gotchas

- Lombok is used (`@Getter`, `@AllArgsConstructor`), with an annotation-processor path set in `pom.xml`. An IDE needs the Lombok plugin.
