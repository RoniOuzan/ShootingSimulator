package com.shooting_simulator.simulation.physics;

import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.CircleObstacle;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.CenterResolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.util.List;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Checks the integrator against closed-form projectile motion. With no drag and no lift the
 * acceleration is constant, so the solver is exact and must match the
 * textbook parabola to floating-point precision.
 */
class TrajectorySolverPhysicsTest {

    private static final double EXACT = 1e-8;

    private static TrajectorySolver solver(double distance, double radialVelocity, PhysicalValues physical, List<Obstacle> obstacles) {
        return new TrajectorySolver(shooterAt(distance, radialVelocity), target(), physical, obstacles, CenterResolution.BALANCED);
    }

    private static TrajectorySolver vacuumSolver(double distance, double radialVelocity) {
        return solver(distance, radialVelocity, vacuum(), List.of());
    }

    /** Exit speed that puts a vacuum shot from (-d, y0) through (0, H) at the given pitch. */
    private static double closedFormVelocity(double distance, double pitchDegrees) {
        double theta = Math.toRadians(pitchDegrees);
        double rise = TARGET_HEIGHT - SHOOTER_HEIGHT;
        double cos = Math.cos(theta);
        return Math.sqrt(GRAVITY * distance * distance / (2 * cos * cos * (distance * Math.tan(theta) - rise)));
    }

    @Test
    void everySampleLiesOnTheVacuumParabola() {
        double v = 9, pitch = 60, x0 = -4;
        Trajectory t = vacuumSolver(4, 0).simulateTrajectory(v, Rotation2d.fromDegrees(pitch), false, false, false);

        double vx = v * Math.cos(Math.toRadians(pitch));
        double vy = v * Math.sin(Math.toRadians(pitch));
        assertTrue(t.getSamples().size() > 100, "expected a full flight, got " + t.getSamples().size() + " samples");

        for (Sample s : t.getSamples()) {
            double time = s.getTime();
            assertEquals(x0 + vx * time, s.getPosition().getX(), EXACT, "x at t=" + time);
            assertEquals(SHOOTER_HEIGHT + vy * time - 0.5 * GRAVITY * time * time, s.getPosition().getY(), EXACT, "y at t=" + time);
            assertEquals(vx, s.getVelocity().getX(), EXACT, "vx at t=" + time);
            assertEquals(vy - GRAVITY * time, s.getVelocity().getY(), EXACT, "vy at t=" + time);
        }
    }

    @Test
    void hitSampleIsTheExactDescendingCrossingOfTargetHeight() {
        double v = 9, pitch = 60, x0 = -4;
        Trajectory t = vacuumSolver(4, 0).simulateTrajectory(v, Rotation2d.fromDegrees(pitch), false, false, false);

        double vx = v * Math.cos(Math.toRadians(pitch));
        double vy = v * Math.sin(Math.toRadians(pitch));
        double rise = TARGET_HEIGHT - SHOOTER_HEIGHT;
        double tHit = (vy + Math.sqrt(vy * vy - 2 * GRAVITY * rise)) / GRAVITY; // later root = falling

        Sample hit = t.getHitSample();
        assertNotNull(hit, "shot peaks above the target, so it must cross target height");
        assertEquals(tHit, hit.getTime(), EXACT);
        assertEquals(TARGET_HEIGHT, hit.getPosition().getY(), EXACT);
        assertEquals(x0 + vx * tHit, hit.getPosition().getX(), EXACT);
        assertTrue(hit.getVelocity().getY() < 0, "lob phase must hit on the way down");
    }

    @Test
    void positiveRadialVelocityMeansMovingTowardTheTarget() {
        // Pins the simulator's sign convention: the robot's speed adds to +x, and the target is at +x.
        double v = 9, pitch = 60, robotSpeed = 1.5;
        Trajectory still = vacuumSolver(4, 0).simulateTrajectory(v, Rotation2d.fromDegrees(pitch), false, false, false);
        Trajectory moving = vacuumSolver(4, robotSpeed).simulateTrajectory(v, Rotation2d.fromDegrees(pitch), false, false, false);

        double vx = v * Math.cos(Math.toRadians(pitch));
        assertEquals(vx + robotSpeed, moving.getSamples().get(0).getVelocity().getX(), EXACT);

        double tHit = still.getHitSample().getTime();
        assertEquals(tHit, moving.getHitSample().getTime(), EXACT, "horizontal speed must not change flight time");
        assertEquals(still.getHitSample().getPosition().getX() + robotSpeed * tHit, moving.getHitSample().getPosition().getX(), EXACT);
    }

    @ParameterizedTest(name = "d={0} m, pitch={1}°")
    @CsvSource({"2, 70", "4, 60", "4, 75", "6, 55"})
    void velocitySearchMatchesClosedFormSolution(double distance, double pitch) {
        Trajectory t = vacuumSolver(distance, 0).findTrajectoryForAngle(pitch, false);

        assertTrue(t.isHitTarget(), "the found shot must land in the target");
        assertEquals(closedFormVelocity(distance, pitch), t.getInitialShootingVelocity().getNorm(), 1e-3);
        assertEquals(0, t.getHitSample().getPosition().getX(), CenterResolution.BALANCED.getTargetTolerance());
    }

    @Test
    void dragRequiresMoreExitSpeedThanVacuum() {
        PhysicalValues drag = physical(10, 85, 1, 20, 0.5, 0.0, "BALL"); // BALL with zero spin has no lift
        double vacuumV = vacuumSolver(4, 0).findTrajectoryForAngle(60, false).getInitialShootingVelocity().getNorm();
        Trajectory withDrag = solver(4, 0, drag, List.of()).findTrajectoryForAngle(60, false);

        assertTrue(withDrag.isHitTarget());
        assertTrue(withDrag.getInitialShootingVelocity().getNorm() > vacuumV + 0.05,
                "drag shot needed " + withDrag.getInitialShootingVelocity().getNorm() + " m/s vs vacuum " + vacuumV);
    }

    @Test
    void dragAlwaysSlowsTheProjectile() {
        PhysicalValues drag = physical(10, 85, 1, 20, 0.5, 0.0, "BALL");
        Trajectory t = solver(4, 0, drag, List.of()).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, false, false);

        // Energy per unit mass must strictly decrease when drag is the only non-conservative force.
        double previousEnergy = Double.MAX_VALUE;
        for (Sample s : t.getSamples()) {
            if (s == t.getHitSample()) continue; // inserted out of order between two regular samples
            double energy = 0.5 * Math.pow(s.getVelocity().getNorm(), 2) + GRAVITY * s.getPosition().getY();
            assertTrue(energy < previousEnergy, "energy rose at t=" + s.getTime());
            previousEnergy = energy;
        }
    }

    @Test
    void backspinLiftsTheBall() {
        PhysicalValues noSpin = physical(10, 85, 1, 20, 0.0, 0.0, "BALL");
        PhysicalValues backspin = physical(10, 85, 1, 20, 0.0, 1.0, "BALL");

        double flatPeak = solver(4, 0, noSpin, List.of()).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, false, false).getPeakSample().getPosition().getY();
        double spinPeak = solver(4, 0, backspin, List.of()).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, false, false).getPeakSample().getPosition().getY();

        assertTrue(spinPeak > flatPeak, "backspin peak " + spinPeak + " should exceed no-spin peak " + flatPeak);
    }

    @Test
    void obstacleInThePathBlocksTheShot() {
        // Peak of the 9 m/s, 60° vacuum shot from x=-4 is near x=-0.43, y=3.6. Put a 0.3 m circle right there.
        Obstacle wall = new CircleObstacle("1", "wall", new Translation2d(-0.43, 3.6), 0.3);
        Trajectory blocked = solver(4, 0, vacuum(), List.of(wall)).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, true, false);
        Trajectory ignored = solver(4, 0, vacuum(), List.of(wall)).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, false, false);

        assertFalse(blocked.isReachedTargetHeight(), "the shot must stop at the obstacle");
        assertTrue(ignored.isReachedTargetHeight(), "with obstacle checks off the same shot flies through");
    }

    // ── The solver takes long steps, so check what could go wrong with them ─────────────────────

    /** The simplest possible simulation with tiny steps: speed and position change by the acceleration at the start. */
    private static double landingWithTinySteps(PhysicalValues p, double distance, double speed, double pitch) {
        double area = Math.PI * p.radius * p.radius, air = 0.5 * 1.225 / p.mass;
        double drag = air * p.dragCoeff * area;
        double lift = air * switch (p.shape) {
            case "BALL" -> 0.2 * p.spinRPSPerMS * 2 * Math.PI * p.radius * area;
            case "RING" -> 0.05 * Math.PI * (p.radius * p.radius - p.innerRadius * p.innerRadius);
            case "FRISBEE" -> 0.15 * area;
            default -> throw new IllegalArgumentException(p.shape);
        };
        double x = -distance, y = SHOOTER_HEIGHT, dt = 1e-6;
        double vx = speed * Math.cos(Math.toRadians(pitch)), vy = speed * Math.sin(Math.toRadians(pitch));
        while (vy > 0 || y > TARGET_HEIGHT) {
            double v = Math.sqrt(vx * vx + vy * vy);
            double ax = -v * (drag * vx + lift * vy), ay = -v * (drag * vy - lift * vx) - GRAVITY;
            x += vx * dt;
            y += vy * dt;
            vx += ax * dt;
            vy += ay * dt;
        }
        return x;
    }

    @ParameterizedTest
    @CsvSource({"BALL, 0.22, 0.075, 0", "RING, 0.235, 0.178, 0.127", "FRISBEE, 0.175, 0.135, 0"})
    void landsWhereASimulationWithTinyStepsDoes(String shape, double mass, double radius, double innerRadius) {
        PhysicalValues p = new PhysicalValues(10, 85, 1, 20, 0.002, 0.01, 0.35, 0.1, mass, radius, innerRadius, 0.5, 1.0, shape, null, null);
        for (double[] shot : new double[][]{{2, 8, 70}, {4, 9.5, 58}, {7, 14, 45}}) {
            double expected = landingWithTinySteps(p, shot[0], shot[1], shot[2]);
            for (CenterResolution resolution : CenterResolution.values()) {
                Sample hit = new TrajectorySolver(shooterAt(shot[0], 0), target(), p, List.of(), resolution)
                        .simulateHit(shot[1], Rotation2d.fromDegrees(shot[2]), false, false);
                assertEquals(expected, hit.getPosition().getX(), 5e-5, shape + " " + resolution + " " + java.util.Arrays.toString(shot));
            }
        }
    }

    /** A shot that only just gets as high as the target goes up through it and down again within one step. */
    @Test
    void shotsThatBarelyReachTheTargetAreFound() {
        double lowest = Math.sqrt(2 * GRAVITY * (TARGET_HEIGHT - SHOOTER_HEIGHT)); // vertical speed that just reaches it
        TrajectorySolver solver = vacuumSolver(4, 0);
        for (int i = 1; i <= 200; i++) {
            double up = lowest + i * 0.0005, speed = Math.hypot(up, 5);
            Rotation2d pitch = Rotation2d.fromDegrees(Math.toDegrees(Math.atan2(up, 5)));
            double sway = Math.sqrt(up * up - lowest * lowest) / GRAVITY;
            assertEquals(up / GRAVITY - sway, solver.simulateHit(speed, pitch, false, true).getTime(), 1e-6, "on the way up");
            assertEquals(up / GRAVITY + sway, solver.simulateHit(speed, pitch, false, false).getTime(), 1e-6, "on the way down");
        }
        assertNull(solver.simulateHit(Math.hypot(lowest - 1e-6, 5), Rotation2d.fromDegrees(Math.toDegrees(Math.atan2(lowest - 1e-6, 5))), false, false));
    }

    /** Small obstacles all along the path, some between two steps: before the target they block it, after it they don't. */
    @Test
    void obstaclesBlockOnlyBeforeTheTarget() {
        Rotation2d pitch = Rotation2d.fromDegrees(60);
        Trajectory free = vacuumSolver(4, 0).simulateTrajectory(9, pitch, false, false, false);
        Sample hit = free.getHitSample();
        for (Sample s : free.getSamples()) {
            double toTarget = hit.getPosition().getDistance(s.getPosition());
            if (s.getTime() < 0.02 || toTarget < 0.011) continue; // on the shooter or in the target
            TrajectorySolver solver = solver(4, 0, vacuum(), List.of(new CircleObstacle("1", "post", s.getPosition(), 0.01)));
            boolean blocked = solver.simulateHit(9, pitch, true, false) == null;
            assertEquals(s.getTime() < hit.getTime(), blocked, "post at t=" + s.getTime() + ", target at t=" + hit.getTime());
            Trajectory path = solver.simulateTrajectory(9, pitch, false, true, false);
            assertEquals(blocked, path.getHitSample() == null, "with and without its path");
            assertTrue(path.getSamples().get(path.getSamples().size() - 1).getTime() <= s.getTime() + 1e-9, "the drawn path stops at the post");
        }
    }

    @Test
    void aShotThatFallsShortOfAVerticalTargetDoesNotGoThroughTheFloor() {
        TargetConfig wall = new TargetConfig(new Translation2d(0, 0.3), 0.3, TargetAxis.VERTICAL, -90, 90);
        TrajectorySolver solver = new TrajectorySolver(shooterAt(4, 0), wall, vacuum(), List.of(), CenterResolution.FAST);
        Rotation2d level = Rotation2d.fromDegrees(10);
        for (double speed = 5; speed < 12; speed += 0.01) {
            double time = 4 / (speed * level.getCos());
            double height = SHOOTER_HEIGHT + speed * level.getSin() * time - GRAVITY * time * time / 2;
            Sample hit = solver.simulateHit(speed, level, false, false);
            assertEquals(height >= 0, hit != null, "at " + speed + " m/s it is at " + height + " m");
            if (hit != null) assertEquals(height, hit.getPosition().getY(), 1e-9);
        }
    }

    @Test
    void theDrawnPathHasEvenSamplesDownToTheFloor() {
        Trajectory t = solver(4, 0, defaultBall(), List.of()).simulateTrajectory(9, Rotation2d.fromDegrees(60), false, true, false);
        List<Sample> path = t.getSamples().stream().filter(s -> s != t.getHitSample()).toList();
        for (int i = 0; i < path.size(); i++) assertEquals(i * TrajectorySolver.SAMPLE_PERIOD, path.get(i).getTime(), 1e-9);
        assertTrue(path.get(path.size() - 1).getPosition().getY() < 0 && path.get(path.size() - 2).getPosition().getY() >= 0);
        for (int i = 1; i < t.getSamples().size(); i++) assertTrue(t.getSamples().get(i).getTime() > t.getSamples().get(i - 1).getTime(), "in order");
    }

    /** Without drag nothing slows it down, and its lift is more than its weight. */
    @Test
    void aShotThatWouldFlyLoopsForeverEnds() {
        PhysicalValues spinning = physical(0, 90, 1, 60, 0, 5, "BALL");
        TrajectorySolver solver = solver(4, 0, spinning, List.of());
        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> {
            for (int speed = 30; speed <= 60; speed += 5) solver.simulateTrajectory(speed, Rotation2d.fromDegrees(0), false, true, false);
        });
    }

    @Test
    void shotsOutsideHardwareLimitsAreRejected() {
        TrajectorySolver s = vacuumSolver(4, 0);
        assertThrows(RuntimeException.class, () -> s.simulateTrajectory(9, Rotation2d.fromDegrees(86), true, false, false), "pitch above max");
        assertThrows(RuntimeException.class, () -> s.simulateTrajectory(9, Rotation2d.fromDegrees(9), true, false, false), "pitch below min");
        assertThrows(RuntimeException.class, () -> s.simulateTrajectory(21, Rotation2d.fromDegrees(60), true, false, false), "speed above max");
        assertDoesNotThrow(() -> s.simulateTrajectory(9, Rotation2d.fromDegrees(60), true, false, false));
    }
}
