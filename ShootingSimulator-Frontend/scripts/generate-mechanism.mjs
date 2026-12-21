// Regenerates the backend's reference copy of ShooterMechanism.java from the export template
// (src/surface/mechanismExport.ts), so ShooterMechanismTest checks exactly what the export produces.
// Uses the Calibration tab's example shooter. Run from this folder: npm run generate:mechanism
import { writeFileSync } from "node:fs";
import { buildMechanismCode } from "../src/surface/mechanismExport.ts";

const EXAMPLE = {
  pitchAtZero: 90,
  pitchPerHoodDegree: -1,
  hoodRef: 25,
  efficiencyAtRef: 0.62,
  efficiencyPerHoodDegree: 0.003,
  minHood: 17,
  maxHood: 36,
  source: { date: "on the Calibration tab's example data", shots: 22, typicalMissCm: 2.5 },
};

const out = new URL("../../ShootingSimulator-Backend/src/main/java/com/shooting_simulator/robot/ShooterMechanism.java", import.meta.url);
writeFileSync(out, buildMechanismCode(EXAMPLE, "simulator").replace(/\n/g, "\r\n"));
console.log("wrote", out.pathname);
