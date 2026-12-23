package com.shooting_simulator.robot;

import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;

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

    // =========================================================================
    // OPTIMAL ANGLE TARGETS
    // =========================================================================

    public abstract double getAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getAngleDerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double getAngleDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);

    // =========================================================================
    // OPTIMAL VELOCITY TARGETS
    // =========================================================================

    public abstract double getVelocityNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getVelocity(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getVelocityMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getVelocityMaxAngle(distanceMeters, radialVelocityMps);
        return getVelocityNormal(distanceMeters, radialVelocityMps);
    }

    public abstract double getVelocityNormalDerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMinAngleDerivativeDistance(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMaxAngleDerivativeDistance(double distanceMeters, double radialVelocityMps);

    public double getVelocityDerivativeDistance(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getVelocityMinAngleDerivativeDistance(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getVelocityMaxAngleDerivativeDistance(distanceMeters, radialVelocityMps);
        return getVelocityNormalDerivativeDistance(distanceMeters, radialVelocityMps);
    }

    public abstract double getVelocityNormalDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMinAngleDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);
    public abstract double getVelocityMaxAngleDerivativeRadialVelocity(double distanceMeters, double radialVelocityMps);

    public double getVelocityDerivativeRadialVelocity(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getVelocityMinAngleDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getVelocityMaxAngleDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
        return getVelocityNormalDerivativeRadialVelocity(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // FLIGHT TIME TARGETS
    // =========================================================================

    public abstract double getFlightTimeNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getFlightTimeMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getFlightTimeMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getFlightTime(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getFlightTimeMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getFlightTimeMaxAngle(distanceMeters, radialVelocityMps);
        return getFlightTimeNormal(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // POS VELOCITY TOLERANCE TARGETS
    // =========================================================================

    public abstract double getToleranceVelPositiveNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceVelPositiveMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceVelPositiveMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getToleranceVelPositive(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getToleranceVelPositiveMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getToleranceVelPositiveMaxAngle(distanceMeters, radialVelocityMps);
        return getToleranceVelPositiveNormal(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // NEG VELOCITY TOLERANCE TARGETS
    // =========================================================================

    public abstract double getToleranceVelNegativeNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceVelNegativeMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceVelNegativeMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getToleranceVelNegative(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getToleranceVelNegativeMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getToleranceVelNegativeMaxAngle(distanceMeters, radialVelocityMps);
        return getToleranceVelNegativeNormal(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // POS ANGLE TOLERANCE TARGETS
    // =========================================================================

    public abstract double getToleranceAnglePositiveNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceAnglePositiveMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceAnglePositiveMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getToleranceAnglePositive(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getToleranceAnglePositiveMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getToleranceAnglePositiveMaxAngle(distanceMeters, radialVelocityMps);
        return getToleranceAnglePositiveNormal(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // NEG ANGLE TOLERANCE TARGETS
    // =========================================================================

    public abstract double getToleranceAngleNegativeNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceAngleNegativeMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceAngleNegativeMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getToleranceAngleNegative(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getToleranceAngleNegativeMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getToleranceAngleNegativeMaxAngle(distanceMeters, radialVelocityMps);
        return getToleranceAngleNegativeNormal(distanceMeters, radialVelocityMps);
    }

    // =========================================================================
    // ELLIPSE ANGLE TOLERANCE TARGETS
    // =========================================================================

    public abstract double getToleranceEllipseAngleNormal(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceEllipseAngleMinAngle(double distanceMeters, double radialVelocityMps);
    public abstract double getToleranceEllipseAngleMaxAngle(double distanceMeters, double radialVelocityMps);

    public double getToleranceEllipseAngle(double angle, double distanceMeters, double radialVelocityMps) {
        if (angle <= getMinAngle()) return getToleranceEllipseAngleMinAngle(distanceMeters, radialVelocityMps);
        if (angle >= getMaxAngle()) return getToleranceEllipseAngleMaxAngle(distanceMeters, radialVelocityMps);
        return getToleranceEllipseAngleNormal(distanceMeters, radialVelocityMps);
    }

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
            Translation2d target
    ) {
        double realDistanceMeters = origin.getDistance(target);

        Translation2d decomposedVelocity = decomposeVelocity(origin, target, originVelocity);
        Translation2d decomposedAcceleration = decomposeVelocity(origin, target, originAcceleration);

        double realRadialVelocityMps = decomposedVelocity.getX();
        double tangentialVelocityMps = decomposedVelocity.getY();
        double tangentialAccelerationMpsSq = decomposedAcceleration.getY();

        // Positive radial velocity means closing in, so distance shrinks: d(distance)/dt = -radialVelocity.
        double realDistanceRateMps = -realRadialVelocityMps;

        // Never evaluate the polynomials outside the sweep they were fitted on: hold the nearest edge.
        boolean inRange = isInRange(realDistanceMeters, realRadialVelocityMps);
        double distanceMeters = clamp(realDistanceMeters, getMinDistance(), getMaxDistance());
        double radialVelocityMps = clamp(realRadialVelocityMps, getMinRadialVelocity(), getMaxRadialVelocity());

        // An input held at an edge doesn't change, so it contributes no feedforward.
        double distanceRateMps = distanceMeters == realDistanceMeters ? realDistanceRateMps : 0;
        double radialAccelerationMpsSq = radialVelocityMps == realRadialVelocityMps ? decomposedAcceleration.getX() : 0;

        // Calculate Base Targets. The pitch is held at the pivot limit when the polynomial asks for more.
        double rawPitchDegrees = getAngle(distanceMeters, radialVelocityMps);
        double pitchDegrees = getTargetAngle(distanceMeters, radialVelocityMps);
        boolean pitchHeld = pitchDegrees != rawPitchDegrees;
        // Never ask for a speed the flywheel can't reach: outside the usable cells the polynomials extrapolate.
        double rawFlywheelVelocityMps = getVelocity(pitchDegrees, distanceMeters, radialVelocityMps);
        double flywheelVelocityMps = clamp(rawFlywheelVelocityMps, getMinFlywheelVelocity(), getMaxFlywheelVelocity());
        boolean flywheelHeld = flywheelVelocityMps != rawFlywheelVelocityMps;
        double flightTimeSeconds = getFlightTime(pitchDegrees, distanceMeters, radialVelocityMps);

        // Multivariable Chain Rule for Time Derivatives (d/dt)
        // A pitch held at the pivot limit doesn't move, so it gets no feedforward.
        double pitchVelRadPerSec = pitchHeld ? 0 : getPitchVelocity(distanceMeters, radialVelocityMps, distanceRateMps, radialAccelerationMpsSq);
        // Likewise a flywheel speed held at its limit.
        double flywheelAccelerationMpsSq = flywheelHeld ? 0 : getVelocityAcceleration(pitchDegrees, distanceMeters, radialVelocityMps, distanceRateMps, radialAccelerationMpsSq);

        // Tangential Yaw Calculation (Isolating lateral drift). Yaw is pure geometry, so it uses the real distance.
        Rotation2d angleToTarget = angleOf(target.minus(origin));
        Translation2d lateralDrift = new Translation2d(0, tangentialVelocityMps * flightTimeSeconds).rotateBy(angleToTarget);

        // Aim upstream to cancel the drift
        Translation2d effectiveTarget = target.minus(lateralDrift);
        Rotation2d yaw = angleOf(effectiveTarget.minus(origin));

        double yawVelocityRadPerSec = getYawVelocity(realDistanceMeters, realDistanceRateMps, tangentialVelocityMps, tangentialAccelerationMpsSq, flightTimeSeconds);

        return new ShootingPreset(
                Rotation2d.fromDegrees(pitchDegrees),
                yaw,
                flywheelVelocityMps,
                pitchVelRadPerSec,
                yawVelocityRadPerSec,
                flywheelAccelerationMpsSq,
                flightTimeSeconds,
                inRange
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

        // Evaluate both sub-tolerances
        return isPitchAndVelocityInTolerance(pitch, velocity, distanceMeters, radialVelocityMps) &&
                isYawInTolerance(pitch, yaw, origin, target, distanceMeters, radialVelocityMps, tangentialVelocityMps, targetRadiusMeters);
    }

    private boolean isYawInTolerance(
            Rotation2d pitch,
            Rotation2d yaw,
            Translation2d origin,
            Translation2d target,
            double distanceMeters,
            double radialVelocityMps,
            double tangentialVelocityMps,
            double targetRadiusMeters
    ) {
        // Get flight time to calculate expected lateral drift
        double flightTimeSeconds = getFlightTime(pitch.getDegrees(), distanceMeters, radialVelocityMps);

        // Calculate ideal upstream yaw to cancel tangential momentum
        Rotation2d angleToTarget = angleOf(target.minus(origin));
        Translation2d lateralDrift = new Translation2d(0, tangentialVelocityMps * flightTimeSeconds).rotateBy(angleToTarget);

        Translation2d effectiveTarget = target.minus(lateralDrift);
        Rotation2d idealYaw = angleOf(effectiveTarget.minus(origin));

        // Calculate how much angular error is allowed by the physical target width
        // Using atan2 effectively builds a cone originating from the robot's lens to the edges of the target.
        double allowedYawErrorRad = Math.atan2(targetRadiusMeters, distanceMeters);

        // Compare actual vs ideal
        return Math.abs(yaw.minus(idealYaw).getRadians()) <= allowedYawErrorRad;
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

    private double getYawVelocity(double distanceMeters, double distanceRateMps, double tangentialVelocityMps, double tangentialAccelerationMpsSq, double flightTimeSeconds) {
        // Component 1: Base tracking (rotating to track stationary target while strafing)
        // If we strafe Left (positive), we must rotate Right (negative)
        double baseTrackingRate = -tangentialVelocityMps / distanceMeters;

        // Component 2: The rate of change of our lead angle offset via the quotient rule
        double driftMeters = tangentialVelocityMps * flightTimeSeconds;
        double driftDerivativeMps = tangentialAccelerationMpsSq * flightTimeSeconds;

        double denominator = (distanceMeters * distanceMeters) + (driftMeters * driftMeters);
        double leadAdjustmentRate = ((driftMeters * distanceRateMps) - (driftDerivativeMps * distanceMeters)) / denominator;

        return baseTrackingRate + leadAdjustmentRate;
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
}