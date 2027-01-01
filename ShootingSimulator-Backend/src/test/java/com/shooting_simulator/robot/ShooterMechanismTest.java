package com.shooting_simulator.robot;

import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The exported ShooterMechanism (the backend copy is generated from the export template by
 * {@code npm run generate:mechanism}, with the Calibration tab's example shooter: hood measured from vertical,
 * efficiency 0.62 + 0.003 per degree from 25°, calibrated over hood 17° to 36°, and 0.8 m/s on top of it, so that the
 * ratio of exit and wheel speed changes with wheel speed). It must agree exactly with the
 * physical ShootingModel it sits on: same shot, same feedforward, same hit decision.
 */
class ShooterMechanismTest {

    private static final double H = 1e-4;
    private static final Translation2d TARGET = new Translation2d(5, 0);

    private final GeneratedShooterModel model = new GeneratedShooterModel();

    @Test
    void hoodAndPitchConvertBothWays() {
        for (double hood = 0; hood <= 40; hood += 2.5) {
            assertEquals(90 - hood, ShooterMechanism.pitch(hood).getDegrees(), 1e-9, "hood measured from vertical");
            assertEquals(hood, ShooterMechanism.hoodDegrees(ShooterMechanism.pitch(hood)), 1e-9);
        }
    }

    @Test
    void wheelAndExitSpeedConvertBothWays() {
        for (double hood = 10; hood <= 40; hood += 2.5) {
            double wheel = ShooterMechanism.wheelSurfaceSpeed(8, hood);
            assertEquals(8, ShooterMechanism.exitSpeed(wheel, hood), 1e-12);
            assertEquals((8 - 0.8) / ShooterMechanism.efficiency(hood), wheel, 1e-12);
        }
        assertTrue(ShooterMechanism.exitSpeed(10, 25) / 10 > ShooterMechanism.exitSpeed(16, 25) / 16 + 0.02, "a faster wheel gives a smaller share");
        assertEquals(0, ShooterMechanism.wheelSurfaceSpeed(0.5, 25), "never backwards");
    }

    @Test
    void efficiencyFollowsTheCalibrationLineAndIsHeldOutsideIt() {
        assertEquals(0.62, ShooterMechanism.efficiency(25), 1e-12);
        assertEquals(0.62 + 0.003 * (30 - 25), ShooterMechanism.efficiency(30), 1e-12);

        // Outside the calibrated hood angles (17° to 36°) it is held, not extrapolated, and has no slope.
        assertEquals(ShooterMechanism.efficiency(17), ShooterMechanism.efficiency(5), 1e-12);
        assertEquals(ShooterMechanism.efficiency(36), ShooterMechanism.efficiency(45), 1e-12);
        assertEquals(0, ShooterMechanism.efficiencyPerHoodDegree(5));
        assertEquals(0.003, ShooterMechanism.efficiencyPerHoodDegree(30), 1e-12);
    }

    @Test
    void aSetpointIsTheSameShotAsItsPreset() {
        ShootingPreset preset = model.getPreset(new Translation2d(1, 0), new Translation2d(1, 0), new Translation2d(), TARGET);
        ShooterMechanism.Setpoint setpoint = ShooterMechanism.toSetpoint(preset);

        assertEquals(preset.getPitch().getDegrees(), ShooterMechanism.pitch(setpoint.hoodDegrees()).getDegrees(), 1e-9);
        assertEquals(preset.getVelocity(), ShooterMechanism.exitSpeed(setpoint.wheelSurfaceSpeed(), setpoint.hoodDegrees()), 1e-9);
        assertEquals(preset.isInRange(), setpoint.inRange());
    }

    @Test
    void feedforwardMatchesHowTheSetpointsActuallyChange() {
        // Driving straight at the target while accelerating, inside the calibrated hood angles so the efficiency's
        // slope takes part in the wheel feedforward.
        double v0 = 1.0, accel = 0.8;
        ShooterMechanism.Setpoint now = setpointDrivingStraight(v0, accel, 0);
        ShooterMechanism.Setpoint before = setpointDrivingStraight(v0, accel, -H);
        ShooterMechanism.Setpoint after = setpointDrivingStraight(v0, accel, H);

        assertTrue(now.hoodDegrees() > ShooterMechanism.MIN_CALIBRATED_HOOD && now.hoodDegrees() < ShooterMechanism.MAX_CALIBRATED_HOOD,
                "test point must use a calibrated hood angle, was " + now.hoodDegrees());
        assertTrue(Math.abs(now.hoodVelocityDegreesPerSecond()) > 0.1, "the hood must be moving: " + now.hoodVelocityDegreesPerSecond());

        double hoodRate = (after.hoodDegrees() - before.hoodDegrees()) / (2 * H);
        double wheelRate = (after.wheelSurfaceSpeed() - before.wheelSurfaceSpeed()) / (2 * H);
        assertEquals(hoodRate, now.hoodVelocityDegreesPerSecond(), 1e-4 * Math.max(1, Math.abs(hoodRate)), "hood deg/s");
        assertEquals(wheelRate, now.wheelAcceleration(), 1e-4 * Math.max(1, Math.abs(wheelRate)), "wheel m/s²");

        // The efficiency's slope matters: leaving it out would be noticeably wrong.
        ShootingPreset preset = presetDrivingStraight(v0, accel, 0);
        double withoutSlope = preset.getDVelocity() / ShooterMechanism.efficiency(now.hoodDegrees());
        assertTrue(Math.abs(withoutSlope - wheelRate) > 0.01 * Math.max(1, Math.abs(wheelRate)),
                "with the slope " + wheelRate + ", without " + withoutSlope);
    }

    private ShootingPreset presetDrivingStraight(double v0, double accel, double t) {
        double x = 2 + v0 * t + 0.5 * accel * t * t;
        return model.getPreset(new Translation2d(x, 0), new Translation2d(v0 + accel * t, 0), new Translation2d(accel, 0), TARGET);
    }

    private ShooterMechanism.Setpoint setpointDrivingStraight(double v0, double accel, double t) {
        return ShooterMechanism.toSetpoint(presetDrivingStraight(v0, accel, t));
    }

    @Test
    void willHitTargetFromSensorsAgreesWithThePhysicalCheck() {
        Translation2d origin = new Translation2d(1, 0);
        Translation2d velocity = new Translation2d(0.5, 0);
        ShooterMechanism.Setpoint setpoint = ShooterMechanism.toSetpoint(model.getPreset(origin, velocity, new Translation2d(), TARGET));
        Rotation2d yaw = Rotation2d.fromDegrees(0);

        int hits = 0, misses = 0;
        for (double dHood = -2; dHood <= 2; dHood += 0.25) {
            for (double dWheel = -1; dWheel <= 1; dWheel += 0.1) {
                double hood = setpoint.hoodDegrees() + dHood, wheel = setpoint.wheelSurfaceSpeed() + dWheel;
                boolean fromSensors = ShooterMechanism.willHitTarget(model, hood, wheel, yaw, origin, velocity, TARGET, 0.5);
                boolean physical = model.willHitTarget(ShooterMechanism.pitch(hood), yaw, ShooterMechanism.exitSpeed(wheel, hood),
                        origin, velocity, TARGET, 0.5);
                assertEquals(physical, fromSensors, "hood " + hood + ", wheel " + wheel);
                if (fromSensors) hits++;
                else misses++;
            }
        }
        assertTrue(hits > 0 && misses > 0, "the grid must reach both sides of the tolerance: " + hits + " hits, " + misses + " misses");
        assertTrue(ShooterMechanism.willHitTarget(model, setpoint.hoodDegrees(), setpoint.wheelSurfaceSpeed(), yaw, origin, velocity, TARGET, 0.5),
                "the setpoint itself must count as a hit");
    }
}
