package com.shooting_simulator.simulation;

import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.Resolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;

import java.util.List;

public abstract class Chooser {

    protected final TargetConfig target;
    protected final PhysicalValues physicalValues;
    protected final CostWeights costWeights;
    protected final List<Obstacle> obstacles;

    protected final Resolution resolution;

    protected Chooser(TargetConfig target, PhysicalValues physicalValues, CostWeights costWeights, List<Obstacle> obstacles, Resolution resolution) {
        this.target = target;
        this.physicalValues = physicalValues;
        this.costWeights = costWeights;
        this.obstacles = obstacles;
        this.resolution = resolution;
    }

    protected double goldenSectionSearch(double min, double max, boolean isFlat) {
        double phi = (Math.sqrt(5) - 1) / 2;
        double a = min;
        double b = max;

        double x1 = b - phi * (b - a);
        double x2 = a + phi * (b - a);

        double bestAngle = (a + b) / 2.0;
        double bestCost = Double.MAX_VALUE;

        while (Math.abs(b - a) > this.resolution.getAngle()) {
            double cost1 = getCostAtAngle(x1, isFlat);
            double cost2 = getCostAtAngle(x2, isFlat);

            if (cost1 < bestCost) {
                bestCost = cost1;
                bestAngle = x1;
            }

            if (cost2 < bestCost) {
                bestCost = cost2;
                bestAngle = x2;
            }

            if (cost1 < cost2) {
                b = x2;
                x2 = x1;
                x1 = b - phi * (b - a);
            } else {
                a = x1;
                x1 = x2;
                x2 = a + phi * (b - a);
            }
        }

        return bestAngle;
    }

    // Subclasses define how cost is calculated
    protected abstract double getCostAtAngle(double angle, boolean isFlat);

    // =========================================================================
    // TOLERANCE CHECK: shrink the estimate until every shot inside it really hits
    // =========================================================================

    private static final int TOLERANCE_RAYS = 36;
    private static final int TOLERANCE_RAY_STEPS = 12;   // coarse march outward along each ray
    private static final int TOLERANCE_REFINE_STEPS = 5; // then bisect the first miss: to within 1/(12*32) of the estimate
    private static final double TOLERANCE_RAY_GAP_MARGIN = 0.97; // the edge can bulge out slightly between rays

    /**
     * The tolerance estimates are linear, but the real hit region curves and can have holes (an obstacle
     * clipping some shots), so parts of the estimate can miss. This walks outward from the best shot along
     * rays through the ellipse and shrinks it (keeping its shape and tilt) to stop just before the first
     * miss on any ray, minus a small margin for the gaps between rays. A shot counts as a hit only if it still hits with the hardware off by its error
     * margin in any direction. If even the best shot fails that, the tolerance is zero: never shoot.
     * <p>
     * The ellipse is read exactly as the exported robot code reads it (ShootingModel.isPitchAndVelocityInTolerance):
     * its axes are (velocity, pitch) rotated by ellipseAngle, with a separate radius for each side.
     */
    protected Tolerance shrinkUntilEveryShotInsideHits(Trajectory best, Tolerance estimate, TrajectorySolver solver) {
        if (!isHitWithAnyHardwareError(best, estimate, 0, 0, solver)) {
            return new Tolerance(0, 0, 0, 0, estimate.getEllipseAngle());
        }

        double scale = 1; // the largest fraction of the estimate found safe so far, over all rays
        for (int i = 0; i < TOLERANCE_RAYS && scale > 0; i++) {
            double t = 2 * Math.PI * i / TOLERANCE_RAYS;

            double safe = 0;
            for (int k = 1; k <= TOLERANCE_RAY_STEPS; k++) {
                double fraction = scale * k / TOLERANCE_RAY_STEPS;
                if (isHitWithAnyHardwareError(best, estimate, t, fraction, solver)) {
                    safe = fraction;
                    continue;
                }
                double unsafe = fraction;
                for (int r = 0; r < TOLERANCE_REFINE_STEPS; r++) {
                    double mid = (safe + unsafe) / 2;
                    if (isHitWithAnyHardwareError(best, estimate, t, mid, solver)) safe = mid;
                    else unsafe = mid;
                }
                scale = safe;
                break;
            }
        }

        scale *= TOLERANCE_RAY_GAP_MARGIN;
        return new Tolerance(
                estimate.getVelocityPositive() * scale,
                estimate.getVelocityNegative() * scale,
                estimate.getAnglePositive() * scale,
                estimate.getAngleNegative() * scale,
                estimate.getEllipseAngle());
    }

    /**
     * The shot at parametric angle t on the ellipse, {@code fraction} of the way from the center to the edge,
     * hits at all four corners of the hardware error.
     */
    private boolean isHitWithAnyHardwareError(Trajectory best, Tolerance tolerance, double t, double fraction, TrajectorySolver solver) {
        double pitch = best.getInitialShootingVelocity().getAngle().getDegrees();
        double speed = best.getInitialShootingVelocity().getNorm();
        double tilt = Math.toRadians(tolerance.getEllipseAngle());
        double cos = Math.cos(tilt), sin = Math.sin(tilt);

        // In the ellipse's own axes (x = velocity axis, y = pitch axis)
        double x = (Math.cos(t) >= 0 ? tolerance.getVelocityPositive() : tolerance.getVelocityNegative()) * fraction * Math.cos(t);
        double y = (Math.sin(t) >= 0 ? tolerance.getAnglePositive() : tolerance.getAngleNegative()) * fraction * Math.sin(t);

        // Back to (velocity, pitch) offsets: the inverse of the robot's rotation
        double dVelocity = x * cos + y * sin;
        double dPitch = -x * sin + y * cos;

        for (double pitchError : new double[]{-this.physicalValues.angleError, this.physicalValues.angleError}) {
            for (double velocityError : new double[]{-this.physicalValues.velocityError, this.physicalValues.velocityError}) {
                Trajectory shot = solver.simulateTrajectory(
                        speed + dVelocity + velocityError,
                        Rotation2d.fromDegrees(pitch + dPitch + pitchError),
                        false, true, best.isFlat());
                if (!isWithinTarget(shot.getHitSample())) {
                    return false;
                }
            }
        }
        return true;
    }

    /** Lands within the target's radius (not the search tolerance) at an allowed entry angle. */
    private boolean isWithinTarget(Sample hit) {
        if (hit == null) return false;
        double miss = this.target.axis().getErrorAxis(hit.getPosition()) - this.target.axis().getErrorAxis(this.target.center());
        double entry = hit.getVelocity().getAngle().getDegrees();
        return Math.abs(miss) <= this.target.radius() && entry >= this.target.minHitAngle() && entry <= this.target.maxHitAngle();
    }

    public abstract Trajectory getBestTrajectory();
}