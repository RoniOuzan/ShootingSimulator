package com.shooting_simulator.simulation.rapidfire;

import com.shooting_simulator.simulation.rapidfire.RapidFire.WheelShot;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

import java.util.Arrays;
import java.util.List;
import java.util.Random;

import static org.junit.jupiter.api.Assertions.*;

/** The flywheel against hand calculations, and a burst against a simulation with tiny steps. */
class RapidFireTest {

    private static final double BALL = 0.22;
    private static final double NO_LIMIT = 10_000;

    private static Flywheel wheel(Motor motor, double inertia, double supply, double stator) {
        return new Flywheel(motor, 2, 22.0 / 18, 0.0508, inertia, supply, stator, 1, 0.65);
    }

    private static Flywheel lastYears() {
        return wheel(Motor.KRAKEN_X60, 0.004, 60, 120);
    }

    @ParameterizedTest
    @EnumSource(Motor.class)
    void theMotorsAreTheOnesFromTheirDataSheets(Motor motor) {
        double[] sheet = switch (motor) { // stall torque, stall current, free speed (RPM)
            case KRAKEN_X60 -> new double[]{7.09, 366, 6000};
            case KRAKEN_X44 -> new double[]{4.11, 279, 7758};
            case FALCON_500 -> new double[]{4.69, 257, 6380};
            case NEO_VORTEX -> new double[]{3.60, 211, 6784};
            case NEO -> new double[]{2.6, 105, 5676};
            case MINION -> new double[]{3.17, 211, 7704};
        };
        Flywheel direct = new Flywheel(motor, 1, 1, 0.05, 0.002, NO_LIMIT, NO_LIMIT, 1, 0.6);
        assertEquals(sheet[1], direct.current(0), 1e-6, "stall current");
        assertEquals(sheet[0], direct.acceleration(0) * 0.002 / 0.05, sheet[0] * 0.02, "stall torque, less the friction WPILib leaves in it");
        assertEquals(sheet[2] * 2 * Math.PI / 60 * 0.05, direct.topSpeed(), 1e-9, "free speed");
        assertEquals(0, direct.acceleration(direct.topSpeed()), 1e-6, "nothing left at the free speed");
    }

    @Test
    void theBatteryNeverGivesMoreThanTheSupplyLimit() {
        Flywheel wheel = lastYears();
        for (double speed = 0; speed < wheel.topSpeed(); speed += 0.5) {
            double current = wheel.current(speed);
            double made = speed / 0.0508 * 22 / 18 * Motor.KRAKEN_X60.voltsPerSpeed;
            double voltage = made + current * Motor.KRAKEN_X60.resistance;
            assertTrue(voltage <= 12 + 1e-9 && current <= 120 + 1e-9 && voltage * current <= 12 * 60 + 1e-6, "at " + speed);
            boolean atLimit = Math.abs(voltage - 12) < 1e-6 || Math.abs(current - 120) < 1e-6 || Math.abs(voltage * current - 720) < 1e-4;
            assertTrue(atLimit, "the motors use everything they are allowed at " + speed);
        }
    }

    @Test
    void oneBallTakesItsMomentumFromTheWheel() {
        // 8 m/s of exit speed from 12.31 m/s of wheel; the wheel weighs 0.004 / 0.0508^2 = 1.55 kg at its surface
        double drop = lastYears().drop(8 / 0.65, BALL);
        assertEquals(0.22 * 8 / 1.55, drop, 0.001);
        assertEquals(0.0508 * drop * 0.004 / (0.0508 * 0.0508), BALL * 8 * 0.0508, 1e-9, "angular momentum lost and gained");
    }

    @Test
    void recoversAsFastAsAConstantTorqueLetsIt() {
        // 20 A of stator current is less than the voltage and the battery allow here, so the torque stays the same
        Flywheel wheel = wheel(Motor.KRAKEN_X60, 0.004, NO_LIMIT, 20);
        double torque = 2 * (20 - 2) * 7.09 / 366 * 22 / 18; // at the wheel
        double seconds = 0.004 * (wheel.drop(8 / 0.65, BALL) / 0.0508) / torque;
        assertEquals(seconds, new RapidFire(wheel, BALL, 8).recoveryTime(), seconds * 1e-3);

        Flywheel eased = new Flywheel(Motor.KRAKEN_X60, 2, 22.0 / 18, 0.0508, 0.004, NO_LIMIT, 20, 0.5, 0.65);
        assertEquals(2 * seconds, new RapidFire(eased, BALL, 8).recoveryTime(), seconds * 1e-3, "with half the push");
    }

    @ParameterizedTest(name = "{0}, inertia {1}, {2} balls/s, {3} m/s")
    @CsvSource({"KRAKEN_X60, 0.004, 12, 8", "KRAKEN_X60, 0.002, 30, 10", "NEO, 0.006, 25, 9", "NEO, 0.003, 30, 12", "KRAKEN_X44, 0.004, 20, 11"})
    void aBurstIsWhatTinyStepsGive(Motor motor, double inertia, double rate, double exitSpeed) {
        Flywheel wheel = wheel(motor, inertia, 40, 60);
        RapidFire rapidFire = new RapidFire(wheel, BALL, exitSpeed);
        double[] times = RapidFire.fireTimes(30, rate, new Random(3));
        List<WheelShot> burst = rapidFire.burst(times);

        double full = rapidFire.setpoint() / wheel.efficiency();
        double surface = full, step = 2e-6;
        for (int i = 0; i < times.length; i++) {
            assertEquals(surface * wheel.efficiency(), burst.get(i).before(), 0.003, "ball " + i);
            surface -= wheel.drop(surface, BALL);
            assertEquals(surface * wheel.efficiency(), burst.get(i).after(), 0.003, "after ball " + i);
            if (i + 1 == times.length) break;
            for (double t = times[i]; t < times[i + 1]; t += step) surface = Math.min(full, surface + wheel.acceleration(surface) * step);
        }
    }

    @Test
    void everyBallGetsFullSpeedWhenTheWheelHasTime() {
        RapidFire rapidFire = new RapidFire(lastYears(), BALL, 8);
        double slowEnough = 0.3 / rapidFire.recoveryTime(); // the shortest gap there is, still long enough
        for (WheelShot shot : rapidFire.burst(RapidFire.fireTimes(50, slowEnough, new Random(1)))) {
            assertEquals(8, shot.before(), 1e-9);
            assertTrue(shot.after() < 8);
        }
        assertEquals(0.25, rapidFire.missChance(20, slowEnough, speed -> speed > 7.999 ? 0.25 : 1), 1e-9);
    }

    @Test
    void fasterFireNeverLeavesTheWheelMoreSpeed() {
        RapidFire rapidFire = new RapidFire(wheel(Motor.NEO, 0.004, 40, 60), BALL, 9);
        double previous = 0;
        for (int rate = 1; rate <= 30; rate++) {
            double lost = rapidFire.missChance(25, rate, speed -> 1 - speed / 9);
            assertTrue(lost >= previous - 1e-12, rate + " balls/s");
            previous = lost;
        }
        assertTrue(previous > 0.05, "at 30 balls/s two NEOs must fall behind: " + previous);
    }

    /** The shares are calculated, not fired: they must be what many random bursts come to. */
    @ParameterizedTest(name = "{0} balls/s")
    @CsvSource({"5", "12", "18", "26"})
    void theSharesOfSpeedAreThoseOfManyRandomBursts(double rate) {
        RapidFire rapidFire = new RapidFire(lastYears(), BALL, 9);
        double[] shares = rapidFire.speedShares(25, rate);
        assertEquals(1, Arrays.stream(shares).sum(), 1e-9);

        int bursts = 4000;
        Random random = new Random(7);
        double fired = 0, firedSquared = 0, slow = 0;
        for (int i = 0; i < bursts; i++) {
            for (WheelShot shot : rapidFire.burst(RapidFire.fireTimes(25, rate, random))) {
                fired += shot.before() / (25 * bursts);
                firedSquared += shot.before() * shot.before() / (25 * bursts);
                if (shot.before() < 8.9) slow += 1.0 / (25 * bursts);
            }
        }
        double mean = 1 - rapidFire.missChance(25, rate, speed -> 1 - speed);
        assertEquals(fired, mean, 0.005, "average speed");
        double spread = Math.sqrt(Math.max(0, 1 - rapidFire.missChance(25, rate, speed -> 1 - speed * speed) - mean * mean));
        assertEquals(Math.sqrt(Math.max(0, firedSquared - fired * fired)), spread, 0.01, "spread of the speeds");
        assertEquals(slow, rapidFire.missChance(25, rate, speed -> speed < 8.9 ? 1 : 0), 0.01, "balls slower than 8.9 m/s");
    }

    /** Kept for speeds 0.1 m/s apart, and as good as calculated in between. */
    @Test
    void theKeptSharesAreAsGoodAsCalculatedOnes() {
        for (double rate : new double[]{12, 20}) {
            BurstSpeeds kept = BurstSpeeds.of(new Burst(rate, 25, lastYears()), BALL);
            assertSame(kept, BurstSpeeds.of(new Burst(rate, 25, lastYears()), BALL), "the same burst is not calculated again");
            for (double speed = 7.03; speed < 11; speed += 0.17) {
                double[] expected = new RapidFire(lastYears(), BALL, speed).speedShares(25, rate), actual = kept.shares(speed);
                double upToHere = 0, expectedUpToHere = 0;
                for (int i = 0; i < expected.length; i++) {
                    upToHere += actual[i];
                    expectedUpToHere += expected[i];
                    assertEquals(expectedUpToHere, upToHere, 0.004, rate + " balls/s, " + speed + " m/s, up to step " + i);
                }
            }
        }
    }

    @Test
    void asksForNoMoreThanTheMotorsCanReach() {
        Flywheel slow = new Flywheel(Motor.NEO, 1, 3, 0.05, 0.003, 40, 60, 1, 0.6);
        double top = slow.topSpeed() * 0.6;
        assertTrue(top < 8, "this gearing must be too slow: " + top);
        assertEquals(0.98 * top, new RapidFire(slow, BALL, 8).setpoint(), 1e-9);
        assertTrue(Double.isFinite(new RapidFire(slow, BALL, 8).recoveryTime()));
        assertEquals(0.98 * top, BurstSpeeds.of(new Burst(5, 25, slow), BALL).setpoint(8), 1e-9);
    }
}
