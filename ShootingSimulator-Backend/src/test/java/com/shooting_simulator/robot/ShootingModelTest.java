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

    @Test
    void yawFeedforwardRoughlyMatchesHowYawChangesWhileStrafing() {
        // At t=0 the robot is 3 m away and moving purely sideways at 1 m/s.
        double strafe = 1.0;
        ShootingPreset now = presetStrafing(strafe, 0);
        double yawRate = (presetStrafing(strafe, H).getYaw().getRadians() - presetStrafing(strafe, -H).getYaw().getRadians()) / (2 * H);

        // getYawVelocity holds flight time constant, so this is approximate; within 10% is the bar.
        assertEquals(yawRate, now.getDYaw(), 0.1 * Math.abs(yawRate), "yaw rad/s");
        assertTrue(now.getYaw().getRadians() < 0, "strafing left (+y) must aim to the right of the target to cancel drift");
    }

    private ShootingPreset presetStrafing(double strafe, double t) {
        return model.getPreset(new Translation2d(2, strafe * t), new Translation2d(0, strafe), new Translation2d(), TARGET);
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
