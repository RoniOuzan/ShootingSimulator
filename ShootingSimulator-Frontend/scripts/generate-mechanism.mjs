// Regenerates the backend's reference copies of ShooterMechanism.java and ShotLogger.java from the export templates
// (src/surface/mechanismExport.ts, shotLoggerExport.ts), so ShooterMechanismTest and ShotLoggerTest check exactly what
// the export produces. Uses the Calibration tab's example shooter, but one whose efficiency changes with wheel speed. Run from this folder: npm run generate:mechanism
import { writeFileSync } from "node:fs";
import { buildMechanismCode } from "../src/surface/mechanismExport.ts";
import { buildShotLoggerCode } from "../src/surface/shotLoggerExport.ts";

const EXAMPLE = {
  pitchAtZero: 90,
  pitchPerHoodDegree: -1,
  hoodRef: 25,
  efficiencyAtRef: 0.62,
  efficiencyPerHoodDegree: 0.003,
  extraSpeed: 0.8,
  minHood: 17,
  maxHood: 36,
  source: { date: "on the Calibration tab's example data", shots: 22, typicalMissCm: 2.5 },
};

for (const [name, code] of [
  ["ShooterMechanism", buildMechanismCode(EXAMPLE, "simulator")],
  ["ShotLogger", buildShotLoggerCode("simulator")],
]) {
  const out = new URL(`../../ShootingSimulator-Backend/src/main/java/com/shooting_simulator/robot/${name}.java`, import.meta.url);
  writeFileSync(out, code.replace(/\n/g, "\r\n"));
  console.log("wrote", out.pathname);
}
