package com.shooting_simulator.simulation.calibration;

import com.shooting_simulator.TestFixtures;
import com.shooting_simulator.robot.FakeFlywheel;
import com.shooting_simulator.robot.ShotLogger;
import com.shooting_simulator.simulation.calibration.Calibrator.CalibrationResult;
import com.shooting_simulator.simulation.calibration.Calibrator.Status;
import com.shooting_simulator.simulation.records.PhysicalValues;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Calibration against a made-up shooter: shots are generated from known "true" values (wheel efficiency over hood
 * angle, drag, lift) with measurement noise, and the calibration must find those values again.
 */
class CalibratorTest {

    private static final double SHOOTER_HEIGHT = TestFixtures.SHOOTER_HEIGHT;
    private static final double TARGET_HEIGHT = TestFixtures.TARGET_HEIGHT;
    /** A hood measured from vertical: pitch = 90 - hood. */
    private static final Mechanism HOOD = new Mechanism(90, -1);

    /** Stationary shots: two hood angles per distance. */
    private static final double[][] STATIONARY = {
            {1.5, 18}, {1.5, 24}, {2.5, 22}, {2.5, 28}, {3.5, 26}, {3.5, 32}, {4.5, 30}, {4.5, 36}};
    /**
     * Shots while driving: distance, hood, radial velocity. Driving in fast at close range is left out: there the ball
     * barely rises to the target height, and a slightly slow shot never comes down through it to be measured.
     */
    private static final double[][] DRIVING = {
            {2.5, 17, 1.5}, {2.5, 21, -1.5}, {3.5, 25, 1.5}, {3.5, 29, -2.5}, {4.5, 29, 2.5}, {4.5, 33, -1.5}};

    /** The made-up shooter's truth. Lift is the spin for a ball, the lift coefficient for any other shape. */
    private record Truth(double drag, double lift, double etaAt25, double etaPerDegree, double etaPerMps, String shape) {
        Truth(double drag, double lift, double etaAt25, double etaPerDegree, double etaPerMps) {
            this(drag, lift, etaAt25, etaPerDegree, etaPerMps, "BALL");
        }

        double eta(double hood, double wheel) {
            return this.etaAt25 + this.etaPerDegree * (hood - 25) + this.etaPerMps * (wheel - 12);
        }

        PhysicalValues projectile() {
            return projectileWith(this.shape, this.drag, this.lift);
        }
    }

    private static PhysicalValues projectileWith(String shape, double drag, double lift) {
        boolean ball = "BALL".equals(shape);
        PhysicalValues values = TestFixtures.physical(0, 90, 1, 30, drag, ball ? lift : 1.0, shape);
        if (!ball) values.liftCoeff = lift;
        return values;
    }

    private static final Truth PLAIN = new Truth(0.5, 1.0, 0.62, 0.003, 0);

    /**
     * Shoots the made-up shooter: aims near the mark with a few percent of speed jitter (as tuning by hand does),
     * then records where the ball really landed, plus measurement noise.
     */
    private static List<CalibrationShot> shoot(Truth truth, double noiseMeters, long seed, double[][] stationary, double[][] driving) {
        return shoot(truth, TARGET_HEIGHT, 0, noiseMeters, seed, stationary, driving);
    }

    /** {@code hoodOffset}: how many degrees steeper the ball leaves than the hood says. */
    private static List<CalibrationShot> shoot(Truth truth, double landingHeight, double hoodOffset, double noiseMeters, long seed,
                                               double[][] stationary, double[][] driving) {
        Random random = new Random(seed);
        Calibrator oracle = new Calibrator(SHOOTER_HEIGHT, truth.projectile(), new Mechanism(90 + hoodOffset, -1),
                List.of(new CalibrationShot(1, 0, 20, 10, 0, landingHeight)));
        PhysicalValues flight = oracle.flight(truth.drag(), truth.lift());

        List<double[]> plan = new ArrayList<>();
        for (double[] s : stationary) for (int k = 0; k < 2; k++) plan.add(new double[]{s[0], s[1], 0});
        for (double[] s : driving) plan.add(s);

        List<CalibrationShot> shots = new ArrayList<>();
        for (double[] p : plan) {
            double distance = p[0], hood = p[1], radial = p[2];
            double centred = oracle.exitSpeed(new CalibrationShot(distance, radial, hood, 1, 0, landingHeight), flight);
            double jitter = (random.nextDouble() * 2 - 1) * 0.03;
            double exit = centred * (1 + jitter);
            // Near the slowest shot that still rises to the target height, a slow jitter never comes back down through
            // it (a real shot like that falls short and cannot be measured there), so jitter that shot fast instead.
            if (!Double.isFinite(oracle.landing(new CalibrationShot(distance, radial, hood, 1, 0, landingHeight), exit, flight))) {
                exit = centred * (1 + Math.abs(jitter));
            }
            double wheel = exit / truth.eta(hood, 12);
            for (int k = 0; k < 20; k++) wheel = exit / truth.eta(hood, wheel); // eta may depend on the wheel speed itself
            double landed = oracle.landing(new CalibrationShot(distance, radial, hood, wheel, 0, landingHeight), exit, flight);
            assertTrue(Double.isFinite(landed), "planned shot never crosses the target height: " + java.util.Arrays.toString(p));
            shots.add(new CalibrationShot(distance, radial, hood, wheel, landed + random.nextGaussian() * noiseMeters, landingHeight));
        }
        return shots;
    }

    private static CalibrationResult calibrate(PhysicalValues startingGuess, List<CalibrationShot> shots, boolean fitDrag, boolean fitLift) {
        return new Calibrator(SHOOTER_HEIGHT, startingGuess, HOOD, shots).calibrate(fitDrag, fitLift, false, false, true);
    }

    private static PhysicalValues guess(double drag, double lift) {
        return projectileWith("BALL", drag, lift);
    }

    @Test
    void anExactShotGivesTheTrueEfficiency() {
        List<CalibrationShot> shots = shoot(PLAIN, 0, 1, new double[][]{{3, 27}}, new double[0][]);
        CalibrationResult result = calibrate(PLAIN.projectile(), shots, false, false);
        for (Calibrator.ShotResult shot : result.shots()) assertEquals(PLAIN.eta(27, 12), shot.eta(), 1e-3);
        assertEquals(PLAIN.eta(27, 12), result.eta().at(27), 1e-3);
    }

    @Test
    void stationaryShotsRecoverTheEfficiencyLine() {
        List<CalibrationShot> shots = shoot(PLAIN, 0.03, 2, STATIONARY, new double[0][]);
        CalibrationResult result = calibrate(PLAIN.projectile(), shots, false, false);

        assertEquals(Status.KEPT, result.drag().status());
        assertEquals(Status.KEPT, result.lift().status());
        assertEquals(shots.size(), result.explainedShots());
        assertEquals(PLAIN.eta(18, 12), result.eta().at(18), 0.01);
        assertEquals(PLAIN.eta(36, 12), result.eta().at(36), 0.01);
        assertTrue(result.rms() < 0.06, "rms " + result.rms());
    }

    @Test
    void drivingShotsPinDownLift() {
        Truth truth = new Truth(0.5, 2.0, 0.62, 0.003, 0);
        List<CalibrationShot> shots = shoot(truth, 0.03, 3, STATIONARY, DRIVING);
        CalibrationResult result = calibrate(guess(0.5, 0.5), shots, false, true);

        assertNotEquals(Status.UNDETERMINED, result.lift().status(), result.lift().toString());
        assertEquals(truth.lift(), result.lift().value(), 0.5, result.lift().toString());
        assertEquals(truth.eta(18, 12), result.eta().at(18), 0.01);
        assertTrue(result.rms() < 0.06, "rms " + result.rms());
    }

    /** The whole chain: the exported ShotLogger notices the shots on a made-up robot, and only the landings are added. */
    @Test
    void shotsLoggedByTheRobotFindTheShooter(@TempDir File folder) {
        Truth truth = new Truth(0.5, 2.0, 0.62, 0.003, 0);
        for (int seed = 0; seed < 5; seed++) {
            FakeFlywheel robot = new FakeFlywheel(folder, seed);
            List<CalibrationShot> logged = new ArrayList<>();
            for (CalibrationShot shot : shoot(truth, 0.03, seed, STATIONARY, DRIVING)) {
                robot.hood = shot.hood();
                robot.drive(8, 0);
                robot.spinUp(shot.wheelSpeed());
                robot.drive(shot.distance() + shot.radialVelocity() * 0.33, shot.radialVelocity());
                robot.run(0.3);
                robot.fire(); // leaves 0.03 s later, at the shot's distance
                robot.run(0.5);
                ShotLogger.Shot log = robot.logged.get(logged.size());
                logged.add(new CalibrationShot(log.distance(), log.radialVelocity(), log.hoodDegrees(), log.wheelSurfaceSpeed(), shot.miss(), TARGET_HEIGHT));
            }
            robot.logger.close();
            assertEquals(logged.size(), robot.logged.size());

            CalibrationResult result = calibrate(guess(0.5, 0.5), logged, false, true);
            assertEquals(truth.eta(18, 12), result.eta().at(18), 0.015, "seed " + seed);
            assertEquals(truth.eta(36, 12), result.eta().at(36), 0.015, "seed " + seed);
            assertEquals(truth.lift(), result.lift().value(), 0.7, "seed " + seed + " " + result.lift());
            assertTrue(result.rms() < 0.08, "seed " + seed + " rms " + result.rms());
        }
    }

    /** Balls that differ by a known pitch and speed error, all fired with the same few settings. Hood 40 is a pitch of 50. */
    private static List<CalibrationShot> repeat(double pitchError, double speedError, long seed, int shotsEach, double... hoods) {
        Random random = new Random(seed);
        Calibrator oracle = new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, List.of(new CalibrationShot(1, 0, 20, 10, 0, FLOOR)));
        PhysicalValues flight = oracle.flight(PLAIN.drag(), PLAIN.lift());
        List<CalibrationShot> shots = new ArrayList<>();
        for (double hood : hoods) {
            for (int i = 0; i < shotsEach; i++) {
                double wheel = 8 / PLAIN.eta(hood, 12) * (1 + 0.005 * random.nextGaussian()); // which the robot measures
                double exit = wheel * PLAIN.eta(hood, 12) * (1 + random.nextGaussian() * speedError / PhysicalValues.ERROR_SPEED);
                double mark = Math.round(random.nextDouble() * 3) + 2; // it doesn't matter where the landing is measured from
                double landed = oracle.landing(new CalibrationShot(mark, 0, hood + pitchError * random.nextGaussian(), wheel, 0, FLOOR), exit, flight);
                shots.add(new CalibrationShot(mark, 0, hood, wheel, landed + 0.02 * random.nextGaussian(), FLOOR));
            }
        }
        return shots;
    }

    private static final double FLOOR = 0.075;

    private static ShooterErrors errorsOf(List<CalibrationShot> shots) {
        return new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, shots).calibrate(false, false, false, false, true).errors();
    }

    @ParameterizedTest(name = "{0} deg {1} m/s")
    @CsvSource({"0.35, 0.1", "0.7, 0.1", "0.35, 0.2", "0.7, 0.05"})
    void theSpreadOfRepeatedShotsShowsBothErrors(double pitchError, double speedError) {
        int seeds = 60, pitchInRange = 0, speedInRange = 0;
        List<Double> pitches = new ArrayList<>(), speeds = new ArrayList<>();
        for (int seed = 0; seed < seeds; seed++) {
            ShooterErrors errors = errorsOf(repeat(pitchError, speedError, seed, 20, 40, 15));
            assertTrue(errors.shots() >= 39, "normal shots count: " + errors.shots());
            pitches.add(errors.pitch().value());
            speeds.add(errors.speed().value());
            if (errors.pitch().low() - 0.005 <= pitchError && pitchError <= errors.pitch().high() + 0.005) pitchInRange++;
            if (errors.speed().low() - 0.003 <= speedError && speedError <= errors.speed().high() + 0.003) speedInRange++;
        }
        pitches.sort(null);
        speeds.sort(null);
        assertEquals(pitchError, pitches.get(seeds / 2), 0.06, "pitch error, the middle of many tries");
        assertEquals(speedError, speeds.get(seeds / 2), 0.012, "speed error, the middle of many tries");
        // 8 out of 10, give or take what 60 tries can tell
        assertTrue(pitchInRange >= 0.68 * seeds, "pitch in its range only " + pitchInRange + " times of " + seeds);
        assertTrue(speedInRange >= 0.68 * seeds, "speed in its range only " + speedInRange + " times of " + seeds);
    }

    /** Near 45 degrees the pitch hardly moves the landing, so that is all it can tell. */
    @Test
    void oneFlatSettingShowsOnlyTheSpeedError() {
        int known = 0;
        for (int seed = 0; seed < 20; seed++) {
            ShooterErrors errors = errorsOf(repeat(0.35, 0.1, seed, 25, 42));
            assertFalse(errors.pitch().isKnown(), "pitch " + errors.pitch());
            if (errors.speed().isKnown()) known++;
        }
        assertTrue(known >= 18, "speed known only " + known + " times of 20");
    }

    @Test
    void oneJammedBallDoesNotCount() {
        List<CalibrationShot> shots = repeat(0.35, 0.1, 3, 20, 40, 15);
        ShooterErrors clean = errorsOf(shots);
        CalibrationShot jammed = shots.get(7);
        shots.set(7, new CalibrationShot(jammed.distance(), 0, jammed.hood(), jammed.wheelSpeed(), jammed.miss() - 1.5, FLOOR));
        ShooterErrors withJam = errorsOf(shots);
        assertEquals(39, withJam.shots());
        assertEquals(clean.speed().value(), withJam.speed().value(), 0.015);
        assertEquals(clean.pitch().value(), withJam.pitch().value(), 0.1);
    }

    @Test
    void shotsThatAreAllDifferentShowNoErrors() {
        assertNull(errorsOf(repeat(0.35, 0.1, 1, 1, 15, 20, 25, 30, 35, 40)));
        assertNull(errorsOf(repeat(0.35, 0.1, 1, 3, 40, 15)), "6 shots are too few");
    }

    @Test
    void standingShotsCannotPinDownLift() {
        Truth truth = new Truth(0.5, 2.0, 0.62, 0.003, 0);
        CalibrationResult result = calibrate(guess(0.5, 0.5), shoot(truth, 0.03, 3, STATIONARY, new double[0][]), false, true);

        assertEquals(Status.UNDETERMINED, result.lift().status(), result.lift().toString());
        assertEquals(0.5, result.lift().value(), "an undetermined value keeps the starting guess");
    }

    @Test
    void dragIsFoundFromStandingShotsAcrossHoodAngles() {
        // One efficiency line has to serve every hood angle and distance, so a wrong drag shows even standing still.
        Truth draggy = new Truth(0.8, 1.0, 0.62, 0.003, 0);
        CalibrationResult result = calibrate(guess(0.5, 1.0), shoot(draggy, 0.03, 7, STATIONARY, new double[0][]), true, false);

        assertEquals(Status.FITTED, result.drag().status(), result.drag().toString());
        assertEquals(draggy.drag(), result.drag().value(), 0.1, result.drag().toString());
        assertTrue(result.rms() < 0.06, "rms " + result.rms());
    }

    @Test
    void dragAndLiftTogetherNeedDrivingShots() {
        Truth truth = new Truth(0.8, 1.0, 0.62, 0.003, 0);

        CalibrationResult driving = calibrate(guess(0.5, 0.5), shoot(truth, 0.03, 7, STATIONARY, DRIVING), true, true);
        assertEquals(truth.drag(), driving.drag().value(), 0.1, driving.drag().toString());
        assertEquals(truth.lift(), driving.lift().value(), 0.4, driving.lift().toString());
        assertNotEquals(Status.UNDETERMINED, driving.drag().status());
        assertNotEquals(Status.UNDETERMINED, driving.lift().status());

        CalibrationResult standing = calibrate(guess(0.5, 0.5), shoot(truth, 0.03, 7, STATIONARY, new double[0][]), true, true);
        assertEquals(Status.UNDETERMINED, standing.lift().status(), standing.lift().toString());
        assertEquals(0.5, standing.lift().value());
        assertNotEquals(Status.UNDETERMINED, standing.drag().status(), "drag is refitted with the lift held: " + standing.drag());
        assertTrue(standing.rms() < 0.06, "rms " + standing.rms());
    }

    @Test
    void aWrongLiftIsCaughtOnlyByDrivingShots() {
        Truth truth = new Truth(0.5, 2.0, 0.62, 0.003, 0);
        // With the wrong lift and only standing shots, the efficiency line still explains everything...
        CalibrationResult standing = calibrate(guess(0.5, 0.5), shoot(truth, 0.03, 4, STATIONARY, new double[0][]), false, false);
        // ...but add driving shots and it no longer can.
        CalibrationResult driving = calibrate(guess(0.5, 0.5), shoot(truth, 0.03, 4, STATIONARY, DRIVING), false, false);

        assertTrue(standing.rms() < 0.06, "standing rms " + standing.rms());
        assertTrue(driving.rms() > standing.rms() * 1.5, "standing " + standing.rms() + " driving " + driving.rms());
    }

    /** The same hood angles from close and far, so with a slow and a fast wheel. */
    private static final double[][] SLOW_AND_FAST_ON_FLOOR = {{2.5, 18}, {5.5, 18}, {3, 26}, {7, 26}, {3.5, 34}, {7.5, 34}};
    private static final double[][] SLOW_AND_FAST_AT_TARGET = {{2, 18}, {5, 18}, {3, 26}, {6.5, 26}, {4, 34}, {7, 34}};

    private static CalibrationResult findWheelSpeed(Truth truth, double noise, long seed, boolean fitWheelSpeed) {
        List<CalibrationShot> shots = new ArrayList<>(shoot(truth, FLOOR, 0, noise, seed, SLOW_AND_FAST_ON_FLOOR, new double[0][]));
        shots.addAll(shoot(truth, TARGET_HEIGHT, 0, noise, seed + 1000, SLOW_AND_FAST_AT_TARGET, new double[0][]));
        return new Calibrator(SHOOTER_HEIGHT, truth.projectile(), HOOD, shots).calibrate(true, false, true, fitWheelSpeed, true);
    }

    /** How far off the share of the wheel's speed that the ball gets is, on average over slow and fast wheels. */
    private static double shareOff(Truth truth, CalibrationResult result) {
        double off = 0;
        for (double wheel : new double[]{10, 12, 14, 16}) {
            off += Math.abs(result.eta().at(26) + result.extraSpeed().value() / wheel - truth.eta(26, wheel)) / 4;
        }
        return off;
    }

    @ParameterizedTest
    @CsvSource({"-0.01", "0", "0.006"})
    void slowAndFastShotsShowHowTheEfficiencyChangesWithWheelSpeed(double perMps) {
        Truth truth = new Truth(0.5, 1.0, 0.62, 0.003, perMps);
        double off = 0, without = 0;
        int seeds = 10;
        for (int seed = 0; seed < seeds; seed++) {
            CalibrationResult result = findWheelSpeed(truth, 0.05, seed, true);
            assertNotEquals(Status.UNDETERMINED, result.extraSpeed().status(), "seed " + seed);
            assertTrue(result.minWheel() < 11 && result.maxWheel() > 14, "slow and fast: " + result.minWheel() + " to " + result.maxWheel());
            off += shareOff(truth, result) / seeds;
            without += shareOff(truth, findWheelSpeed(truth, 0.05, seed, false)) / seeds;
        }
        assertTrue(off < 0.013, "the share is off by " + off);
        if (perMps != 0) assertTrue(without > 1.8 * off, "without it " + without + ", with it " + off);
    }

    @Test
    void anEfficiencyThatDoesntChangeStaysThatWay() {
        // At one height a wrong hood angle would look the same, so it takes more to be sure
        int used = 0;
        for (int seed = 0; seed < 20; seed++) {
            CalibrationResult result = new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, shoot(PLAIN, 0.05, seed, STATIONARY, DRIVING))
                    .calibrate(true, false, true, true, true);
            if (result.extraSpeed().status() == Status.UNDETERMINED) assertEquals(0, result.extraSpeed().value());
            else used++;
        }
        assertTrue(used <= 1, "used " + used + " times of 20");
        assertEquals(Status.KEPT, findWheelSpeed(PLAIN, 0.05, 1, false).extraSpeed().status());

        CalibrationResult oneSetting = new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, shoot(PLAIN, 0.02, 6, new double[][]{{3, 27}}, new double[0][]))
                .calibrate(false, false, true, true, true);
        assertEquals(Status.UNDETERMINED, oneSetting.extraSpeed().status());
    }

    @Test
    void drivingShotsPinDownAFrisbeesLiftCoefficient() {
        // The frisbee's default lift coefficient is 0.15; the made-up one really has 0.3.
        Truth truth = new Truth(0.5, 0.3, 0.62, 0.003, 0, "FRISBEE");
        PhysicalValues startingGuess = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "FRISBEE");
        CalibrationResult result = calibrate(startingGuess, shoot(truth, 0.03, 3, STATIONARY, DRIVING), false, true);

        assertEquals("FRISBEE", result.shape());
        assertNotEquals(Status.UNDETERMINED, result.lift().status(), result.lift().toString());
        assertEquals(truth.lift(), result.lift().value(), 0.08, result.lift().toString());
        assertEquals(truth.eta(18, 12), result.eta().at(18), 0.01);
        assertTrue(result.rms() < 0.06, "rms " + result.rms());
    }

    @Test
    void standingShotsCannotPinDownALiftCoefficient() {
        Truth truth = new Truth(0.5, 0.3, 0.62, 0.003, 0, "RING");
        PhysicalValues startingGuess = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "RING");
        CalibrationResult result = calibrate(startingGuess, shoot(truth, 0.03, 3, STATIONARY, new double[0][]), false, true);

        assertEquals(Status.UNDETERMINED, result.lift().status(), result.lift().toString());
        assertEquals(0.05, result.lift().value(), 1e-12, "an undetermined value keeps the ring's default lift coefficient");
    }

    @Test
    void aShapesLiftCoefficientOverridesItsDefault() {
        List<CalibrationShot> shots = List.of(new CalibrationShot(3, 0, 27, 12, 0.1, TARGET_HEIGHT));
        PhysicalValues byDefault = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "FOOTBALL");
        PhysicalValues set = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "FOOTBALL");
        set.liftCoeff = 0.25;

        assertEquals(0.12, new Calibrator(SHOOTER_HEIGHT, byDefault, HOOD, shots).calibrate(false, false, false, false, true).lift().value(), 1e-12);
        assertEquals(0.25, new Calibrator(SHOOTER_HEIGHT, set, HOOD, shots).calibrate(false, false, false, false, true).lift().value(), 1e-12);

        // And it changes the flight. (On this steep shot more lift lands it shorter: lift acts at right angles to the
        // velocity, so while climbing steeply it pushes back as much as up.)
        Calibrator calibrator = new Calibrator(SHOOTER_HEIGHT, byDefault, HOOD, shots);
        double low = calibrator.landing(shots.get(0), 9, calibrator.flight(0.5, 0.12));
        double high = calibrator.landing(shots.get(0), 9, calibrator.flight(0.5, 0.25));
        assertTrue(Math.abs(high - low) > 0.03, "landing with Cl 0.12: " + low + ", with 0.25: " + high);
    }

    /** Standing shots at the target's height, on top of ones measured on the floor. */
    private static final double[][] AT_TARGET = {{2.5, 18}, {3.5, 25}, {4.5, 32}};
    /** The same as STATIONARY, but flat enough to come down on the floor further away. */
    private static final double[][] ON_FLOOR = {{3, 18}, {4, 24}, {4.5, 30}, {5, 36}};

    private static List<CalibrationShot> atBothHeights(double hoodOffset, double noise, long seed) {
        List<CalibrationShot> shots = new ArrayList<>(shoot(PLAIN, FLOOR, hoodOffset, noise, seed, ON_FLOOR, new double[0][]));
        shots.addAll(shoot(PLAIN, TARGET_HEIGHT, hoodOffset, noise, seed + 1000, AT_TARGET, new double[0][]));
        return shots;
    }

    private static CalibrationResult findHood(List<CalibrationShot> shots) {
        return new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, shots).calibrate(true, false, true, false, true);
    }

    @ParameterizedTest
    @CsvSource({"-3", "0", "2", "4"})
    void shotsMeasuredAtTwoHeightsShowTheHoodsRealAngle(double offset) {
        CalibrationResult exact = findHood(atBothHeights(offset, 0, 1));
        assertEquals(Status.FITTED, exact.hoodOffset().status());
        assertEquals(offset, exact.hoodOffset().value(), 0.05);
        assertEquals(PLAIN.eta(18, 12), exact.eta().at(18), 0.003);
        assertEquals(90 + offset - 18, exact.shots().get(0).pitch(), 0.05, "the pitch shown is the ball's");

        double most = 0, sum = 0;
        int seeds = 20;
        for (int seed = 0; seed < seeds; seed++) {
            CalibrationResult result = findHood(atBothHeights(offset, 0.05, seed));
            assertNotEquals(Status.UNDETERMINED, result.hoodOffset().status(), "seed " + seed);
            most = Math.max(most, Math.abs(result.hoodOffset().value() - offset));
            sum += result.hoodOffset().value() / seeds;
        }
        assertEquals(offset, sum, 0.8, "on average, a little less than it is");
        assertTrue(most < 2, "up to " + most + " degrees off");
    }

    @Test
    void shotsMeasuredAtOneHeightDontShowTheHoodsAngle() {
        CalibrationResult result = findHood(shoot(PLAIN, FLOOR, 3, 0.03, 1, ON_FLOOR, new double[0][]));
        assertEquals(Status.UNDETERMINED, result.hoodOffset().status());
        assertEquals(0, result.hoodOffset().value());

        CalibrationResult notAsked = new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, atBothHeights(3, 0.03, 1)).calibrate(true, false, false, false, true);
        assertEquals(Status.KEPT, notAsked.hoodOffset().status());
        assertEquals(0, notAsked.hoodOffset().value());
    }

    private static CalibrationShot landed(CalibrationShot shot, double miss) {
        return new CalibrationShot(shot.distance(), shot.radialVelocity(), shot.hood(), shot.wheelSpeed(), miss, shot.landingHeight());
    }

    private static List<Integer> leftOut(CalibrationResult result) {
        return IntStream.range(0, result.shots().size()).filter(i -> result.shots().get(i).leftOut()).boxed().toList();
    }

    @Test
    void shotsThatDontBelongAreLeftOut() {
        for (int seed = 0; seed < 10; seed++) {
            List<CalibrationShot> shots = shoot(PLAIN, 0.05, seed, STATIONARY, DRIVING);
            CalibrationResult clean = calibrate(guess(0.5, 1.0), shots, true, false);

            shots.set(5, landed(shots.get(5), shots.get(5).miss() + 1)); // a typo
            shots.set(9, landed(shots.get(9), shots.get(9).miss() - 2)); // and a jam
            CalibrationResult result = calibrate(guess(0.5, 1.0), shots, true, false);
            assertEquals(List.of(5, 9), leftOut(result), "seed " + seed);
            assertEquals(20, result.explainedShots());
            assertEquals(clean.eta().at(27), result.eta().at(27), 0.01, "seed " + seed);
            assertEquals(1, Math.abs(result.shots().get(5).residual()), 0.3, "it still says how far off it is");

            CalibrationResult withThem = new Calibrator(SHOOTER_HEIGHT, guess(0.5, 1.0), HOOD, shots).calibrate(true, false, false, false, false);
            assertEquals(List.of(), leftOut(withThem));
        }
    }

    @Test
    void goodShotsAreNotLeftOut() {
        int wrongly = 0;
        for (int seed = 0; seed < 60; seed++) {
            wrongly += leftOut(calibrate(guess(0.5, 1.0), shoot(PLAIN, 0.08, seed, STATIONARY, DRIVING), true, false)).size();
        }
        assertTrue(wrongly <= 3, wrongly + " of 1320 good shots left out");
    }

    /** The robot often doesn't know its speed well, and a ball flies with it for a second or more. */
    @Test
    void drivingShotsThatScatterCountLess() {
        double off = 0;
        int seeds = 20;
        for (int seed = 0; seed < seeds; seed++) {
            Random random = new Random(seed);
            List<CalibrationShot> shots = new ArrayList<>();
            for (CalibrationShot shot : shoot(PLAIN, 0.03, seed, STATIONARY, DRIVING)) {
                shots.add(shot.radialVelocity() == 0 ? shot : shot.driving(shot.radialVelocity() + 0.3 * random.nextGaussian()));
            }
            CalibrationResult result = calibrate(guess(0.5, 1.0), shots, true, false);
            off += (Math.abs(result.eta().at(18) - PLAIN.eta(18, 12)) + Math.abs(result.eta().at(36) - PLAIN.eta(36, 12))) / 2 / seeds;
        }
        assertTrue(off < 0.006, "efficiency off by " + off);
    }

    private static Mistake suspected(Mechanism mechanism, List<CalibrationShot> shots) {
        Mistake.Suspicion suspicion = Mistake.find(SHOOTER_HEIGHT, FLOOR, TARGET_HEIGHT, guess(0.5, 1.0), mechanism, shots, true, true);
        return suspicion == null ? null : suspicion.mistake();
    }

    @ParameterizedTest
    @EnumSource(Mistake.class)
    void aMistakeWithAllShotsIsNoticed(Mistake mistake) {
        int noticed = 0, seeds = 6;
        for (int seed = 0; seed < seeds; seed++) {
            Truth truth = new Truth(0.4 + 0.05 * seed, 0.6 + 0.2 * seed, 0.62, 0.003, 0);
            List<CalibrationShot> shots = shoot(truth, 0.05, seed, STATIONARY, DRIVING);
            assertNull(suspected(HOOD, shots), "nothing is wrong, seed " + seed);

            List<CalibrationShot> wrong = switch (mistake) {
                case METERS -> shots.stream().map(shot -> landed(shot, shot.miss() / 100)).toList();
                case ONE_ROW_LOW -> IntStream.range(0, shots.size()).mapToObj(i -> landed(shots.get(i), shots.get(Math.max(0, i - 1)).miss())).toList();
                case ONE_ROW_HIGH -> IntStream.range(0, shots.size()).mapToObj(i -> landed(shots.get(i), shots.get(Math.min(shots.size() - 1, i + 1)).miss())).toList();
                default -> mistake.undo(shots, FLOOR, TARGET_HEIGHT);
            };
            if (suspected(mistake == Mistake.HOOD_FROM_VERTICAL ? new Mechanism(0, 1) : HOOD, wrong) == mistake) noticed++;
        }
        assertTrue(noticed >= seeds - 1, noticed + " of " + seeds + " noticed");
    }

    @Test
    void tooFewShotsRaiseNoSuspicion() {
        assertNull(suspected(HOOD, shoot(PLAIN, 0.05, 1, new double[][]{{2.5, 22}, {3.5, 26}, {4.5, 36}}, new double[0][])));
    }

    @Test
    void noShotsIsAnError() {
        assertThrows(IllegalArgumentException.class,
                () -> new Calibrator(SHOOTER_HEIGHT, PLAIN.projectile(), HOOD, List.of()));
    }
}
