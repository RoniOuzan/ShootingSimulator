import MultivariateLinearRegression from "ml-regression-multivariate-linear";
import { useMemo, useState } from "react";
import "./CodeExporter.css"; // IMPORTANT: Import the new CSS file
import { TARGET_VARIABLES, VAR_KEYS } from "./shooterConfig";
import { liftCoeffOf, type SharedConfig } from "../types";
import { usePersistedState } from "../hooks/usePersistedState";
import { buildMechanismCode, javaHeader, UNCALIBRATED_MECHANISM, type ExportMechanism, type WpilibYear } from "./mechanismExport";
import { buildShotLoggerCode } from "./shotLoggerExport";

export interface DataPoint {
  distance: number;
  radialVelocity: number;
  outputs: Record<string, number>;
}

export interface DatasetState {
  normal: DataPoint[];
  min: DataPoint[];
  max: DataPoint[];
}

export interface ModelState {
  models: Record<string, MultivariateLinearRegression | null>;
  degrees: Record<string, number | null>;
}

interface Props {
  models: {
    normal: ModelState | null;
    min: ModelState | null;
    max: ModelState | null;
  };
  sharedConfig: SharedConfig;
  datasetCounts?: { normal: number; min: number; max: number };
  /** The sweep grid the exported polynomials were fitted on, and which of its points had a shot. */
  sweepGrid?: SweepGrid;
  /** The calibration ShooterMechanism.java converts hood angle and wheel speed with (null: not calibrated). */
  mechanism?: ExportMechanism | null;
}

export interface SweepGrid {
  distances: number[];
  radialVelocities: number[];
  /**
   * The cells the robot may shoot in: one string per cell between consecutive distances, one character per
   * cell between consecutive radial velocities, "1" if all four corners and the centre had a safe shot.
   */
  shotCells: string[];
  /** Per cell (same layout), the measured fit error to take off the velocity (m/s) and pitch (°) tolerances. */
  cellVelocityMargins: number[][];
  cellPitchMargins: number[][];
}

const EMPTY_GRID: SweepGrid = {
  distances: [0, 1], radialVelocities: [0, 1], shotCells: ["0"], cellVelocityMargins: [[0]], cellPitchMargins: [[0]],
};

// ── Polynomial feature expansion ─────────────────────────────────────────────
export const getPolynomialFeatures = (
  d: number,
  vr: number,
  degree: number,
) => {
  const features: number[] = [];
  const names: { pD: number; pVR: number }[] = [];

  features.push(1.0);
  names.push({ pD: 0, pVR: 0 });

  for (let i = 1; i <= degree; i++) {
    for (let j = 0; j <= i; j++) {
      const k = i - j;
      features.push(Math.pow(d, k) * Math.pow(vr, j));
      names.push({ pD: k, pVR: j });
    }
  }
  return { features, names };
};

// ── Term builder helpers ──────────────────────────────────────────────────────
function buildTermString(
  coef: number,
  pD: number,
  pVR: number,
  isFirst: boolean,
): string {
  const abs = Math.abs(coef);
  const sign = coef < 0 ? " -\n                " : isFirst ? "" : " +\n                ";
  let term = `${sign}(${abs.toFixed(10)}`;
  for (let i = 0; i < pD; i++) term += " * d";
  for (let i = 0; i < pVR; i++) term += " * vr";
  term += ")";
  return term;
}

function generateEquation(
  model: MultivariateLinearRegression | null,
  degree: number | null,
): string {
  if (!model || degree === null) return "0.0";
  const { names } = getPolynomialFeatures(1, 1, degree);
  const weights = model.weights;

  const terms: string[] = [];
  for (let i = 0; i < weights.length; i++) {
    const coef = weights[i][0];
    if (Math.abs(coef) < 1e-9) continue;
    const { pD, pVR } = names[i];
    terms.push(buildTermString(coef, pD, pVR, terms.length === 0));
  }
  return terms.length > 0 ? terms.join("") : "0.0";
}

// ── Derivative Term Builder ──────────────────────────────────────────────────
function generateDerivativeEquation(
  model: MultivariateLinearRegression | null,
  degree: number | null,
  targetVar: 'd' | 'vr'
): string {
  if (!model || degree === null) return "0.0";
  const { names } = getPolynomialFeatures(1, 1, degree);
  const weights = model.weights;
  const terms: string[] = [];

  for (let i = 0; i < weights.length; i++) {
    const coef = weights[i][0];
    const { pD, pVR } = names[i];
    
    let derivativeCoef = 0;
    let newPD = pD;
    let newPVR = pVR;

    if (targetVar === 'd' && pD > 0) {
      derivativeCoef = coef * pD;
      newPD = pD - 1;
    } else if (targetVar === 'vr' && pVR > 0) {
      derivativeCoef = coef * pVR;
      newPVR = pVR - 1;
    }

    if (Math.abs(derivativeCoef) < 1e-9) continue;
    terms.push(buildTermString(derivativeCoef, newPD, newPVR, terms.length === 0));
  }
  return terms.length > 0 ? terms.join("") : "0.0";
}

// ── Java Generators ──────────────────────────────────────────────────────────

function buildPresetCode(year: WpilibYear): string {
  const lombokNote = year === "2027" ? "\n// WPILib 2027 uses Java 25, which needs Lombok 1.18.40 or newer.\n" : "";

  return `${javaHeader(year, ["Rotation2d", "Rotation3d", "Translation3d"])}
import lombok.AllArgsConstructor;
import lombok.Getter;
${lombokNote}
@Getter
@AllArgsConstructor
public class ShootingPreset {
    private final Rotation2d pitch;
    private final Rotation2d yaw;
    private final double velocity;

    private final double dPitch; // radians / sec
    private final double dYaw;   // radians / sec
    private final double dVelocity;

    private final double flightTime;

    /**
     * False when the robot is outside the distance / radial-velocity range the model was fitted on.
     * The setpoints are then held at the nearest edge of that range, so don't shoot.
     */
    private final boolean inRange;

    private final double timestamp;

    public ShootingPreset() {
        this(new Rotation2d(), new Rotation2d(), 0, 0, 0, 0, 0, false, 0);
    }

    public ShootingPreset(Rotation2d pitch, Rotation2d yaw, double velocity, double timestamp) {
        this(pitch, yaw, velocity, 0, 0, 0, 0, true, timestamp);
    }

   public Translation3d getTranslation3d() {
       return new Translation3d(this.velocity,
               new Rotation3d(0, -this.pitch.getRadians(), this.yaw.getRadians()));
   }
}`;
}

function buildAbstractModelCode(year: WpilibYear): string {
  // Dynamically generate standard getters and optional derivative methods
  let abstractMethods = "";

  for (const key of VAR_KEYS) {
    const config = TARGET_VARIABLES[key];
    const Name = key.charAt(0).toUpperCase() + key.slice(1);
    const hasDerivatives = !!config.derivative;

    abstractMethods += `
    // =========================================================================
    // ${config.name.toUpperCase()} TARGETS
    // =========================================================================
`;

    if (config.isBoundaryAxis) {
      abstractMethods += `
    public abstract double get${Name}(double distanceMeters, double radialVelocityMps);`;
      
      if (hasDerivatives) {
        abstractMethods += `
    public abstract double get${Name}DerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}DerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);`;
      }
      abstractMethods += `\n`;
    } else {
      abstractMethods += `
    public abstract double get${Name}Normal(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MaxAngle(double distanceMeters, double radialVelocityMps);

    public double get${Name}(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return get${Name}MinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return get${Name}MaxAngle(distanceMeters, radialVelocityMps);
        return get${Name}Normal(distanceMeters, radialVelocityMps);
    }`;

      if (hasDerivatives) {
        abstractMethods += `

    public abstract double get${Name}NormalDerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MinAngleDerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MaxAngleDerivativeDistance(double distanceMeters, double radialVelocityMps);

    public double get${Name}DerivativeDistance(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return get${Name}MinAngleDerivativeDistance(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return get${Name}MaxAngleDerivativeDistance(distanceMeters, radialVelocityMps);
        return get${Name}NormalDerivativeDistance(distanceMeters, radialVelocityMps);
    }

    public abstract double get${Name}NormalDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MinAngleDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);
    public abstract double get${Name}MaxAngleDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);

    public double get${Name}DerivativeRadialVelocity(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return get${Name}MinAngleDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return get${Name}MaxAngleDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
        return get${Name}NormalDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
    }`;
      }
      abstractMethods += `\n`;
    }
  }

  let code = `${javaHeader(year, ["Rotation2d", "Translation2d"])}

/**
 * Abstract base class for auto-generated shooter kinematics models.
 * Calculates positional targets and feedforward time-derivatives for shooting on the move.
 */
public abstract class ShootingModel {

    /** @return The maximum physical pitch angle of the shooter pivot. */
    protected abstract double getMaxAngle();

    /** @return The minimum physical pitch angle of the shooter pivot. */
    protected abstract double getMinAngle();

    /** @return The lowest exit velocity the flywheel can reach (m/s). */
    protected abstract double getMinFlywheelVelocity();

    /** @return The highest exit velocity the flywheel can reach (m/s). */
    protected abstract double getMaxFlywheelVelocity();

    /** @return The target radius in meters. */
    protected abstract double getTargetRadius();

    // =========================================================================
    // VALID RANGE (the sweep the polynomials were fitted on)
    // =========================================================================

    /** @return The simulated distances (meters), in increasing order. */
    protected abstract double[] getGridDistances();

    /** @return The simulated radial velocities (m/s, positive = toward the target), in increasing order. */
    protected abstract double[] getGridRadialVelocities();

    /**
     * @return Which grid cells the robot may shoot in: one string per cell between consecutive grid distances,
     *         one character per cell between consecutive grid radial velocities. '1' if the simulator found a
     *         shot that still hits with the hardware error at all four corners of the cell and at its centre.
     */
    protected abstract String[] getShotCells();

    /**
     * @return Per grid cell (same layout as getShotCells), how far the fitted setpoint and tolerances are off
     *         in that cell, measured against the simulator at its corners and centre: taken off the velocity
     *         tolerances (m/s).
     */
    protected abstract double[][] getCellVelocityMargins();

    /** @return The same, taken off the pitch tolerances (degrees). */
    protected abstract double[][] getCellPitchMargins();

    /** @return The closest simulated distance (meters). */
    protected double getMinDistance() { return getGridDistances()[0]; }

    /** @return The farthest simulated distance (meters). */
    protected double getMaxDistance() { return getGridDistances()[getGridDistances().length - 1]; }

    /** @return The lowest simulated radial velocity (m/s, positive = toward the target). */
    protected double getMinRadialVelocity() { return getGridRadialVelocities()[0]; }

    /** @return The highest simulated radial velocity (m/s, positive = toward the target). */
    protected double getMaxRadialVelocity() { return getGridRadialVelocities()[getGridRadialVelocities().length - 1]; }

    /**
     * @return True if the polynomials can be trusted here: inside the sweep, in a grid cell where the
     *         simulator found a shot. Elsewhere they extrapolate (a polynomial can return nonsense just past its
     *         data), or there is no shot at all, so never shoot there.
     */
    public boolean isInRange(double distanceMeters, double radialVelocityMps) {
        if (distanceMeters < getMinDistance() || distanceMeters > getMaxDistance()
                || radialVelocityMps < getMinRadialVelocity() || radialVelocityMps > getMaxRadialVelocity()) {
            return false;
        }

        String[] cells = getShotCells();
        int i = gridCell(getGridDistances(), distanceMeters);
        int j = gridCell(getGridRadialVelocities(), radialVelocityMps);
        return i < cells.length && j < cells[i].length() && cells[i].charAt(j) == '1';
    }

    /** @return The fit-error margin for the grid cell holding this point, from the given per-cell table. */
    private double cellMargin(double[][] margins, double distanceMeters, double radialVelocityMps) {
        int i = gridCell(getGridDistances(), distanceMeters);
        int j = gridCell(getGridRadialVelocities(), radialVelocityMps);
        return i < margins.length && j < margins[i].length ? margins[i][j] : Double.POSITIVE_INFINITY;
    }

    /** @return The grid cell holding value: value lies between grid[i] and grid[i + 1]. */
    private static int gridCell(double[] grid, double value) {
        int i = 0;
        while (i + 2 < grid.length && grid[i + 1] <= value) {
            i++;
        }
        return i;
    }
${abstractMethods}
    // =========================================================================
    // STATE GENERATOR (THE MANAGER)
    // =========================================================================

    /**
     * Packages the generated equations into a single preset.
     * Applies the Multivariable Chain Rule to convert spatial/velocity partial derivatives
     * into true time derivatives for feedforward controllers.
     *
     * @param origin Current field-relative position of the robot (meters).
     * @param target Field-relative position of the target (meters).
     * @param originVelocity Current field-relative velocity vector of the robot (m/s).
     * @param originAcceleration Current field-relative acceleration vector of the robot (m/s^2).
     * @return A complete ShootingPreset containing targets and time-derivatives.
     */
    public ShootingPreset getPreset(
            Translation2d origin,
            Translation2d originVelocity,
            Translation2d originAcceleration,
            Translation2d target,
            double timestamp
    ) {
        double realDistanceMeters = origin.getDistance(target);

        Translation2d decomposedVelocity = decomposeVelocity(origin, target, originVelocity);
        Translation2d decomposedAcceleration = decomposeVelocity(origin, target, originAcceleration);

        double realRadialVelocityMps = decomposedVelocity.getX();
        double tangentialVelocityMps = decomposedVelocity.getY();

        // The direction to the target turns while strafing, which turns some of one velocity into the other.
        double targetDirectionRate = realDistanceMeters < 1e-6 ? 0 : -tangentialVelocityMps / realDistanceMeters;
        double radialVelocityRate = decomposedAcceleration.getX() + tangentialVelocityMps * targetDirectionRate;
        double tangentialVelocityRate = decomposedAcceleration.getY() - realRadialVelocityMps * targetDirectionRate;

        // Positive radial velocity means closing in, so distance shrinks: d(distance)/dt = -radialVelocity.
        double realDistanceRateMps = -realRadialVelocityMps;

        // Never evaluate the polynomials outside the sweep they were fitted on: hold the nearest edge.
        boolean inRange = isInRange(realDistanceMeters, realRadialVelocityMps);
        double distanceMeters = clamp(realDistanceMeters, getMinDistance(), getMaxDistance());
        double radialVelocityMps = clamp(realRadialVelocityMps, getMinRadialVelocity(), getMaxRadialVelocity());

        // An input held at an edge doesn't change, so it contributes no feedforward.
        double distanceRateMps = distanceMeters == realDistanceMeters ? realDistanceRateMps : 0;
        double radialAccelerationMpsSq = radialVelocityMps == realRadialVelocityMps ? radialVelocityRate : 0;

        // The shot without sideways motion. The pitch is held at the pivot limit when the polynomial asks for more.
        double pitchDegrees = getTargetAngle(distanceMeters, radialVelocityMps);
        boolean pitchHeld = pitchDegrees != getAngle(distanceMeters, radialVelocityMps);
        double speedMps = getVelocity(pitchDegrees, distanceMeters, radialVelocityMps);
        double flightTimeSeconds = getFlightTime(pitchDegrees, distanceMeters, radialVelocityMps);

        // Its rates of change by the multivariable chain rule. A pitch held at the pivot limit doesn't move.
        double pitchRate = pitchHeld ? 0 : getPitchVelocity(distanceMeters, radialVelocityMps, distanceRateMps, radialAccelerationMpsSq);
        double speedRate = getVelocityAcceleration(pitchDegrees, distanceMeters, radialVelocityMps, distanceRateMps, radialAccelerationMpsSq);

        // Subtract the robot's sideways velocity from the shot. The robot gives it back to the ball, so over the field
        // the ball flies exactly like the shot without sideways motion. (Radial velocity is already in the polynomials.)
        ShotVector shot = ShotVector.of(pitchDegrees, speedMps, -tangentialVelocityMps);
        ShotVector shotRate = shot.rate(pitchRate, speedRate, -tangentialVelocityRate);

        // That takes a lower pitch. If the pivot can't go that low, start from a higher shot that also scores.
        double speedPerDegree = Math.tan(Math.toRadians(getToleranceEllipseAngle(pitchDegrees, distanceMeters, radialVelocityMps)));
        double raisedDegrees = 0;
        for (int i = 0; i < 5 && shot.pitchDegrees() < getMinAngle() - 1e-9; i++) {
            raisedDegrees += getMinAngle() - shot.pitchDegrees();
            shot = ShotVector.of(pitchDegrees + raisedDegrees, speedMps + raisedDegrees * speedPerDegree, -tangentialVelocityMps);
        }
        boolean raised = raisedDegrees > 0;
        if (raised) {
            // Raise it at the rate that keeps the pitch at the limit
            double lowering = shot.pitchRate(shot.rate(pitchRate, speedRate, -tangentialVelocityRate));
            double raisingRate = -lowering / shot.pitchRate(shot.rate(1, Math.toDegrees(speedPerDegree), 0));
            shotRate = shot.rate(pitchRate + raisingRate, speedRate + raisingRate * Math.toDegrees(speedPerDegree), -tangentialVelocityRate);
        }

        // Never ask for a speed the flywheel can't reach: outside the usable cells the polynomials extrapolate.
        double flywheelVelocityMps = clamp(shot.speed(), getMinFlywheelVelocity(), getMaxFlywheelVelocity());
        boolean flywheelHeld = flywheelVelocityMps != shot.speed();

        Rotation2d yaw = angleOf(target.minus(origin)).plus(new Rotation2d(shot.yaw()));

        // A shot that had to change because of a limit may no longer score
        if (raised || flywheelHeld) {
            inRange = inRange && willHitTarget(Rotation2d.fromDegrees(shot.pitchDegrees()), yaw, flywheelVelocityMps,
                    origin, originVelocity, target, getTargetRadius());
        }

        return new ShootingPreset(
                Rotation2d.fromDegrees(clamp(shot.pitchDegrees(), getMinAngle(), getMaxAngle())),
                yaw,
                flywheelVelocityMps,
                raised ? 0 : shot.pitchRate(shotRate),
                targetDirectionRate + shot.yawRate(shotRate),
                flywheelHeld ? 0 : shot.speedRate(shotRate),
                flightTimeSeconds,
                inRange,
                timestamp
        );
    }



    // =========================================================================
    // TOLERANCE
    // =========================================================================

    /**
     * Evaluates if the current physical shooter state will hit the target based on the generated kinematics.
     * * @param pitch The current physical pitch of the pivot.
     * @param yaw The current physical yaw of the robot/turret.
     * @param velocity The current physical velocity of the flywheels.
     * @param origin The current global position of the robot.
     * @param target The global position of the target.
     * @param originVelocity The current global velocity vector of the robot.
     * @param targetRadiusMeters The physical radius of the target minus the game piece radius.
     * @return True if the shot falls within all mathematical tolerance bounds.
     */
    public boolean willHitTarget(
            Rotation2d pitch,
            Rotation2d yaw,
            double velocity,
            Translation2d origin,
            Translation2d originVelocity,
            Translation2d target,
            double targetRadiusMeters
    ) {
        // Calculate Base Spatial State
        double distanceMeters = origin.getDistance(target);
        Translation2d decomposedVelocity = decomposeVelocity(origin, target, originVelocity);

        double radialVelocityMps = decomposedVelocity.getX();
        double tangentialVelocityMps = decomposedVelocity.getY();

        // Outside the fitted sweep the tolerance polynomials are extrapolating, so never trust them.
        if (!isInRange(distanceMeters, radialVelocityMps)) {
            return false;
        }

        // The opposite of getPreset: add the robot's sideways velocity to the shot the shooter would make now. What
        // is left of it sideways is a miss, and the rest is a shot without sideways motion, which the tolerances are for.
        double yawFromTarget = yaw.minus(angleOf(target.minus(origin))).getRadians();
        double horizontal = velocity * Math.cos(pitch.getRadians());
        ShotVector shot = new ShotVector(
                horizontal * Math.cos(yawFromTarget),
                horizontal * Math.sin(yawFromTarget) + tangentialVelocityMps,
                velocity * Math.sin(pitch.getRadians()));

        // Seen from above the ball flies straight, so it passes the target this far to the side
        double towardTargetMps = shot.forward() + radialVelocityMps;
        if (towardTargetMps <= 0 || Math.abs(shot.sideways()) / towardTargetMps * distanceMeters > targetRadiusMeters) {
            return false;
        }

        return isPitchAndVelocityInTolerance(
                new Rotation2d(Math.atan2(shot.up(), shot.forward())), Math.hypot(shot.forward(), shot.up()),
                distanceMeters, radialVelocityMps);
    }

    private boolean isPitchAndVelocityInTolerance(Rotation2d pitch, double velocity, double distanceMeters, double radialVelocityMps) {
        // Calculate the exact center of the sweet spot for this distance
        double idealPitchDeg = getTargetAngle(distanceMeters, radialVelocityMps);
        double idealVelocity = getVelocity(idealPitchDeg, distanceMeters, radialVelocityMps);

        // Fetch the tolerance bounds (the size and tilt of the ellipse), minus this grid cell's fit error
        double velMargin = cellMargin(getCellVelocityMargins(), distanceMeters, radialVelocityMps);
        double pitchMargin = cellMargin(getCellPitchMargins(), distanceMeters, radialVelocityMps);
        double velTolMinus = getToleranceVelNegative(idealPitchDeg, distanceMeters, radialVelocityMps) - velMargin;
        double velTolPlus = getToleranceVelPositive(idealPitchDeg, distanceMeters, radialVelocityMps) - velMargin;
        double angleTolMinus = getToleranceAngleNegative(idealPitchDeg, distanceMeters, radialVelocityMps) - pitchMargin;
        double angleTolPlus = getToleranceAnglePositive(idealPitchDeg, distanceMeters, radialVelocityMps) - pitchMargin;
        double ellipseAngleRad = Math.toRadians(getToleranceEllipseAngle(idealPitchDeg, distanceMeters, radialVelocityMps));

        // Calculate how far off we are from the ideal center
        double deltaVel = velocity - idealVelocity;
        double deltaPitch = pitch.getDegrees() - idealPitchDeg;

        // Rotate our deltas into the ellipse's own axes. The simulator tilts the ellipse by rotating
        // (pitch, velocity) by +ellipseAngle, so undo that here: rotate by -ellipseAngle.
        double cosA = Math.cos(ellipseAngleRad);
        double sinA = Math.sin(ellipseAngleRad);

        double xAligned = (deltaVel * cosA) - (deltaPitch * sinA);  // velocity axis
        double yAligned = (deltaVel * sinA) + (deltaPitch * cosA);  // pitch axis

        // Select the correct asymmetric bounds depending on which quadrant we are in
        double rx = (xAligned > 0) ? velTolPlus : velTolMinus;
        double ry = (yAligned > 0) ? angleTolPlus : angleTolMinus;

        // Prevent division by zero if bounds are perfectly zero
        if (rx <= 0.0001 || ry <= 0.0001) {
            return false;
        }

        // Evaluate the core ellipse equation
        return Math.pow(xAligned / rx, 2) + Math.pow(yAligned / ry, 2) <= 1.0;
    }

    // =========================================================================
    // INTERNAL KINEMATICS HELPERS
    // =========================================================================

    /** Chain rule: d(pitch)/dt = d(pitch)/d(distance) * d(distance)/dt + d(pitch)/d(radialVelocity) * d(radialVelocity)/dt. */
    private double getPitchVelocity(double distanceMeters, double radialVelocityMps, double distanceRateMps, double radialAccelerationMpsSq) {
        double dAngleDistanceRad = Math.toRadians(getAngleDerivativeDistance(distanceMeters, radialVelocityMps));
        double dAngleRadialVelocityRad = Math.toRadians(getAngleDerivativeRadialVelocity(distanceMeters, radialVelocityMps));

        return (dAngleDistanceRad * distanceRateMps) + (dAngleRadialVelocityRad * radialAccelerationMpsSq);
    }

    /** Same chain rule as getPitchVelocity, for the flywheel speed. */
    private double getVelocityAcceleration(double pitch, double distanceMeters, double radialVelocityMps, double distanceRateMps, double radialAccelerationMpsSq) {
        double dVelocityDistance = getVelocityDerivativeDistance(pitch, distanceMeters, radialVelocityMps);
        double dVelocityRadialVelocity = getVelocityDerivativeRadialVelocity(pitch, distanceMeters, radialVelocityMps);

        return (dVelocityDistance * distanceRateMps) + (dVelocityRadialVelocity * radialAccelerationMpsSq);
    }

    /** The velocity the shooter gives the ball, in parts: toward the target, to the left and up (m/s). */
    private record ShotVector(double forward, double sideways, double up) {

        /** A straight shot at this pitch and speed, with this much sideways velocity added. */
        static ShotVector of(double pitchDegrees, double speed, double sideways) {
            double pitch = Math.toRadians(pitchDegrees);
            return new ShotVector(speed * Math.cos(pitch), sideways, speed * Math.sin(pitch));
        }

        double horizontal() { return Math.hypot(forward, sideways); }
        double pitchDegrees() { return Math.toDegrees(Math.atan2(up, horizontal())); }
        double speed() { return Math.hypot(horizontal(), up); }
        /** From the direction to the target, in radians. */
        double yaw() { return Math.atan2(sideways, forward); }

        /** How fast this vector changes, when the straight shot's pitch (rad/s) and speed and the sideways velocity do. */
        ShotVector rate(double pitchRate, double speedRate, double sidewaysRate) {
            double straightSpeed = Math.hypot(forward, up);
            return new ShotVector(
                    speedRate * forward / straightSpeed - up * pitchRate,
                    sidewaysRate,
                    speedRate * up / straightSpeed + forward * pitchRate);
        }

        double horizontalRate(ShotVector rate) { return (forward * rate.forward + sideways * rate.sideways) / horizontal(); }
        /** In rad/s, like yawRate. */
        double pitchRate(ShotVector rate) { return (horizontal() * rate.up - up * horizontalRate(rate)) / (speed() * speed()); }
        double yawRate(ShotVector rate) { return (forward * rate.sideways - sideways * rate.forward) / (horizontal() * horizontal()); }
        double speedRate(ShotVector rate) { return (horizontal() * horizontalRate(rate) + up * rate.up) / speed(); }
    }

    /** The optimal pitch, held within the pivot's limits (getAngle alone can ask for more than the pivot can reach). */
    private double getTargetAngle(double distanceMeters, double radialVelocityMps) {
        return clamp(getAngle(distanceMeters, radialVelocityMps), getMinAngle(), getMaxAngle());
    }

    private static double clamp(double value, double min, double max) {
        return Math.max(min, Math.min(max, value));
    }

    /**
     * The direction a vector points in. Used instead of Translation2d.getAngle(), which returns a Rotation2d in
     * WPILib 2026 but an Optional in 2027. A zero vector gives 0 degrees.
     */
    private static Rotation2d angleOf(Translation2d vector) {
        return new Rotation2d(vector.getX(), vector.getY());
    }

    /**
     * Decomposes a global field-relative vector into target-relative radial and tangential components.
     *
     * @return A Translation2d where:
     *         X = Radial component (Positive = towards target, Negative = away), matching the simulator.
     *         Y = Tangential component (Positive = strafing left, Negative = strafing right).
     */
    private static Translation2d decomposeVelocity(
            Translation2d origin,
            Translation2d target,
            Translation2d globalVector) {

        Translation2d robotToTarget = target.minus(origin);
        Rotation2d angleToTarget = angleOf(robotToTarget);

        Translation2d standardRelativeVector = globalVector.rotateBy(angleToTarget.unaryMinus());

        return new Translation2d(
                standardRelativeVector.getX(),
                standardRelativeVector.getY()
        );
    }
}`;

  return code;
}

/** A per-cell table as a Java array initialiser, one row per distance cell. */
function javaTable(rows: number[][], distances: number[]): string {
  return rows.map((row, i) => `            {${row.map((v) => v.toFixed(3)).join(", ")}}, // ${distances[i]} to ${distances[i + 1]} m`).join("\n");
}

/** Median and largest of a per-cell margin table, over the cells the robot shoots in. */
function describeMargins(rows: number[][], cells: string[]): string {
  const values = rows.flatMap((row, i) => row.filter((_, j) => cells[i]?.[j] === "1")).sort((a, b) => a - b);
  if (values.length === 0) return "none";
  return `median ${values[Math.floor(values.length / 2)].toFixed(3)}, largest ${values[values.length - 1].toFixed(3)}`;
}

function buildGeneratedCode(
  models: any,
  sharedConfig: SharedConfig,
  totalPoints: number,
  grid: SweepGrid,
  year: WpilibYear,
): string {
  const hasData = !!models.normal;
  const getEq = (m: any, d: number | null) => hasData ? generateEquation(m, d) : "0.0";
  const getD1 = (m: any, d: number | null, v: 'd' | 'vr') => hasData ? generateDerivativeEquation(m, d, v) : "0.0";

  const resolutionDisplay = sharedConfig.resolutionMode ?? "Unknown";
  
  // Extract configuration subgroups for cleaner template literals
  const aero = sharedConfig.aerodynamics;
  const hw = sharedConfig.hardware;
  const cost = sharedConfig.cost;
  const origin = sharedConfig.origin;
  const target = sharedConfig.target;

  // Conditionally build the custom cost details block
  const customCostDetails = cost.preset === "CUSTOM" 
    ? `\n//   * Robustness Wt:        ${cost.robustnessWeight}` +
      `\n//   * Init Vel Wt:          ${cost.initialVelocityWeight}` +
      `\n//   * Impact Vel Wt:        ${cost.impactVelocityWeight}` +
      `\n//   * Flight Time Wt:       ${cost.timeOfFlightWeight}` +
      `\n//   * Entry Angle Wt:       ${cost.entryAngleWeight}` +
      `\n//   * Target Impact Angle:  ${cost.targetImpactAngle}°`
    : "";

  const shotCount = grid.shotCells.join("").split("").filter((c) => c === "1").length;
  const cellCount = grid.shotCells.join("").length;

  let javaCode = `${javaHeader(year)}

// THIS FILE IS AUTO-GENERATED BY THE SHOOTER SIMULATOR. DO NOT EDIT MANUALLY.
//
// ==========================================================
// FRC ${year} - Kinematics Simulation Profile
// ==========================================================
// Dataset Statistics:
// - Total Simulated Points: ${totalPoints.toLocaleString()}
// - Simulator Resolution:   ${resolutionDisplay}
// - Valid Distance:         ${grid.distances[0]} to ${grid.distances[grid.distances.length - 1]} m
// - Valid Radial Velocity:  ${grid.radialVelocities[0]} to ${grid.radialVelocities[grid.radialVelocities.length - 1]} m/s (positive = toward target)
// - Grid Cells With Shot:   ${shotCount} of ${cellCount} (SHOT_CELLS below; never shoots in the others)
//
// Tolerances are reduced by the fit's error in each cell, measured against the simulator at its
// corners and centre (CELL_*_MARGINS below):
// - Velocity:               ${describeMargins(grid.cellVelocityMargins, grid.shotCells)} m/s
// - Pitch:                  ${describeMargins(grid.cellPitchMargins, grid.shotCells)}°
//
// Environment & Target:
// - Initial Height:         ${origin.initialY} m
// - Target Height:          ${target.center.y} m
// - Target Radius:          ${target.radius} m
//
// Aerodynamics:
// - Projectile Shape:       ${aero.shape}
// - Mass (kg):              ${aero.mass}
// - Radius (m):             ${aero.radius}${aero.shape === "RING" ? `\n// - Inner Radius (m):       ${aero.innerRadius}` : ""}
// - Drag Coefficient:       ${aero.dragCoeff}
// - ${aero.shape === "BALL" ? `Spin (rps per m/s):     ${aero.spinRPSPerMS}` : `Lift Coefficient:       ${liftCoeffOf(aero)}`}
//
// Hardware Limits:
// - Flywheel Velocity:      ${hw.minVel} to ${hw.maxVel} m/s
// - Pivot Angle:            ${hw.minAngle}° to ${hw.maxAngle}°
// - Velocity Error Margin:  ±${hw.velocityError} m/s
// - Angle Error Margin:     ±${hw.angleError}°
//
// Optimizer / Cost Config:
// - Active Preset:          ${cost.preset}${customCostDetails}
// ==========================================================
public class GeneratedShooterModel extends ShootingModel {

    @Override
    protected double getMinAngle() { return ${sharedConfig.hardware.minAngle}; }

    @Override
    protected double getMaxAngle() { return ${sharedConfig.hardware.maxAngle}; }

    @Override
    protected double getMinFlywheelVelocity() { return ${sharedConfig.hardware.minVel}; }

    @Override
    protected double getMaxFlywheelVelocity() { return ${sharedConfig.hardware.maxVel}; }

    @Override
    protected double getTargetRadius() { return ${sharedConfig.target.radius}; }

    @Override
    protected double[] getGridDistances() { return GRID_DISTANCES; }

    @Override
    protected double[] getGridRadialVelocities() { return GRID_RADIAL_VELOCITIES; }

    @Override
    protected String[] getShotCells() { return SHOT_CELLS; }

    @Override
    protected double[][] getCellVelocityMargins() { return CELL_VELOCITY_MARGINS; }

    @Override
    protected double[][] getCellPitchMargins() { return CELL_PITCH_MARGINS; }

    private static final double[] GRID_DISTANCES = {${grid.distances.join(", ")}};

    private static final double[] GRID_RADIAL_VELOCITIES = {${grid.radialVelocities.join(", ")}};

    // One row per cell between consecutive distances, one character per cell between consecutive radial
    // velocities: '1' = the simulator found a safe shot at its four corners and its centre.
    private static final String[] SHOT_CELLS = {
${grid.shotCells.map((row, i) => `            "${row}", // ${grid.distances[i]} to ${grid.distances[i + 1]} m`).join("\n")}
    };

    // Per cell (same layout): the fit's measured error, taken off the velocity tolerances (m/s).
    private static final double[][] CELL_VELOCITY_MARGINS = {
${javaTable(grid.cellVelocityMargins, grid.distances)}
    };

    // Per cell (same layout): the fit's measured error, taken off the pitch tolerances (degrees).
    private static final double[][] CELL_PITCH_MARGINS = {
${javaTable(grid.cellPitchMargins, grid.distances)}
    };
`;

  // Dynamically generate all kinematic equations based on VAR_KEYS
  for (const key of VAR_KEYS) {
    const config = TARGET_VARIABLES[key];
    const Name = key.charAt(0).toUpperCase() + key.slice(1);
    const hasDerivatives = !!config.derivative;
    
    javaCode += `\n    // === ${config.name.toUpperCase()} TARGETS ===\n`;

    if (config.isBoundaryAxis) {
      javaCode += `
    @Override
    public double get${Name}(double d, double vr) {
        return ${getEq(models.normal?.models[key], models.normal?.degrees[key])};
    }`;

      if (hasDerivatives) {
        javaCode += `
    @Override
    public double get${Name}DerivativeDistance(double d, double vr) {
        return ${getD1(models.normal?.models[key], models.normal?.degrees[key], 'd')};
    }
    @Override
    public double get${Name}DerivativeRadialVelocity(double d, double vr) {
        return ${getD1(models.normal?.models[key], models.normal?.degrees[key], 'vr')};
    }`;
      }
      javaCode += `\n`;
    } else {
      const regimes = ['Normal', 'MinAngle', 'MaxAngle'] as const;
      const modelKeys = ['normal', 'min', 'max'] as const;

      for (let i = 0; i < regimes.length; i++) {
        const r = regimes[i];
        const mk = modelKeys[i];
        javaCode += `
    @Override
    public double get${Name}${r}(double d, double vr) {
        return ${getEq(models[mk]?.models[key], models[mk]?.degrees[key])};
    }`;

        if (hasDerivatives) {
          javaCode += `
    @Override
    public double get${Name}${r}DerivativeDistance(double d, double vr) {
        return ${getD1(models[mk]?.models[key], models[mk]?.degrees[key], 'd')};
    }
    @Override
    public double get${Name}${r}DerivativeRadialVelocity(double d, double vr) {
        return ${getD1(models[mk]?.models[key], models[mk]?.degrees[key], 'vr')};
    }`;
        }
        javaCode += `\n`;
      }
    }
  }

  javaCode += `}`;
  return javaCode;
}

// ── Component ──────────────────────────────────────────────────────────────

const WPILIB_YEARS: WpilibYear[] = ["2026", "2027"];

type Tab = "preset" | "model" | "generated" | "mechanism" | "logger";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "preset", label: "ShootingPreset.java", icon: "📦" },
  { id: "model", label: "ShootingModel.java", icon: "📐" },
  { id: "generated", label: "GeneratedShooterModel.java", icon: "⚙️" },
  { id: "mechanism", label: "ShooterMechanism.java", icon: "🔧" },
  { id: "logger", label: "ShotLogger.java", icon: "📝" },
];

export default function CodeExporter({
  models,
  sharedConfig,
  datasetCounts,
  sweepGrid = EMPTY_GRID,
  mechanism = null,
}: Props) {
  const [tab, setTab] = useState<Tab>("generated");
  const [year, setYear] = usePersistedState<WpilibYear>("export_wpilibYear", "2027");
  const [copied, setCopied] = useState(false);
  
  const hasData = !!models.normal;

  // Calculate total points here so we can pass it into the code generator
  const totalPoints = (datasetCounts?.normal ?? 0) + (datasetCounts?.min ?? 0) + (datasetCounts?.max ?? 0);

  const codes = useMemo(() => ({
    preset: buildPresetCode(year),
    model: buildAbstractModelCode(year),
    generated: buildGeneratedCode(models, sharedConfig, totalPoints, sweepGrid, year),
    mechanism: buildMechanismCode(mechanism ?? UNCALIBRATED_MECHANISM, year),
    logger: buildShotLoggerCode(year),
  }), [models, sharedConfig, totalPoints, sweepGrid, mechanism, year]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(codes[tab]);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="code-exporter-wrapper">
      
      {/* Top Bar Navigation */}
      <div className="exporter-header">
        
        {/* Pills Tab Selector */}
        <div className="exporter-tabs">
          {TABS.map(({ id, label, icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`tab-btn ${tab === id ? 'active' : ''}`}
            >
              <span>{icon}</span>
              {label}
            </button>
          ))}
        </div>

        <div className="exporter-actions">
          {/* WPILib renamed its packages in 2027, so the code differs per season */}
          <div className="segmented compact" role="radiogroup" aria-label="WPILib version">
            {WPILIB_YEARS.map((y) => (
              <button key={y} role="radio" aria-checked={year === y} className="segment" onClick={() => setYear(y)}>
                WPILib {y}
              </button>
            ))}
          </div>

          {/* Copy Button */}
          <button
            onClick={handleCopy}
            className={`copy-btn ${copied ? 'copied' : ''}`}
          >
            {copied ? "✓ Copied" : "Copy Source"}
          </button>
        </div>
      </div>

      {/* Code Display Area */}
      <pre className="code-display">
        <code>
          {codes[tab]}
        </code>
      </pre>

      {/* Dashboard Status Footer */}
      <div className="exporter-footer">
        <div className="status-group">
          <div className={`status-dot ${hasData ? 'calibrated' : 'waiting'}`} />
          <span className={`status-text ${hasData ? 'calibrated' : 'waiting'}`}>
            {hasData ? "SYSTEM SIMULATED" : "AWAITING SIMULATION DATA"}
          </span>
        </div>
        
        <div className="footer-metrics">
          <span title="ShooterMechanism.java: hood angle and wheel speed from the Calibration tab">
            Hood &amp; wheel:{" "}
            <span className="metric-highlight">
              {mechanism?.source ? `calibrated ${mechanism.source.date}` : "not calibrated (hood = pitch, wheel = exit speed)"}
            </span>
          </span>
          {hasData && (
            <span>
              Total Dataset: <span className="metric-highlight">{totalPoints.toLocaleString()} points</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}