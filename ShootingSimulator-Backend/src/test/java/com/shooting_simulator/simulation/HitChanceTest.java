package com.shooting_simulator.simulation;

import com.shooting_simulator.json.SimulationType;
import com.shooting_simulator.simulation.obstacles.CircleObstacle;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.optimal.TrajectoryOptimalChooser;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.rapidfire.Burst;
import com.shooting_simulator.simulation.rapidfire.Flywheel;
import com.shooting_simulator.simulation.rapidfire.Motor;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;
import java.util.stream.IntStream;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Checks the chance to score, and that OPTIMAL really picks the shot with the best one, against brute force:
 * simulate the shot at every (pitch, speed) on a fine grid and add up how likely the misses are. That shares
 * nothing with {@link HitChance} except the trajectory simulation.
 */
class HitChanceTest {

    /** Only the chance to score counts: the frontend's ROBUST preset. */
    private static final CostWeights ONLY_CHANCE = new CostWeights(1, 0, 0, 0, 0, 0);

    private static final double PITCH_STEP = 0.1, SPEED_STEP = 0.02;

    /** Last year's flywheel. 0: every ball gets a wheel at full speed. */
    private static Burst at(double ballsPerSecond) {
        return ballsPerSecond == 0 ? null : new Burst(ballsPerSecond, new Flywheel(Motor.KRAKEN_X60, 2, 1.22, 0.051, 0.0056, 60, 120, 0.08, 0.65));
    }

    /** One motor on a small current limit: it is always doing all it can. */
    private static Burst weakAt(double ballsPerSecond) {
        return new Burst(ballsPerSecond, new Flywheel(Motor.KRAKEN_X60, 1, 1.22, 0.051, 0.0056, 30, 60, 0.08, 0.65));
    }

    private record Setup(TargetConfig target, List<Obstacle> obstacles) {}

    private static Setup setup(String name) {
        Translation2d center = new Translation2d(0, TARGET_HEIGHT);
        return switch (name) {
            case "plain" -> new Setup(target(), List.of());
            // Blocks some of the shots that would otherwise score
            case "lip" -> new Setup(target(), List.of(new CircleObstacle("lip", "lip", new Translation2d(-0.45, TARGET_HEIGHT + 0.15), 0.08)));
            // A small ball-sized post in the middle of the paths: shots pass above it and below it
            case "split" -> new Setup(target(), List.of(new CircleObstacle("post", "post", new Translation2d(-0.4, TARGET_HEIGHT + 0.75), 0.05)));
            // The allowed entry angle cuts through the target
            case "steep" -> new Setup(new TargetConfig(center, TARGET_RADIUS, TargetAxis.HORIZONTAL, -90, -62), List.of());
            case "vertical" -> new Setup(new TargetConfig(center, TARGET_RADIUS, TargetAxis.VERTICAL, -60, 20), List.of());
            default -> throw new IllegalArgumentException(name);
        };
    }

    /** Whether each shot scores, simulated one by one. */
    private static class BruteForce {
        final PhysicalValues hw;
        final double firstPitch, firstSpeed;
        final boolean[][] scores;

        BruteForce(Setup setup, double distance, double radialVelocity, PhysicalValues hw) {
            this.hw = hw;
            this.firstPitch = hw.minAngle - 6 * hw.angleError;
            this.firstSpeed = hw.minVel - 6 * hw.velocityError;
            int pitches = (int) Math.round((hw.maxAngle - hw.minAngle + 12 * hw.angleError) / PITCH_STEP) + 1;
            int speeds = (int) Math.round((hw.maxVel - hw.minVel + 12 * hw.velocityError) / SPEED_STEP) + 1;
            this.scores = new boolean[pitches][speeds];

            TrajectorySolver solver = new TrajectorySolver(shooterAt(distance, radialVelocity), setup.target, hw, setup.obstacles, OptimalResolution.FAST);
            IntStream.range(0, pitches).parallel().forEach(i -> {
                for (int j = 0; j < speeds; j++) {
                    this.scores[i][j] = setup.target.isScored(solver.simulateTrajectory(
                            this.firstSpeed + j * SPEED_STEP, Rotation2d.fromDegrees(this.firstPitch + i * PITCH_STEP), false, true, false).getHitSample());
                }
            });
        }

        double missChance(double pitch, double speed) {
            double miss = 0, total = 0;
            for (int i = 0; i < this.scores.length; i++) {
                double a = (this.firstPitch + i * PITCH_STEP - pitch) / this.hw.angleError;
                if (Math.abs(a) > 6) continue;
                for (int j = 0; j < this.scores[i].length; j++) {
                    double b = (this.firstSpeed + j * SPEED_STEP - speed) / (this.hw.velocityError * speed / PhysicalValues.ERROR_SPEED);
                    if (Math.abs(b) > 6) continue;
                    double weight = Math.exp(-(a * a + b * b) / 2);
                    total += weight;
                    if (!this.scores[i][j]) miss += weight;
                }
            }
            return miss / total;
        }

        /** The lowest chance to miss over every shot the shooter can make. */
        double bestMissChance() {
            return IntStream.rangeClosed(0, (int) Math.round((this.hw.maxAngle - this.hw.minAngle) / 0.5)).parallel().mapToDouble(i -> {
                double best = 1;
                for (double speed = this.hw.minVel; speed <= this.hw.maxVel + 1e-9; speed += 0.04) {
                    best = Math.min(best, missChance(this.hw.minAngle + i * 0.5, speed));
                }
                return best;
            }).min().orElse(1);
        }
    }

    @ParameterizedTest(name = "{0} d={1} vr={2}")
    @CsvSource({"plain, 4, 0", "plain, 2, 1.5", "lip, 3, 0", "split, 3, 0", "steep, 4, 0", "vertical, 4, 0"})
    void chanceMatchesBruteForceAroundTheTarget(String name, double distance, double radialVelocity) {
        Setup setup = setup(name);
        PhysicalValues hw = defaultBall();
        BruteForce brute = new BruteForce(setup, distance, radialVelocity, hw);
        HitChance chance = new HitChance(new TrajectorySolver(shooterAt(distance, radialVelocity), setup.target, hw, setup.obstacles, OptimalResolution.FAST), false);

        int unsure = 0;
        for (double pitch = hw.minAngle; pitch <= hw.maxAngle; pitch += 1.3) {
            for (double speed = hw.minVel; speed <= hw.maxVel; speed += 0.13) {
                double expected = brute.missChance(pitch, speed);
                if (expected > 0.05 && expected < 0.95) unsure++;
                // Half a grid step of speed, where most shots are lost: the brute force is no more exact than that
                assertEquals(expected, chance.missChance(pitch, speed), 0.045, String.format("pitch %.1f speed %.2f", pitch, speed));
            }
        }
        assertTrue(unsure > 20, "the check must cover shots that go either way, not only sure hits and misses: " + unsure);
    }

    @ParameterizedTest(name = "{0} d={1} vr={2}")
    @CsvSource({"plain, 2, 0", "plain, 4, 0", "plain, 6, 0", "plain, 7, 0", "plain, 4, 1.5", "plain, 4, -1.5",
            "lip, 3, 0", "split, 3, 0", "steep, 4, 0", "vertical, 4, 0"})
    void optimalHasTheBestChanceOfEveryShotTheShooterCanMake(String name, double distance, double radialVelocity) {
        Setup setup = setup(name);
        // A shooter with a large error, so that no shot is certain and the best one matters
        PhysicalValues hw = defaultBall();
        hw.angleError = 0.4;
        hw.velocityError = 0.2;
        BruteForce brute = new BruteForce(setup, distance, radialVelocity, hw);

        Trajectory optimal = best(SimulationType.OPTIMAL, setup, distance, radialVelocity, hw);
        Trajectory center = best(SimulationType.CENTER, setup, distance, radialVelocity, hw);
        double optimalMiss = missChance(brute, optimal);

        assertEquals(optimalMiss, 1 - optimal.getHitChance(), 0.01, "the chance it reports");
        // It gives up a little of it for a slower shot
        assertTrue(optimalMiss <= brute.bestMissChance() + 0.012, "misses " + optimalMiss + ", the best possible is " + brute.bestMissChance());
        assertTrue(optimalMiss <= missChance(brute, center) + 0.002, "misses " + optimalMiss + ", CENTER " + missChance(brute, center));
    }

    @Test
    void aMoreAccurateShooterMissesLess() {
        double previous = 0;
        for (double error : new double[]{0.05, 0.1, 0.2, 0.4}) {
            PhysicalValues hw = defaultBall();
            hw.velocityError = error;
            double miss = 1 - best(SimulationType.OPTIMAL, setup("plain"), 5, 0, hw).getHitChance();
            assertTrue(miss >= previous, "speed error " + error + " misses " + miss + ", a smaller error " + previous);
            previous = miss;
        }
        assertTrue(previous > 0.1, "0.4 m/s of error must miss often: " + previous);
    }

    /**
     * With the other weights too, and with errors up to the biggest the frontend allows. At a vertical target many shots
     * are equally good, so there the size of the errors counts, not only their balance.
     */
    @ParameterizedTest(name = "{0} {1} deg {2} m/s, {3} balls/s")
    @CsvSource({"plain, 0.35, 0.1, 0", "plain, 0.5, 0.1, 0", "plain, 0.35, 0.02, 0", "plain, 0.35, 0.3, 0", "plain, 0.01, 0.5, 0",
            "lip, 0.35, 0.1, 0", "vertical, 0.35, 0.1, 0", "vertical, 0.35, 0.3, 0", "vertical, 0.01, 0.5, 0",
            "plain, 0.35, 0.1, 12", "plain, 0.35, 0.1, 16", "plain, 0.35, 0.1, 20", "plain, 0.5, 0.05, 18", "lip, 0.35, 0.1, 16", "vertical, 0.35, 0.1, 14"})
    void optimalIsNeverBehindCenter(String name, double angleError, double velocityError, double ballsPerSecond) {
        Setup setup = setup(name);
        PhysicalValues hw = defaultBall();
        hw.angleError = angleError;
        hw.velocityError = velocityError;
        hw.rapidFire = at(ballsPerSecond);
        for (double distance = 2; distance <= 6; distance += 1) {
            double[] chances = new double[2];
            for (SimulationType type : SimulationType.values()) {
                Trajectory shot = type.create(shooterAt(distance, 0), setup.target, hw, balancedCost(), setup.obstacles, "FAST").getBestTrajectory();
                assertNotNull(shot, type + " must find a shot at " + distance + " m");
                chances[type.ordinal()] = new HitChance(new TrajectorySolver(shooterAt(distance, 0), setup.target, hw, setup.obstacles, OptimalResolution.FAST), shot.isFlat()).hitChance(shot);
            }
            double center = chances[SimulationType.CENTER.ordinal()], optimal = chances[SimulationType.OPTIMAL.ordinal()];
            assertTrue(optimal >= center - 5e-4, distance + " m: OPTIMAL scores " + optimal + ", CENTER " + center);
        }
    }

    @Test
    void moreErrorInPitchShootsFlatter() {
        double previous = 90;
        for (double angleError : new double[]{0.2, 0.5, 1, 1.5}) {
            PhysicalValues hw = defaultBall();
            hw.minAngle = 30;
            hw.angleError = angleError;
            double pitch = best(SimulationType.OPTIMAL, setup("plain"), 5, 0, hw).getInitialShootingVelocity().getAngle().getDegrees();
            assertTrue(pitch < previous - 0.5, angleError + " deg: " + pitch + " after " + previous);
            previous = pitch;
        }
    }

    /** Motors that can't keep up need slower balls, which take less from the wheel: a flatter shot. */
    @ParameterizedTest(name = "d={0}")
    @CsvSource({"4", "5", "6"})
    void weakMotorsShootFlatterAndSlower(double distance) {
        PhysicalValues ready = defaultBall(), weak = defaultBall();
        weak.rapidFire = weakAt(12);
        Translation2d normal = best(SimulationType.OPTIMAL, setup("plain"), distance, 0, ready).getInitialShootingVelocity();
        Translation2d shot = best(SimulationType.OPTIMAL, setup("plain"), distance, 0, weak).getInitialShootingVelocity();
        assertTrue(shot.getAngle().getDegrees() < normal.getAngle().getDegrees() - 4, shot + " and " + normal);
        assertTrue(shot.getNorm() < normal.getNorm() - 0.1, shot + " and " + normal);
    }

    /** The wheel is asked for more in a burst, but the robot must still be willing to shoot the first ball at that speed. */
    @ParameterizedTest(name = "{0} d={1}")
    @CsvSource({"plain, 3", "plain, 6", "lip, 3", "vertical, 4"})
    void aBurstAimsTheWheelFasterAndLeavesRoom(String name, double distance) {
        Setup setup = setup(name);
        double previous = 0;
        for (double rate : new double[]{0, 8, 14, 20}) {
            PhysicalValues hw = defaultBall();
            hw.rapidFire = at(rate);
            HitChance chance = new HitChance(new TrajectorySolver(shooterAt(distance, 0), setup.target, hw, setup.obstacles, OptimalResolution.FAST), false);
            double speed = chance.bestSpeedInBurst(66), top = Double.NaN;
            for (HitChance.SpeedRange range : chance.scoringSpeeds(66)) if (range.low() <= speed && speed <= range.high()) top = range.high();
            assertTrue(speed >= previous - 1e-9, rate + " balls/s: " + speed + " after " + previous);
            // An obstacle or a vertical target may leave no room to aim faster
            if (rate == 20 && name.equals("plain")) assertTrue(speed > chance.bestSpeed(66) + 0.05, "20 balls/s: only " + (speed - chance.bestSpeed(66)) + " m/s faster");
            assertTrue(top - speed > hw.velocityError, rate + " balls/s: only " + (top - speed) + " m/s below the fastest that scores");
            previous = speed;

            Trajectory shot = best(SimulationType.OPTIMAL, setup, distance, 0, hw);
            assertTrue(shot.getTolerance().getVelocityPositive() > 0.02 && shot.getTolerance().getVelocityNegative() > 0.02, "the robot may shoot: " + shot.getTolerance().getVelocityPositive());
        }
    }

    /** Slow enough for the wheel, and a burst is the same as single shots. */
    @Test
    void slowFireIsLikeSingleShots() {
        PhysicalValues slow = defaultBall();
        slow.rapidFire = at(1);
        Trajectory expected = best(SimulationType.OPTIMAL, setup("plain"), 5, 0, defaultBall()), actual = best(SimulationType.OPTIMAL, setup("plain"), 5, 0, slow);
        assertEquals(expected.getInitialShootingVelocity().getAngle().getDegrees(), actual.getInitialShootingVelocity().getAngle().getDegrees(), 0.02);
        assertEquals(expected.getHitChance(), actual.getHitChance(), 1e-5);
    }

    /**
     * FRC 4414's shooting app, read off a screenshot: 5 m away, a 1.83 m high target 92 cm wide with a post in
     * front of it, picks 56.1 degrees at 8.32 m/s. Their drag and errors are unknown, so this can only come close: it
     * does for a shooter whose pitch is off by 1 degree where its speed is off by 0.1 m/s.
     */
    @Test
    void picksAboutTheSameShotAs4414() {
        PhysicalValues hw = new PhysicalValues(36, 73, 5, 11, 0.002, 0.01, 0.35, 0.1, 0.22, 0.075, 0, 0.4, 0, "BALL", null, null);
        hw.angleError = 1;
        Setup setup = new Setup(new TargetConfig(new Translation2d(0, 1.83), 0.46, TargetAxis.HORIZONTAL, -90, 0),
                List.of(new CircleObstacle("post", "post", new Translation2d(-0.6, 1.9), 0.05)));
        Translation2d shot = SimulationType.OPTIMAL.create(new ShooterState(new Translation2d(-5, 0.58), 0), setup.target, hw,
                ONLY_CHANCE, setup.obstacles, "BALANCED").getBestTrajectory().getInitialShootingVelocity();
        assertEquals(56.1, shot.getAngle().getDegrees(), 1.5);
        assertEquals(8.32, shot.getNorm(), 0.15);
    }

    /** Every shot on the edge of the ellipse must score, and a slightly bigger one must have a shot that misses. */
    @ParameterizedTest(name = "{0} d={1} {2} deg")
    @CsvSource({"plain, 3, 1", "plain, 6, 1", "lip, 3, 1", "steep, 4, 1", "vertical, 4, 1", "plain, 3, 0.35", "lip, 3, 0.35"})
    void theErrorRoomIsTheBiggestEllipseThatScores(String name, double distance, double angleError) {
        Setup setup = setup(name);
        PhysicalValues hw = defaultBall();
        hw.angleError = angleError;
        TrajectoryOptimalChooser chooser = new TrajectoryOptimalChooser(shooterAt(distance, 0), setup.target, hw, ONLY_CHANCE, setup.obstacles, OptimalResolution.FAST);
        Trajectory shot = chooser.getBestTrajectory();
        TrajectoryOptimalChooser.ErrorRoom room = chooser.getErrorRoom();
        assertEquals(hw.angleError / hw.velocityError, room.pitch() / room.speed(), 1e-9);
        assertTrue(room.speed() > 0.05, "room " + room.speed());
        TrajectorySolver solver = new TrajectorySolver(shooterAt(distance, 0), setup.target, hw, setup.obstacles, OptimalResolution.FAST);
        assertEquals(0, missesAround(solver, shot, room, 0.97));
        assertTrue(missesAround(solver, shot, room, 1.05) > 0);
    }

    private static int missesAround(TrajectorySolver solver, Trajectory shot, TrajectoryOptimalChooser.ErrorRoom room, double scale) {
        int misses = 0;
        for (int i = 0; i < 360; i++) {
            double t = Math.toRadians(i);
            Trajectory off = solver.simulateTrajectory(
                    shot.getInitialShootingVelocity().getNorm() + scale * room.speed() * Math.sin(t),
                    Rotation2d.fromDegrees(shot.getInitialShootingVelocity().getAngle().getDegrees() + scale * room.pitch() * Math.cos(t)),
                    false, true, shot.isFlat());
            if (!solver.getTarget().isScored(off.getHitSample())) misses++;
        }
        return misses;
    }

    /** The exported polynomials are fitted to these shots, so they may not jump from one distance to the next. */
    @ParameterizedTest(name = "{0} balls/s")
    @CsvSource({"0", "12", "16", "20"})
    void theBestShotChangesSmoothlyWithDistance(double ballsPerSecond) {
        PhysicalValues hw = defaultBall();
        hw.rapidFire = at(ballsPerSecond);
        double previousPitch = Double.NaN, previousSpeed = Double.NaN;
        double pitchStep = Double.NaN, speedStep = Double.NaN;
        for (double distance = 2; distance <= 6; distance += 0.2) {
            Translation2d shot = best(SimulationType.OPTIMAL, setup("plain"), distance, 0, hw).getInitialShootingVelocity();
            if (!Double.isNaN(previousPitch)) {
                double nextPitchStep = shot.getAngle().getDegrees() - previousPitch, nextSpeedStep = shot.getNorm() - previousSpeed;
                // It may change quickly, but not all of a sudden
                if (!Double.isNaN(pitchStep)) {
                    assertEquals(pitchStep, nextPitchStep, 0.4, "pitch at " + distance);
                    assertEquals(speedStep, nextSpeedStep, 0.1, "speed at " + distance);
                }
                pitchStep = nextPitchStep;
                speedStep = nextSpeedStep;
            }
            previousPitch = shot.getAngle().getDegrees();
            previousSpeed = shot.getNorm();
        }
    }

    /** Close to a wide target every speed is all but certain, but the flywheel's slowest one cuts the range of them short. */
    @ParameterizedTest(name = "{0} balls/s")
    @CsvSource({"0", "12", "20"})
    void theSlowestSpeedDoesNotMakeTheShotJump(double ballsPerSecond) {
        Setup hub = new Setup(new TargetConfig(new Translation2d(0, 1.83), 0.5, TargetAxis.HORIZONTAL, -90, -10), List.of());
        PhysicalValues hw = defaultBall();
        hw.maxAngle = 85;
        hw.rapidFire = at(ballsPerSecond);
        double previous = Double.NaN;
        for (double distance = 1; distance <= 3; distance += 0.1) {
            Trajectory best = SimulationType.OPTIMAL.create(shooterAt(distance, 0), hub.target, hw, balancedCost(), hub.obstacles, "BALANCED").getBestTrajectory();
            double pitch = best.getInitialShootingVelocity().getAngle().getDegrees();
            if (!Double.isNaN(previous)) assertEquals(previous, pitch, 1.8, "pitch at " + distance);
            previous = pitch;
        }
    }

    /** At a vertical target many very different shots are equally good, so it must stay with one kind. */
    @ParameterizedTest(name = "radial velocity {0}, {1} balls/s")
    @CsvSource({"-2, 0", "-1, 0", "0, 0", "-3, 12", "-2, 12", "-1, 12", "0, 12", "0, 16"})
    void theBestShotAtAVerticalTargetDoesNotJump(double radialVelocity, double ballsPerSecond) {
        Setup setup = new Setup(new TargetConfig(new Translation2d(0, TARGET_HEIGHT), TARGET_RADIUS, TargetAxis.VERTICAL, -60, 60), List.of());
        PhysicalValues hw = defaultBall();
        hw.minAngle = 20;
        hw.maxAngle = 80;
        hw.maxVel = 16; // out of the way: at its limit the speed does stop suddenly
        hw.rapidFire = at(ballsPerSecond);
        double previous = Double.NaN;
        for (double distance = 1.6; distance <= 6; distance += 0.2) {
            double speed = best(SimulationType.OPTIMAL, setup, distance, radialVelocity, hw).getInitialShootingVelocity().getNorm();
            if (!Double.isNaN(previous)) assertEquals(previous, speed, 0.65, "speed at " + distance);
            previous = speed;
        }
    }

    /**
     * Whether a shot scores doesn't depend on what the flywheel can do, so near its fastest speed the scoring
     * speeds must not be cut off, and the tolerance must not suddenly tilt another way.
     */
    @Test
    void theFlywheelLimitDoesNotCutTheScoringSpeeds() {
        // At 5 m, driving away at 1 m/s, this ring needs the lowest pitch and the fastest speed there is
        double previousTilt = Double.NaN;
        for (double distance = 4.6; distance < 5.05; distance += 0.1) {
            HitChance limited = new HitChance(ringSolver(distance, 12), false);
            HitChance free = new HitChance(ringSolver(distance, 20), false);
            for (double pitch = 48; pitch <= 60; pitch += 1) {
                List<HitChance.SpeedRange> expected = free.scoringSpeeds(pitch), actual = limited.scoringSpeeds(pitch);
                assertEquals(expected.size(), actual.size());
                for (int i = 0; i < expected.size(); i++) {
                    assertEquals(expected.get(i).low(), actual.get(i).low(), 1e-3, distance + " m, " + pitch + " deg, slowest");
                    assertEquals(expected.get(i).high(), actual.get(i).high(), 1e-3, distance + " m, " + pitch + " deg, fastest");
                }
            }

            double tilt = new TrajectoryOptimalChooser(shooterAt(distance, -1), target(), ring(12), balancedCost(), List.of(), OptimalResolution.BALANCED)
                    .getBestTrajectory().getTolerance().getEllipseAngle();
            if (!Double.isNaN(previousTilt)) assertEquals(previousTilt, tilt, 0.5, "tilt jumps at " + distance + " m");
            previousTilt = tilt;
        }
    }

    private static PhysicalValues ring(double maxVel) {
        return new PhysicalValues(50, 90, 6, maxVel, 0.002, 0.01, 1, 0.1, 0.235, 0.178, 0.127, 0.5, 1, "RING", null, null);
    }

    private static TrajectorySolver ringSolver(double distance, double maxVel) {
        return new TrajectorySolver(shooterAt(distance, -1), target(), ring(maxVel), List.of(), OptimalResolution.BALANCED);
    }

    @Test
    void normalTailMatchesKnownValues() {
        assertEquals(0.5, HitChance.chanceAbove(0), 1e-6);
        assertEquals(0.158655254, HitChance.chanceAbove(1), 1e-6);
        assertEquals(0.977249868, HitChance.chanceAbove(-2), 1e-6);
        assertEquals(1, HitChance.chanceAbove(6) / 9.865876e-10, 1e-5, "tiny chances stay exact");
    }

    @Test
    void noShotWhenNothingScores() {
        PhysicalValues hw = defaultBall();
        TrajectoryOptimalChooser chooser = new TrajectoryOptimalChooser(shooterAt(15, 0), target(), hw, ONLY_CHANCE, List.of(), OptimalResolution.FAST);
        assertNull(chooser.getBestTrajectory());
        assertTrue(chooser.calculateTrajectories().isEmpty());
        assertTrue(chooser.calculatePitchScores().isEmpty());
    }

    private static Trajectory best(SimulationType type, Setup setup, double distance, double radialVelocity, PhysicalValues hw) {
        Trajectory best = type.create(shooterAt(distance, radialVelocity), setup.target, hw, ONLY_CHANCE, setup.obstacles, "FAST").getBestTrajectory();
        assertNotNull(best, type + " must find a shot");
        return best;
    }

    private static double missChance(BruteForce brute, Trajectory shot) {
        return brute.missChance(shot.getInitialShootingVelocity().getAngle().getDegrees(), shot.getInitialShootingVelocity().getNorm());
    }
}
