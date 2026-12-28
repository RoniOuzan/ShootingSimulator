package com.shooting_simulator.simulation;

import com.shooting_simulator.json.SimulationType;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.resolution.CenterResolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Tests the shot optimizers end to end with the frontend's default configuration.
 *
 * <p>The property tests check what must hold for any valid answer. The golden tests pin the exact
 * answer at FAST resolution, so any change to the physics or the cost function shows up here.
 * If you change those on purpose, re-run, check the new numbers make sense, and update the table.</p>
 */
class ChooserTest {

    private static Trajectory best(SimulationType type, double distance, double radialVelocity) {
        return type.create(shooterAt(distance, radialVelocity), target(), defaultBall(), balancedCost(), List.of(), "FAST")
                .getBestTrajectory();
    }

    @ParameterizedTest(name = "{0} at d={1} m, vr={2} m/s")
    @CsvSource({
            "CENTER, 2, 0", "CENTER, 4, 0", "CENTER, 6, 0", "CENTER, 4, 1.5", "CENTER, 4, -1.5",
            "OPTIMAL, 2, 0", "OPTIMAL, 4, 0", "OPTIMAL, 6, 0", "OPTIMAL, 4, 1.5", "OPTIMAL, 4, -1.5",
    })
    void bestShotIsAValidHit(SimulationType type, double distance, double radialVelocity) {
        Trajectory t = best(type, distance, radialVelocity);
        PhysicalValues hw = defaultBall();

        assertNotNull(t, "a reachable target must produce a best shot");
        if (type == SimulationType.CENTER) {
            // CENTER aims at the middle; OPTIMAL lands wherever in the target its chance to score is best.
            assertTrue(t.isHitTarget(), "CENTER's best shot must hit the target center");
        }

        double pitch = t.getInitialShootingVelocity().getAngle().getDegrees();
        double speed = t.getInitialShootingVelocity().getNorm();
        assertTrue(pitch >= hw.minAngle - 1e-6 && pitch <= hw.maxAngle + 1e-6, "pitch " + pitch + " outside pivot limits");
        assertTrue(speed >= hw.minVel - 1e-6 && speed <= hw.maxVel + 1e-6, "speed " + speed + " outside flywheel limits");

        Sample hit = t.getHitSample();
        assertEquals(TARGET_HEIGHT, hit.getPosition().getY(), 1e-6);
        assertTrue(Math.abs(hit.getPosition().getX()) <= TARGET_RADIUS, "landed " + hit.getPosition().getX() + " m from center");
        double entryAngle = hit.getVelocity().getAngle().getDegrees();
        assertTrue(entryAngle >= target().minHitAngle() && entryAngle <= target().maxHitAngle(),
                "entry angle " + entryAngle + "° outside the allowed range");
        assertTrue(hit.getTime() > 0);

        Tolerance tol = t.getTolerance();
        assertNotNull(tol, "the best shot must carry its tolerance window");
        assertTrue(tol.getVelocityPositive() >= 0 && tol.getVelocityNegative() >= 0, tol.toString());
        assertTrue(tol.getAnglePositive() >= 0 && tol.getAngleNegative() >= 0, tol.toString());
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource({"CENTER", "OPTIMAL"})
    void movingTowardTheTargetNeedsLessHorizontalExitSpeed(SimulationType type) {
        // The robot's own motion supplies horizontal speed, so the shooter has to supply less.
        double still = horizontalExitSpeed(best(type, 4, 0));
        double approaching = horizontalExitSpeed(best(type, 4, 1.5));
        double retreating = horizontalExitSpeed(best(type, 4, -1.5));

        assertTrue(approaching < still, "approaching " + approaching + " vs still " + still);
        assertTrue(retreating > still, "retreating " + retreating + " vs still " + still);
    }

    private static double horizontalExitSpeed(Trajectory t) {
        return t.getInitialShootingVelocity().getX();
    }

    @ParameterizedTest(name = "d={0} m")
    @CsvSource({"2", "4", "6"})
    void centerToleranceSidesMatchTheirDirectionSubtractTheHardwareErrorAndShrinkTogether(double distance) {
        // "Positive" means pitch up / more speed everywhere else: the robot's willHitTarget, the OPTIMAL
        // chooser and the frontend's ToleranceChart. Each side's room must come from a nudge in that
        // direction, minus the hardware error margin (angleError / velocityError).
        Trajectory best = best(SimulationType.CENTER, distance, 0);
        PhysicalValues hw = defaultBall();
        TrajectorySolver solver = new TrajectorySolver(shooterAt(distance, 0), target(), hw, List.of(), CenterResolution.FAST);

        double speed = best.getInitialShootingVelocity().getNorm();
        Rotation2d pitch = best.getInitialShootingVelocity().getAngle();
        double eps = 0.1;
        double center = best.getHitSample().getPosition().getX();

        double up = landing(solver.simulateTrajectory(speed, pitch.plus(Rotation2d.fromDegrees(eps)), false, true, false));
        double down = landing(solver.simulateTrajectory(speed, pitch.minus(Rotation2d.fromDegrees(eps)), false, true, false));
        double faster = landing(solver.simulateTrajectory(speed + eps, pitch, false, true, false));
        double slower = landing(solver.simulateTrajectory(speed - eps, pitch, false, true, false));

        // That linear estimate is then shrunk as a whole (Chooser.shrinkUntilEveryShotInsideHits) until the shots
        // on its edge really hit, so every side is the estimate times the same scale, at most 1.
        // WillHitTargetTest checks that the result is actually safe.
        Tolerance tol = best.getTolerance();
        double scale = tol.getAnglePositive() / (room(up - center, eps) - hw.angleError);
        assertTrue(scale > 0.5 && scale <= 1 + 1e-9, "shrunk by a sane amount, never grown: scale " + scale);
        assertEquals(scale * (room(center - down, eps) - hw.angleError), tol.getAngleNegative(), 1e-9, "pitch-down room");
        assertEquals(scale * (room(faster - center, eps) - hw.velocityError), tol.getVelocityPositive(), 1e-9, "faster room");
        assertEquals(scale * (room(center - slower, eps) - hw.velocityError), tol.getVelocityNegative(), 1e-9, "slower room");
    }

    private static double landing(Trajectory t) {
        return t.getHitSample().getPosition().getX();
    }

    /** How far the input can move before the landing point leaves the target, from a linear slope. */
    private static double room(double shift, double eps) {
        return TARGET_RADIUS / Math.abs(shift / eps);
    }

    @ParameterizedTest(name = "{0} at d={1} m, vr={2} m/s")
    @CsvSource({
            // type,  d,  vr,   pitch°,  speed m/s, flight s
            "CENTER,  2,  0,    68.6775, 6.6295, 0.8802",
            "CENTER,  4,  0,    60.8548, 8.0519, 1.1120",
            "CENTER,  6,  0,    56.4820, 9.3959, 1.2982",
            "CENTER,  4,  1.5,  71.0034, 7.4374, 1.1120",
            "CENTER,  4,  -1.5, 52.3705, 8.8795, 1.1120",
            "OPTIMAL, 2,  0,    73.9342, 7.1851, 1.0825",
            "OPTIMAL, 4,  0,    67.8660, 8.7241, 1.3555",
            "OPTIMAL, 6,  0,    64.4841, 10.1596, 1.5821",
            "OPTIMAL, 4,  1.5,  77.0294, 8.1826, 1.3319",
            "OPTIMAL, 4,  -1.5, 58.6585, 9.3158, 1.3280",
    })
    void bestShotMatchesGoldenValues(SimulationType type, double distance, double radialVelocity,
                                     double pitch, double speed, double flightTime) {
        Trajectory t = best(type, distance, radialVelocity);
        assertEquals(pitch, t.getInitialShootingVelocity().getAngle().getDegrees(), 0.01, "pitch °");
        assertEquals(speed, t.getInitialShootingVelocity().getNorm(), 0.001, "exit speed m/s");
        assertEquals(flightTime, t.getHitSample().getTime(), 0.001, "flight time s");
    }
}
