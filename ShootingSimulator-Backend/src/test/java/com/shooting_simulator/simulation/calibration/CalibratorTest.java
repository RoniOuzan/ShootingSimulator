package com.shooting_simulator.simulation.calibration;

import com.shooting_simulator.TestFixtures;
import com.shooting_simulator.robot.FakeFlywheel;
import com.shooting_simulator.robot.ShotLogger;
import com.shooting_simulator.simulation.calibration.Calibrator.CalibrationResult;
import com.shooting_simulator.simulation.calibration.Calibrator.Status;
import com.shooting_simulator.simulation.records.PhysicalValues;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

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
        Random random = new Random(seed);
        Calibrator oracle = new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, truth.projectile(), HOOD, List.of(new CalibrationShot(1, 0, 20, 10, 0)));
        PhysicalValues flight = oracle.flight(truth.drag(), truth.lift());

        List<double[]> plan = new ArrayList<>();
        for (double[] s : stationary) for (int k = 0; k < 2; k++) plan.add(new double[]{s[0], s[1], 0});
        for (double[] s : driving) plan.add(s);

        List<CalibrationShot> shots = new ArrayList<>();
        for (double[] p : plan) {
            double distance = p[0], hood = p[1], radial = p[2];
            double centred = oracle.exitSpeed(new CalibrationShot(distance, radial, hood, 1, 0), flight);
            double jitter = (random.nextDouble() * 2 - 1) * 0.03;
            double exit = centred * (1 + jitter);
            // Near the slowest shot that still rises to the target height, a slow jitter never comes back down through
            // it (a real shot like that falls short and cannot be measured there), so jitter that shot fast instead.
            if (!Double.isFinite(oracle.landing(new CalibrationShot(distance, radial, hood, 1, 0), exit, flight))) {
                exit = centred * (1 + Math.abs(jitter));
            }
            double wheel = exit / truth.eta(hood, 12);
            for (int k = 0; k < 20; k++) wheel = exit / truth.eta(hood, wheel); // eta may depend on the wheel speed itself
            double landed = oracle.landing(new CalibrationShot(distance, radial, hood, wheel, 0), exit, flight);
            assertTrue(Double.isFinite(landed), "planned shot never crosses the target height: " + java.util.Arrays.toString(p));
            shots.add(new CalibrationShot(distance, radial, hood, wheel, landed + random.nextGaussian() * noiseMeters));
        }
        return shots;
    }

    private static CalibrationResult calibrate(PhysicalValues startingGuess, List<CalibrationShot> shots, boolean fitDrag, boolean fitLift) {
        return new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, startingGuess, HOOD, shots).calibrate(fitDrag, fitLift);
    }

    private static PhysicalValues guess(double drag, double lift) {
        return projectileWith("BALL", drag, lift);
    }

    @Test
    void anExactShotGivesTheTrueEfficiency() {
        List<CalibrationShot> shots = shoot(PLAIN, 0, 1, new double[][]{{3, 27}}, new double[0][]);
        Calibrator calibrator = new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, PLAIN.projectile(), HOOD, shots);
        Calibrator.Fit fit = calibrator.fit(PLAIN.drag(), PLAIN.lift());

        for (int i = 0; i < shots.size(); i++) {
            assertEquals(PLAIN.eta(27, shots.get(i).wheelSpeed()), fit.etas()[i], 1e-3, "shot " + i);
        }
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
            ShotLogger logger = new ShotLogger(folder);
            FakeFlywheel robot = new FakeFlywheel(logger, seed);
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
                logged.add(new CalibrationShot(log.distance(), log.radialVelocity(), log.hoodDegrees(), log.wheelSurfaceSpeed(), shot.miss()));
            }
            logger.close();
            assertEquals(logged.size(), robot.logged.size());

            CalibrationResult result = calibrate(guess(0.5, 0.5), logged, false, true);
            assertEquals(truth.eta(18, 12), result.eta().at(18), 0.015, "seed " + seed);
            assertEquals(truth.eta(36, 12), result.eta().at(36), 0.015, "seed " + seed);
            assertEquals(truth.lift(), result.lift().value(), 0.7, "seed " + seed + " " + result.lift());
            assertTrue(result.rms() < 0.08, "seed " + seed + " rms " + result.rms());
        }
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

    @Test
    void wheelSpeedDependenceIsFlagged() {
        Truth slipping = new Truth(0.5, 1.0, 0.62, 0.003, -0.01);
        CalibrationResult result = calibrate(slipping.projectile(), shoot(slipping, 0.02, 5, STATIONARY, DRIVING), false, false);
        assertTrue(result.speedCheck().enoughData(), result.speedCheck().message());
        assertTrue(result.speedCheck().significant(), result.speedCheck().message());

        CalibrationResult plain = calibrate(PLAIN.projectile(), shoot(PLAIN, 0.02, 5, STATIONARY, DRIVING), false, false);
        assertTrue(plain.speedCheck().enoughData(), plain.speedCheck().message());
        assertFalse(plain.speedCheck().significant(), plain.speedCheck().message());
    }

    @Test
    void tooFewShotsForTheSpeedCheckSaySo() {
        CalibrationResult result = calibrate(PLAIN.projectile(), shoot(PLAIN, 0.02, 6, new double[][]{{3, 27}}, new double[0][]), false, false);
        assertFalse(result.speedCheck().enoughData());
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
        List<CalibrationShot> shots = List.of(new CalibrationShot(3, 0, 27, 12, 0.1));
        PhysicalValues byDefault = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "FOOTBALL");
        PhysicalValues set = TestFixtures.physical(0, 90, 1, 30, 0.5, 1.0, "FOOTBALL");
        set.liftCoeff = 0.25;

        assertEquals(0.12, new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, byDefault, HOOD, shots).calibrate(false, false).lift().value(), 1e-12);
        assertEquals(0.25, new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, set, HOOD, shots).calibrate(false, false).lift().value(), 1e-12);

        // And it changes the flight. (On this steep shot more lift lands it shorter: lift acts at right angles to the
        // velocity, so while climbing steeply it pushes back as much as up.)
        Calibrator calibrator = new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, byDefault, HOOD, shots);
        double low = calibrator.landing(shots.get(0), 9, calibrator.flight(0.5, 0.12));
        double high = calibrator.landing(shots.get(0), 9, calibrator.flight(0.5, 0.25));
        assertTrue(Math.abs(high - low) > 0.03, "landing with Cl 0.12: " + low + ", with 0.25: " + high);
    }

    @Test
    void noShotsIsAnError() {
        assertThrows(IllegalArgumentException.class,
                () -> new Calibrator(SHOOTER_HEIGHT, TARGET_HEIGHT, PLAIN.projectile(), HOOD, List.of()));
    }
}
