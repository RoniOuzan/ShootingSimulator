package com.shooting_simulator.robot;

import com.shooting_simulator.json.SimulationType;
import com.shooting_simulator.simulation.Chooser;
import com.shooting_simulator.simulation.Tolerance;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.TrajectoryCenterChooser;
import com.shooting_simulator.simulation.obstacles.CircleObstacle;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.optimal.TrajectoryOptimalChooser;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Checks the exported tolerance check against the simulator: whenever {@link ShootingModel#willHitTarget}
 * says "shoot", the simulated shot must hit, even with the hardware off by its error margin.
 * <p>
 * The model here returns the chooser's best shot and tolerance as constants instead of fitted polynomials,
 * so this tests how the robot code reads the tolerance (sides, ellipse tilt), not the quality of a fit.
 * <p>
 * Besides the plain setup, the cases include the ones that broke earlier versions of the tolerance check:
 * an obstacle clipping shots inside the ellipse ("lip"), a vertical target, and setups where a side of
 * the estimate is zero or the best shot itself misses with hardware error.
 */
class WillHitTargetTest {

    private static final double PITCH_SPAN = 6, PITCH_STEP = 0.25;        // degrees around the best shot
    private static final double SPEED_SPAN = 0.5, SPEED_STEP = 0.025;     // m/s around the best shot

    private static final Translation2d ORIGIN = new Translation2d(1, 0);
    private static final Translation2d GOAL = new Translation2d(5, 0);

    @ParameterizedTest(name = "{0} {1} d={2} vr={3}")
    @CsvSource({
            "CENTER, plain, 2, 0", "CENTER, plain, 4, 0", "CENTER, plain, 6, 0", "CENTER, plain, 4, 1.5", "CENTER, plain, 4, -1.5",
            "OPTIMAL, plain, 2, 0", "OPTIMAL, plain, 4, 0", "OPTIMAL, plain, 6, 0", "OPTIMAL, plain, 4, 1.5", "OPTIMAL, plain, 4, -1.5",
            "OPTIMAL, plain, 1.5, 0", "OPTIMAL, plain, 2.5, 1.5",
            "OPTIMAL, plain, 6, -3",    // close to the flywheel's limit
            "CENTER, lip, 1.5, 1.5",    // the best shot itself misses with hardware error, so the tolerance is zero
            "CENTER, lip, 1.5, 0",
            "CENTER, lip, 2.5, 1.5",    // the obstacle clips shots inside the ellipse
            "OPTIMAL, lip, 1.5, 0", "OPTIMAL, lip, 3.5, -3",
            "CENTER, vertical, 6.5, 3",
            "OPTIMAL, vertical, 3.5, 3",
    })
    void saysShootOnlyWhenTheSimulatedShotHits(String mode, String setup, double distance, double radialVelocity) {
        PhysicalValues ball = defaultBall();
        TargetConfig target = setup.equals("vertical")
                ? new TargetConfig(new Translation2d(0, TARGET_HEIGHT), TARGET_RADIUS, TargetAxis.VERTICAL, -60, 20)
                : target();
        List<Obstacle> obstacles = setup.equals("lip")
                ? List.of(new CircleObstacle("lip", "lip", new Translation2d(-0.45, TARGET_HEIGHT + 0.15), 0.08))
                : List.of();

        Chooser chooser = SimulationType.valueOf(mode).create(shooterAt(distance, radialVelocity), target, ball, balancedCost(), obstacles, "FAST");
        Trajectory best = chooser.getBestTrajectory();
        assertNotNull(best, "the chooser must find a shot");

        double bestPitch = best.getInitialShootingVelocity().getAngle().getDegrees();
        double bestSpeed = best.getInitialShootingVelocity().getNorm();
        ShootingModel model = new ConstantModel(bestPitch, bestSpeed, best.getHitSample().getTime(), best.getTolerance(), ball);
        // Same simulation settings (and obstacles) the chooser used
        TrajectorySolver solver = chooser instanceof TrajectoryCenterChooser center ? center.getBuilder()
                : ((TrajectoryOptimalChooser) chooser).getCenterBuilder();

        int saidShoot = 0;
        for (double dPitch = -PITCH_SPAN; dPitch <= PITCH_SPAN + 1e-9; dPitch += PITCH_STEP) {
            for (double dSpeed = -SPEED_SPAN; dSpeed <= SPEED_SPAN + 1e-9; dSpeed += SPEED_STEP) {
                double pitch = bestPitch + dPitch, speed = bestSpeed + dSpeed;
                if (!model.willHitTarget(Rotation2d.fromDegrees(pitch), new Rotation2d(), speed, ORIGIN, new Translation2d(), GOAL, TARGET_RADIUS)) {
                    continue;
                }
                saidShoot++;

                // The real pitch and speed can each be off by the hardware error margin.
                for (double pitchError : new double[]{-ball.angleError, 0, ball.angleError}) {
                    for (double speedError : new double[]{-ball.velocityError, 0, ball.velocityError}) {
                        Trajectory shot = solver.simulateTrajectory(speed + speedError, Rotation2d.fromDegrees(pitch + pitchError), false, true, best.isFlat());
                        assertTrue(hits(shot, target), String.format(
                                "willHitTarget said shoot at pitch %+.2f deg, speed %+.3f m/s from the best shot (%s), "
                                        + "but with hardware error (%+.1f deg, %+.1f m/s) the ball lands %s",
                                dPitch, dSpeed, best.getTolerance(), pitchError, speedError, describe(shot, target)));
                    }
                }
            }
        }
        boolean bestIsSafe = best.getTolerance().getVelocityPositive() > 0;
        assertEquals(bestIsSafe, saidShoot > 0, "the robot says shoot at the best shot exactly when it has a nonzero tolerance");
    }

    private static boolean hits(Trajectory shot, TargetConfig target) {
        Sample hit = shot.getHitSample();
        if (hit == null) return false;
        double miss = target.axis().getErrorAxis(hit.getPosition()) - target.axis().getErrorAxis(target.center());
        double entry = hit.getVelocity().getAngle().getDegrees();
        return Math.abs(miss) <= target.radius() && entry >= target.minHitAngle() && entry <= target.maxHitAngle();
    }

    private static String describe(Trajectory shot, TargetConfig target) {
        Sample hit = shot.getHitSample();
        if (hit == null) return "nowhere (never reaches the target height)";
        double miss = target.axis().getErrorAxis(hit.getPosition()) - target.axis().getErrorAxis(target.center());
        return String.format("%+.3f m from the center (radius %.2f), entry %.1f deg", miss, target.radius(), hit.getVelocity().getAngle().getDegrees());
    }

    /** A model that always returns one shot and its tolerance, with no slopes. Valid everywhere. */
    static class ConstantModel extends ShootingModel {
        private final double pitch, speed, flightTime;
        private final Tolerance tolerance;
        private final PhysicalValues limits;

        ConstantModel(double pitch, double speed, double flightTime, Tolerance tolerance, PhysicalValues limits) {
            this.pitch = pitch;
            this.speed = speed;
            this.flightTime = flightTime;
            this.tolerance = tolerance;
            this.limits = limits;
        }

        @Override protected double getMaxAngle() { return limits.maxAngle; }
        @Override protected double getMinAngle() { return limits.minAngle; }
        @Override protected double getMinFlywheelVelocity() { return limits.minVel; }
        @Override protected double getMaxFlywheelVelocity() { return limits.maxVel; }
        @Override protected double getTargetRadius() { return TARGET_RADIUS; }
        @Override protected double[] getGridDistances() { return new double[]{0, 100}; }
        @Override protected double[] getGridRadialVelocities() { return new double[]{-100, 100}; }
        @Override protected String[] getShotCells() { return new String[]{"1"}; }
        @Override protected double[][] getCellVelocityMargins() { return new double[][]{{0}}; }
        @Override protected double[][] getCellPitchMargins() { return new double[][]{{0}}; }

        @Override public double getAngle(double d, double vr) { return pitch; }
        @Override public double getAngleDerivativeDistance(double d, double vr) { return 0; }
        @Override public double getAngleDerivativeRadialVelocity(double d, double vr) { return 0; }

        @Override public double getVelocityNormal(double d, double vr) { return speed; }
        @Override public double getVelocityMinAngle(double d, double vr) { return speed; }
        @Override public double getVelocityMaxAngle(double d, double vr) { return speed; }
        @Override public double getVelocityNormalDerivativeDistance(double d, double vr) { return 0; }
        @Override public double getVelocityMinAngleDerivativeDistance(double d, double vr) { return 0; }
        @Override public double getVelocityMaxAngleDerivativeDistance(double d, double vr) { return 0; }
        @Override public double getVelocityNormalDerivativeRadialVelocity(double d, double vr) { return 0; }
        @Override public double getVelocityMinAngleDerivativeRadialVelocity(double d, double vr) { return 0; }
        @Override public double getVelocityMaxAngleDerivativeRadialVelocity(double d, double vr) { return 0; }

        @Override public double getFlightTimeNormal(double d, double vr) { return flightTime; }
        @Override public double getFlightTimeMinAngle(double d, double vr) { return flightTime; }
        @Override public double getFlightTimeMaxAngle(double d, double vr) { return flightTime; }

        @Override public double getToleranceVelPositiveNormal(double d, double vr) { return tolerance.getVelocityPositive(); }
        @Override public double getToleranceVelPositiveMinAngle(double d, double vr) { return tolerance.getVelocityPositive(); }
        @Override public double getToleranceVelPositiveMaxAngle(double d, double vr) { return tolerance.getVelocityPositive(); }
        @Override public double getToleranceVelNegativeNormal(double d, double vr) { return tolerance.getVelocityNegative(); }
        @Override public double getToleranceVelNegativeMinAngle(double d, double vr) { return tolerance.getVelocityNegative(); }
        @Override public double getToleranceVelNegativeMaxAngle(double d, double vr) { return tolerance.getVelocityNegative(); }
        @Override public double getToleranceAnglePositiveNormal(double d, double vr) { return tolerance.getAnglePositive(); }
        @Override public double getToleranceAnglePositiveMinAngle(double d, double vr) { return tolerance.getAnglePositive(); }
        @Override public double getToleranceAnglePositiveMaxAngle(double d, double vr) { return tolerance.getAnglePositive(); }
        @Override public double getToleranceAngleNegativeNormal(double d, double vr) { return tolerance.getAngleNegative(); }
        @Override public double getToleranceAngleNegativeMinAngle(double d, double vr) { return tolerance.getAngleNegative(); }
        @Override public double getToleranceAngleNegativeMaxAngle(double d, double vr) { return tolerance.getAngleNegative(); }
        @Override public double getToleranceEllipseAngleNormal(double d, double vr) { return tolerance.getEllipseAngle(); }
        @Override public double getToleranceEllipseAngleMinAngle(double d, double vr) { return tolerance.getEllipseAngle(); }
        @Override public double getToleranceEllipseAngleMaxAngle(double d, double vr) { return tolerance.getEllipseAngle(); }
    }
}
