package com.shooting_simulator.robot;

import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.api.Test;

import java.util.function.DoubleBinaryOperator;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Tests the exported robot code: {@link ShootingModel} (the template from CodeExporter.tsx) with the
 * checked-in {@link GeneratedShooterModel}. These run without the simulator, so they check the
 * export math itself: generated derivatives and the chain-rule feedforward in getPreset.
 */
class ShootingModelTest {

    private static final double H = 1e-4;
    private static final double[] DISTANCES = {1, 2, 3, 4, 5, 6};
    private static final double[] RADIAL_VELOCITIES = {-2, -1, 0, 1, 2};

    private final GeneratedShooterModel model = new GeneratedShooterModel();

    // ── Generated derivatives must be the derivatives of the generated polynomials ──────────────

    @Test
    void angleDerivativesMatchFiniteDifferences() {
        assertPartials("angle", model::getAngle, model::getAngleDerivativeDistance, model::getAngleDerivativeRadialVelocity);
    }

    @Test
    void velocityDerivativesMatchFiniteDifferencesInEveryRegime() {
        assertPartials("velocity normal", model::getVelocityNormal,
                model::getVelocityNormalDerivativeDistance, model::getVelocityNormalDerivativeRadialVelocity);
        assertPartials("velocity min-angle", model::getVelocityMinAngle,
                model::getVelocityMinAngleDerivativeDistance, model::getVelocityMinAngleDerivativeRadialVelocity);
        assertPartials("velocity max-angle", model::getVelocityMaxAngle,
                model::getVelocityMaxAngleDerivativeDistance, model::getVelocityMaxAngleDerivativeRadialVelocity);
    }

    private static void assertPartials(String name, DoubleBinaryOperator f, DoubleBinaryOperator dfdd, DoubleBinaryOperator dfdvr) {
        for (double d : DISTANCES) {
            for (double vr : RADIAL_VELOCITIES) {
                double numericD = (f.applyAsDouble(d + H, vr) - f.applyAsDouble(d - H, vr)) / (2 * H);
                double numericVr = (f.applyAsDouble(d, vr + H) - f.applyAsDouble(d, vr - H)) / (2 * H);
                assertEquals(numericD, dfdd.applyAsDouble(d, vr), tolerance(numericD), name + " ∂/∂d at d=" + d + ", vr=" + vr);
                assertEquals(numericVr, dfdvr.applyAsDouble(d, vr), tolerance(numericVr), name + " ∂/∂vr at d=" + d + ", vr=" + vr);
            }
        }
    }

    private static double tolerance(double expected) {
        return 1e-5 * Math.max(1, Math.abs(expected));
    }

    // ── getPreset ───────────────────────────────────────────────────────────────────────────────

    private static final Translation2d TARGET = new Translation2d(5, 0);

    @Test
    void standingStillAimsStraightAtTargetWithNoFeedforward() {
        ShootingPreset p = model.getPreset(new Translation2d(1, 1), new Translation2d(), new Translation2d(), TARGET);
        double distance = new Translation2d(1, 1).getDistance(TARGET);

        assertEquals(model.getAngle(distance, 0), p.getPitch().getDegrees(), 1e-9);
        assertEquals(TARGET.minus(new Translation2d(1, 1)).getAngle().getDegrees(), p.getYaw().getDegrees(), 1e-9);
        assertEquals(0, p.getDPitch(), 1e-12);
        assertEquals(0, p.getDYaw(), 1e-12);
        assertEquals(0, p.getDVelocity(), 1e-12);
        assertTrue(p.getFlightTime() > 0);
        assertTrue(p.isInRange());
    }

    // ── Valid range: never evaluate the polynomials outside the fitted sweep ────────────────────

    @Test
    void beyondMaxDistanceHoldsTheEdgeSetpointsWithNoDistanceFeedforward() {
        // 10 m out (range ends at 8 m) and closing in at 2 m/s. Chosen so the pitch (59.7 deg at 8 m)
        // is inside the pivot limits, so only the range clamp is being tested here.
        Translation2d farAway = new Translation2d(-5, 0);
        Translation2d closingIn = new Translation2d(2, 0);
        ShootingPreset p = model.getPreset(farAway, closingIn, new Translation2d(), TARGET);
        ShootingPreset edge = model.getPreset(new Translation2d(-3, 0), closingIn, new Translation2d(), TARGET);

        assertFalse(p.isInRange());
        assertTrue(edge.isInRange(), "exactly at the edge is still in range");
        assertEquals(model.getAngle(model.getMaxDistance(), 2), p.getPitch().getDegrees(), 1e-9);
        assertEquals(edge.getPitch().getDegrees(), p.getPitch().getDegrees(), 1e-9);
        assertEquals(edge.getVelocity(), p.getVelocity(), 1e-9);
        assertEquals(0, p.getDPitch(), 1e-12, "held setpoints don't move, so no pitch feedforward");
        assertEquals(0, p.getDVelocity(), 1e-12, "held setpoints don't move, so no flywheel feedforward");
        assertNotEquals(0, edge.getDPitch(), "at the edge the distance term still applies");
    }

    @Test
    void tooFastHoldsTheEdgeSpeedButKeepsTheDistanceFeedforward() {
        // 6 m out, closing in at 6 m/s (range ends at 4 m/s) and still accelerating. Chosen so the pitch
        // (77.9 deg at 4 m/s) is inside the pivot limits, so only the range clamp is being tested here.
        Translation2d origin = new Translation2d(-1, 0);
        ShootingPreset p = model.getPreset(origin, new Translation2d(6, 0), new Translation2d(1, 0), TARGET);

        assertFalse(p.isInRange());
        assertEquals(model.getAngle(6, model.getMaxRadialVelocity()), p.getPitch().getDegrees(), 1e-9);

        // Distance is in range and really shrinking at 6 m/s; the clamped speed contributes nothing.
        double expectedPitchRate = Math.toRadians(model.getAngleDerivativeDistance(6, model.getMaxRadialVelocity())) * -6;
        assertEquals(expectedPitchRate, p.getDPitch(), 1e-12);
    }

    @Test
    void neverShootsInAGridCellWithNoShot() {
        // 3 x 3 sweep grid (2 x 2 cells) where the cell from 4.5 to 8 m, closing in at 0 to 4 m/s, had no shot.
        ShootingModel gridModel = new GeneratedShooterModel() {
            @Override protected double[] getGridDistances() { return new double[]{1, 4.5, 8}; }
            @Override protected double[] getGridRadialVelocities() { return new double[]{-4, 0, 4}; }
            @Override protected String[] getShotCells() { return new String[]{"11", "10"}; }
        };

        assertFalse(gridModel.isInRange(6, 2), "inside the cell with no shot");
        assertFalse(gridModel.isInRange(8, 4), "the far corner of that cell");
        assertFalse(gridModel.isInRange(4.5, 0), "on the near corner of that cell");
        assertTrue(gridModel.isInRange(3, -1), "a cell with a shot at all four corners");
        assertTrue(gridModel.isInRange(6, -2), "the cell next to it, below the missing corner");
        assertTrue(gridModel.isInRange(1, -4), "a corner of the sweep that had a shot");
        assertTrue(gridModel.isInRange(4.5, -4), "a shared edge between two good cells");

        // 6 m out, closing in at 2 m/s: the robot must not shoot, even aimed exactly at the setpoints.
        Translation2d origin = new Translation2d(TARGET.getX() - 6, 0);
        Translation2d closingIn = new Translation2d(2, 0);
        ShootingPreset p = gridModel.getPreset(origin, closingIn, new Translation2d(), TARGET);
        assertFalse(p.isInRange());
        assertFalse(gridModel.willHitTarget(p.getPitch(), p.getYaw(), p.getVelocity(), origin, closingIn, TARGET, 0.5));
    }

    @Test
    void cellFitErrorMarginsComeOffTheTolerances() {
        Translation2d origin = new Translation2d(TARGET.getX() - 4, 0);
        ShootingPreset p = model.getPreset(origin, new Translation2d(), new Translation2d(), TARGET);
        assertTrue(model.willHitTarget(p.getPitch(), p.getYaw(), p.getVelocity(), origin, new Translation2d(), TARGET, 0.5),
                "with no margins the setpoint itself is a hit");

        ShootingModel velocityMargin = withMargins(10, 0);
        assertFalse(velocityMargin.willHitTarget(p.getPitch(), p.getYaw(), p.getVelocity(), origin, new Translation2d(), TARGET, 0.5),
                "a velocity margin wider than the tolerance leaves no room to shoot");

        ShootingModel pitchMargin = withMargins(0, 90);
        assertFalse(pitchMargin.willHitTarget(p.getPitch(), p.getYaw(), p.getVelocity(), origin, new Translation2d(), TARGET, 0.5),
                "a pitch margin wider than the tolerance leaves no room to shoot");
    }

    @Test
    void flywheelSpeedIsHeldAtItsLimits() {
        // 4 m out, driving in at 1 m/s and accelerating: the flywheel speed is changing, so it has feedforward.
        Translation2d origin = new Translation2d(TARGET.getX() - 4, 0);
        Translation2d velocity = new Translation2d(1, 0);
        Translation2d acceleration = new Translation2d(0.5, 0);
        ShootingPreset free = model.getPreset(origin, velocity, acceleration, TARGET);
        assertNotEquals(0, free.getDVelocity(), "the speed is changing, so it has feedforward");

        double speed = free.getVelocity();
        ShootingModel slowFlywheel = withFlywheelLimits(speed - 3, speed - 0.5);
        ShootingPreset capped = slowFlywheel.getPreset(origin, velocity, acceleration, TARGET);
        assertEquals(speed - 0.5, capped.getVelocity(), 1e-12, "held at the flywheel's top speed");
        assertEquals(0, capped.getDVelocity(), 1e-12, "a held speed doesn't change, so no flywheel feedforward");
        assertEquals(free.getPitch().getDegrees(), capped.getPitch().getDegrees(), 1e-12, "the pitch is unaffected");

        ShootingModel fastFlywheel = withFlywheelLimits(speed + 0.5, speed + 3);
        assertEquals(speed + 0.5, fastFlywheel.getPreset(origin, velocity, acceleration, TARGET).getVelocity(), 1e-12,
                "held at the flywheel's lowest speed");
    }

    private static ShootingModel withFlywheelLimits(double min, double max) {
        return new GeneratedShooterModel() {
            @Override protected double getMinFlywheelVelocity() { return min; }
            @Override protected double getMaxFlywheelVelocity() { return max; }
        };
    }

    private static ShootingModel withMargins(double velocity, double pitch) {
        return new GeneratedShooterModel() {
            @Override protected double[][] getCellVelocityMargins() { return new double[][]{{velocity}}; }
            @Override protected double[][] getCellPitchMargins() { return new double[][]{{pitch}}; }
        };
    }

    // ── Pivot limits: the pitch setpoint must stay within what the pivot can reach ──────────────

    @Test
    void pitchAboveThePivotLimitIsHeldAtTheLimit() {
        // 3 m out, closing in at 2 m/s while still accelerating: the raw angle polynomial asks for more than the max.
        Translation2d origin = new Translation2d(2, 0);
        Translation2d closingIn = new Translation2d(2, 0);
        assertTrue(model.getAngle(3, 2) > model.getMaxAngle(), "test point must be past the pivot limit, raw angle was " + model.getAngle(3, 2));

        ShootingPreset p = model.getPreset(origin, closingIn, new Translation2d(0.5, 0), TARGET);

        assertEquals(model.getMaxAngle(), p.getPitch().getDegrees(), 1e-9, "pitch held at the pivot limit");
        assertEquals(model.getVelocityMaxAngle(3, 2), p.getVelocity(), 1e-9, "flywheel speed for the pitch actually used");
        assertEquals(0, p.getDPitch(), 1e-12, "a held pitch doesn't move, so no pitch feedforward");
        assertTrue(p.isInRange(), "distance and speed are inside the fitted sweep");

        assertTrue(model.willHitTarget(p.getPitch(), p.getYaw(), p.getVelocity(), origin, closingIn, TARGET, 0.5),
                "aiming exactly at the held setpoints must count as a hit");
    }

    @Test
    void willHitTargetRefusesOutsideTheRange() {
        Translation2d inRange = new Translation2d(1, 0);   // 4 m
        Translation2d outOfRange = new Translation2d(-5, 0); // 10 m
        Translation2d still = new Translation2d();

        ShootingPreset good = model.getPreset(inRange, still, still, TARGET);
        assertTrue(model.willHitTarget(good.getPitch(), good.getYaw(), good.getVelocity(), inRange, still, TARGET, 0.5),
                "aiming exactly at the setpoints inside the range must count as a hit");

        ShootingPreset held = model.getPreset(outOfRange, still, still, TARGET);
        assertFalse(model.willHitTarget(held.getPitch(), held.getYaw(), held.getVelocity(), outOfRange, still, TARGET, 0.5),
                "outside the range the tolerance polynomials are extrapolating");
    }

    @Test
    void pitchAndFlywheelFeedforwardMatchHowTheSetpointsActuallyChange() {
        // Drive straight at the target while accelerating; feedforward must equal d/dt of the setpoints.
        double v0 = 1.0, accel = 0.8, t = 0;
        ShootingPreset now = presetDrivingStraight(v0, accel, t);
        ShootingPreset before = presetDrivingStraight(v0, accel, t - H);
        ShootingPreset after = presetDrivingStraight(v0, accel, t + H);

        double pitch = now.getPitch().getDegrees();
        assertTrue(pitch > model.getMinAngle() && pitch < model.getMaxAngle(),
                "test point must be in the normal regime, pitch was " + pitch);

        double pitchRate = (after.getPitch().getRadians() - before.getPitch().getRadians()) / (2 * H);
        double flywheelRate = (after.getVelocity() - before.getVelocity()) / (2 * H);

        assertEquals(pitchRate, now.getDPitch(), 1e-4 * Math.max(1, Math.abs(pitchRate)), "pitch rad/s");
        assertEquals(flywheelRate, now.getDVelocity(), 1e-4 * Math.max(1, Math.abs(flywheelRate)), "flywheel m/s²");
        assertEquals(0, now.getDYaw(), 1e-12, "no sideways motion, so no yaw rate");
    }

    /** Robot on the line toward TARGET, 3 m away at t=0, moving toward it. */
    private ShootingPreset presetDrivingStraight(double v0, double accel, double t) {
        double x = 2 + v0 * t + 0.5 * accel * t * t;
        return model.getPreset(new Translation2d(x, 0), new Translation2d(v0 + accel * t, 0), new Translation2d(accel, 0), TARGET);
    }

    /** Driving in any direction while accelerating in another: every feedforward is how fast its setpoint changes. */
    @Test
    void feedforwardMatchesHowTheSetpointsChangeInEveryDirection() {
        int raised = 0;
        for (double distance : new double[]{3, 4.5, 6}) {
            for (double vx : new double[]{-1.5, 0, 1}) {
                for (double vy : new double[]{-2.5, -1, 0.5, 2}) {
                    Translation2d start = new Translation2d(TARGET.getX() - distance, 0.7);
                    Translation2d velocity = new Translation2d(vx, vy), acceleration = new Translation2d(0.8, -1.2);
                    // A higher minimum pitch in half of the cases, where the pitch has to be held at it
                    for (double minAngle : new double[]{model.getMinAngle(), 62}) {
                        ShootingModel model = new GeneratedShooterModel() {
                            @Override protected double getMinAngle() { return minAngle; }
                            // This model's own tilt was not fitted for that minimum. About what the simulator gives instead:
                            @Override public double getToleranceEllipseAngle(double angle, double d, double vr) { return 2.2 - 0.6 * (d - 4) + 0.5 * vr; }
                        };
                        ShootingPreset now = drive(model, start, velocity, acceleration, 0);
                        ShootingPreset before = drive(model, start, velocity, acceleration, -H), after = drive(model, start, velocity, acceleration, H);
                        String at = distance + " m, driving " + vx + ", " + vy + ", min pitch " + minAngle;
                        boolean isRaised = now.getPitch().getDegrees() < minAngle + 1e-6;
                        if (isRaised) raised++;

                        double tolerance = isRaised ? 0.05 : 1e-4; // held there, the slow change of the tilt itself is left out
                        assertEquals((after.getPitch().getRadians() - before.getPitch().getRadians()) / (2 * H), now.getDPitch(), tolerance, "pitch rad/s, " + at);
                        assertEquals(after.getYaw().minus(before.getYaw()).getRadians() / (2 * H), now.getDYaw(), tolerance, "yaw rad/s, " + at);
                        assertEquals((after.getVelocity() - before.getVelocity()) / (2 * H), now.getDVelocity(), tolerance * 5, "flywheel m/s², " + at);
                    }
                }
            }
        }
        assertTrue(raised > 5, "some cases must be held at the minimum pitch, were " + raised);
    }

    private static ShootingPreset drive(ShootingModel model, Translation2d start, Translation2d velocity, Translation2d acceleration, double t) {
        return model.getPreset(start.plus(velocity.times(t)).plus(acceleration.times(t * t / 2)), velocity.plus(acceleration.times(t)), acceleration, TARGET);
    }

    // ── Sign convention between the robot model and the simulator ───────────────────────────────

    @Test
    void drivingTowardTheTargetAsksForALowerFlywheelSpeed() {
        // The simulator shows the robot's own motion supplies horizontal speed (see ChooserTest), so
        // approaching the target must need a slower flywheel than standing still at the same spot.
        Translation2d origin = new Translation2d(1, 0); // 4 m from TARGET
        double still = model.getPreset(origin, new Translation2d(), new Translation2d(), TARGET).getVelocity();
        double approaching = model.getPreset(origin, new Translation2d(1.5, 0), new Translation2d(), TARGET).getVelocity();
        double retreating = model.getPreset(origin, new Translation2d(-1.5, 0), new Translation2d(), TARGET).getVelocity();

        assertTrue(approaching < still, "approaching asked for " + approaching + " m/s vs " + still + " standing still");
        assertTrue(retreating > still, "retreating asked for " + retreating + " m/s vs " + still + " standing still");
    }
}
