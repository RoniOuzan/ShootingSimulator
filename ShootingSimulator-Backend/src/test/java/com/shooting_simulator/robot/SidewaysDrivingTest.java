package com.shooting_simulator.robot;

import com.shooting_simulator.simulation.Chooser;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.optimal.TrajectoryOptimalChooser;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.resolution.OptimalResolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Fires the exported code's shots in 3D while the robot also drives sideways, which the simulator itself (a side view)
 * can't. The flight here is separate from the simulator's: its own integration, with the same drag and lift.
 */
class SidewaysDrivingTest {

    private static final Translation2d GOAL = new Translation2d(3, -2);
    private static final double[] SIDEWAYS = {-3, -2, -1, 0.5, 1.5, 2.5};

    /** Where the ball comes down through the target's height, from the target: past it (+) and to its left (+). */
    private record Landing(double past, double left) {}

    private record Setup(ShootingModel model, Translation2d origin, Rotation2d toTarget, double radialVelocity, PhysicalValues ball) {
        Translation2d velocity(double sideways) {
            return new Translation2d(this.radialVelocity, sideways).rotateBy(this.toTarget);
        }

        ShootingPreset preset(double sideways) {
            return this.model.getPreset(this.origin, velocity(sideways), new Translation2d(), GOAL);
        }

        boolean willHit(double pitch, double yaw, double speed, double sideways) {
            return this.model.willHitTarget(Rotation2d.fromDegrees(pitch), Rotation2d.fromDegrees(yaw), speed, this.origin, velocity(sideways), GOAL, TARGET_RADIUS);
        }

        Landing fire(double pitchDegrees, double yawDegrees, double speed, double sideways) {
            double pitch = Math.toRadians(pitchDegrees), yaw = Math.toRadians(yawDegrees);
            Translation2d robot = velocity(sideways);
            double[] v = {speed * Math.cos(pitch) * Math.cos(yaw) + robot.getX(), speed * Math.cos(pitch) * Math.sin(yaw) + robot.getY(), speed * Math.sin(pitch)};
            double[] p = {this.origin.getX(), this.origin.getY(), SHOOTER_HEIGHT};
            double dt = 0.0005;
            for (double t = 0; t < 5; t += dt) {
                double[] a = acceleration(v, this.ball);
                double[] middle = {v[0] + a[0] * dt / 2, v[1] + a[1] * dt / 2, v[2] + a[2] * dt / 2};
                double[] b = acceleration(middle, this.ball);
                double height = p[2];
                for (int i = 0; i < 3; i++) {
                    p[i] += middle[i] * dt;
                    v[i] += b[i] * dt;
                }
                if (v[2] < 0 && height >= TARGET_HEIGHT && p[2] < TARGET_HEIGHT) {
                    Translation2d miss = new Translation2d(p[0], p[1]).minus(GOAL).rotateBy(this.toTarget.unaryMinus());
                    return new Landing(miss.getX(), miss.getY());
                }
            }
            return new Landing(Double.NaN, Double.NaN);
        }
    }

    private static double[] acceleration(double[] v, PhysicalValues ball) {
        double speed = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), flat = Math.hypot(v[0], v[1]);
        double k = 0.5 * 1.225 * Math.PI * ball.radius * ball.radius / ball.mass * speed;
        double lift = k * Math.min(0.3, 0.2 * ball.spinRPSPerMS * 2 * Math.PI * ball.radius);
        double drag = k * ball.dragCoeff;
        return new double[]{
                -drag * v[0] - lift * v[2] * v[0] / flat,
                -drag * v[1] - lift * v[2] * v[1] / flat,
                -drag * v[2] + lift * flat - GRAVITY};
    }

    /** The simulator's best shot here, for a robot somewhere around the target. */
    private static Setup setup(double distance, double radialVelocity, double minAngle, double direction) {
        PhysicalValues ball = physical(minAngle, 90, 6, 14, 0.5, 1.0, "BALL");
        Chooser chooser = new TrajectoryOptimalChooser(shooterAt(distance, radialVelocity), target(), ball, balancedCost(), List.of(), OptimalResolution.ACCURATE);
        Trajectory best = chooser.getBestTrajectory();
        ShootingModel model = new WillHitTargetTest.ConstantModel(best.getInitialShootingVelocity().getAngle().getDegrees(),
                best.getInitialShootingVelocity().getNorm(), best.getHitSample().getTime(), best.getTolerance(), ball) {
            @Override protected double getTargetRadius() { return TARGET_RADIUS; }
        };
        Rotation2d toTarget = Rotation2d.fromDegrees(direction);
        return new Setup(model, GOAL.minus(new Translation2d(distance, 0).rotateBy(toTarget)), toTarget, radialVelocity, ball);
    }

    @ParameterizedTest
    @CsvSource({"2, 0, 0", "4, 0, 70", "6, 0, -160", "2.5, 1.5, 120", "4, 1.5, -40", "6, 2, 200", "2.5, -1.5, 10", "4, -2, 95", "5, -2, -90"})
    void drivingSidewaysDoesNotMoveTheLanding(double distance, double radialVelocity, double direction) {
        Setup setup = setup(distance, radialVelocity, 20, direction); // a low minimum, so the pitch is never held
        ShootingPreset still = setup.preset(0);
        Landing expected = setup.fire(still.getPitch().getDegrees(), still.getYaw().getDegrees(), still.getVelocity(), 0);
        assertEquals(0, expected.left(), 1e-9);
        assertTrue(Math.abs(expected.past()) < TARGET_RADIUS, "the shot without sideways motion scores, " + expected);

        for (double sideways : SIDEWAYS) {
            ShootingPreset p = setup.preset(sideways);
            Landing landing = setup.fire(p.getPitch().getDegrees(), p.getYaw().getDegrees(), p.getVelocity(), sideways);
            assertEquals(expected.past(), landing.past(), 0.001, "past the target, driving " + sideways + " m/s sideways");
            assertEquals(0, landing.left(), 0.001, "to the side, driving " + sideways + " m/s sideways");
            assertTrue(p.isInRange());
            assertTrue(setup.willHit(p.getPitch().getDegrees(), p.getYaw().getDegrees(), p.getVelocity(), sideways), "shoots at its own setpoints");
        }
    }

    /** Far away the pitch is already at its minimum, and driving sideways would need less: the speed makes up for it. */
    @ParameterizedTest
    @CsvSource({"4, 0, 58", "5, 0, 55", "6, 0, 54", "5, -1.5, 52", "6, 1.5, 58"})
    void atTheLowestPitchItStillScores(double distance, double radialVelocity, double minAngle) {
        Setup setup = setup(distance, radialVelocity, minAngle, 30);
        int shots = 0;
        for (double sideways : SIDEWAYS) {
            ShootingPreset p = setup.preset(sideways);
            assertTrue(p.getPitch().getDegrees() >= minAngle - 1e-9);
            Landing landing = setup.fire(p.getPitch().getDegrees(), p.getYaw().getDegrees(), p.getVelocity(), sideways);
            assertEquals(0, landing.left(), 0.01);
            if (!p.isInRange()) continue;
            shots++;
            assertTrue(Math.abs(landing.past()) < TARGET_RADIUS, "driving " + sideways + " m/s sideways lands " + landing);
        }
        assertTrue(shots >= 4, "it should still shoot at most of these speeds, not " + shots);
    }

    @ParameterizedTest
    @CsvSource({"3, 0", "5, 0", "4, 1.5", "4, -1.5"})
    void saysShootOnlyWhenTheBallScores(double distance, double radialVelocity) {
        Setup setup = setup(distance, radialVelocity, 20, 45);
        for (double sideways : SIDEWAYS) {
            ShootingPreset p = setup.preset(sideways);
            int saidShoot = 0;
            for (double dPitch = -6; dPitch <= 6; dPitch += 1) {
                for (double dYaw = -10; dYaw <= 10; dYaw += 1) {
                    for (double dSpeed = -0.6; dSpeed <= 0.61; dSpeed += 0.1) {
                        double pitch = p.getPitch().getDegrees() + dPitch, yaw = p.getYaw().getDegrees() + dYaw, speed = p.getVelocity() + dSpeed;
                        if (!setup.willHit(pitch, yaw, speed, sideways)) continue;
                        saidShoot++;
                        Landing landing = setup.fire(pitch, yaw, speed, sideways);
                        // Slightly off to the side is allowed on top of off in distance, as without sideways motion
                        assertTrue(Math.abs(landing.past()) < TARGET_RADIUS + 0.01 && Math.abs(landing.left()) < TARGET_RADIUS + 0.03, String.format(
                                "driving %.1f sideways, off by pitch %.0f yaw %.0f speed %.1f lands %s", sideways, dPitch, dYaw, dSpeed, landing));
                    }
                }
            }
            assertTrue(saidShoot > 20, "shoots around its setpoints, not only " + saidShoot + " times");

            // Aiming as if the robot didn't drive sideways misses, and it must know that
            ShootingPreset still = setup.preset(0);
            if (Math.abs(sideways) >= 1) assertFalse(setup.willHit(still.getPitch().getDegrees(), still.getYaw().getDegrees(), still.getVelocity(), sideways));
        }
    }
}
