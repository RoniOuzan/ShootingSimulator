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
    /** A controller that asks for everything the motors have until the wheel is back. */
    private static final double AT_ONCE = 1e-9;

    private static Flywheel wheel(Motor motor, double inertia, double supply, double stator, double recovery) {
        return new Flywheel(motor, 2, 22.0 / 18, 0.0508, inertia, supply, stator, recovery, 0.65);
    }

    private static Flywheel lastYears() {
        return wheel(Motor.KRAKEN_X60, 0.0056, 60, 120, 0.08);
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
        Flywheel direct = new Flywheel(motor, 1, 1, 0.05, 0.002, NO_LIMIT, NO_LIMIT, AT_ONCE, 0.6);
        double battery = Flywheel.BATTERY / 12; // the data sheets are for 12 V
        assertEquals(sheet[1] * battery, direct.current(0), 1e-6, "stall current");
        assertEquals(sheet[0] * battery, direct.strongest(0) * 0.002 / 0.05, sheet[0] * 0.03, "stall torque, less the friction WPILib leaves in it");
        assertEquals(sheet[2] * battery * 2 * Math.PI / 60 * 0.05, direct.topSpeed(), direct.topSpeed() * 0.004, "free speed");
        assertEquals(0, direct.strongest(direct.topSpeed()), 1e-6, "nothing left at the free speed");
    }

    /** A spinning motor makes a voltage of its own, and only what is left of the battery's can push. */
    @ParameterizedTest
    @EnumSource(Motor.class)
    void motorsGetWeakerTheFasterTheySpin(Motor motor) {
        Flywheel free = new Flywheel(motor, 2, 1.2, 0.05, 0.004, NO_LIMIT, NO_LIMIT, 0.08, 0.6);
        Flywheel limited = new Flywheel(motor, 2, 1.2, 0.05, 0.004, 40, 80, 0.08, 0.6);
        double top = free.topSpeed(), previous = Double.MAX_VALUE, previousLimited = Double.MAX_VALUE;
        for (double share = 0; share <= 1; share += 0.05) {
            // Without current limits a motor's torque is a straight line from its stall torque down to nothing
            assertEquals(free.strongest(0) * (1 - share), free.strongest(share * top), free.strongest(0) * 1e-6, "at " + share + " of the top speed");
            assertTrue(free.strongest(share * top) < previous);
            // The current limits cut that line, but never let it rise
            assertTrue(limited.strongest(share * top) <= Math.min(previousLimited, free.strongest(share * top)) + 1e-9);
            previous = free.strongest(share * top);
            previousLimited = limited.strongest(share * top);
        }
        assertTrue(limited.strongest(0.6 * top) < limited.strongest(0.2 * top) - 1, "the battery's limit gives less torque at speed");
    }

    @Test
    void theBatteryNeverGivesMoreThanTheSupplyLimit() {
        Flywheel wheel = lastYears();
        for (double speed = 0; speed < wheel.topSpeed(); speed += 0.5) {
            double current = wheel.current(speed);
            double made = speed / 0.0508 * 22 / 18 * Motor.KRAKEN_X60.voltsPerSpeed;
            double voltage = made + current * Motor.KRAKEN_X60.resistance;
            double battery = Flywheel.BATTERY;
            assertTrue(voltage <= battery + 1e-9 && current <= 120 + 1e-9 && voltage * current <= battery * 60 + 1e-6, "at " + speed);
            boolean atLimit = Math.abs(voltage - battery) < 1e-6 || Math.abs(current - 120) < 1e-6 || Math.abs(voltage * current - battery * 60) < 1e-4;
            assertTrue(atLimit, "the motors use everything they are allowed at " + speed);
        }
    }

    @Test
    void oneBallTakesItsMomentumFromTheWheel() {
        // 8 m/s of exit speed from 12.31 m/s of wheel; the wheel weighs 0.004 / 0.0508^2 = 1.55 kg at its surface
        double drop = wheel(Motor.KRAKEN_X60, 0.004, 60, 120, 0.08).drop(8 / 0.65, BALL);
        assertEquals(0.22 * 8 / 1.55, drop, 0.001);
        assertEquals(0.0508 * drop * 0.004 / (0.0508 * 0.0508), BALL * 8 * 0.0508, 1e-9, "angular momentum lost and gained");
    }

    @Test
    void aMeasuredLossAndAWeakBatteryAreUsed() {
        Flywheel usual = lastYears(), costly = new Flywheel(Motor.KRAKEN_X60, 2, 22.0 / 18, 0.0508, 0.0056, 60, 120, 0.08, 0.65, 1.4, 0);
        assertEquals(1.4 * usual.drop(12, BALL), costly.drop(12, BALL), 1e-12);
        assertEquals(usual, new Flywheel(Motor.KRAKEN_X60, 2, 22.0 / 18, 0.0508, 0.0056, 60, 120, 0.08, 0.65, 0, 0), "0 means not known");

        Flywheel weak = costly.withBattery(9);
        assertEquals(1.4, weak.loss());
        assertEquals(9 / Flywheel.BATTERY, weak.topSpeed() / costly.topSpeed(), 0.01, "the top speed goes with the voltage");
        assertTrue(weak.strongest(14) < 0.9 * costly.strongest(14), "and it can push less");
    }

    @Test
    void recoversAsFastAsAConstantTorqueLetsIt() {
        // 20 A of stator current is less than the voltage and the battery allow here, so the torque stays the same
        Flywheel wheel = wheel(Motor.KRAKEN_X60, 0.004, NO_LIMIT, 20, AT_ONCE);
        double torque = 2 * (20 - 2) * 7.09 / 366 * 22 / 18; // at the wheel
        double seconds = 0.004 * (wheel.drop(8 / 0.65, BALL) / 0.0508) / torque;
        assertEquals(0.9 * seconds, new RapidFire(wheel, BALL, 8).recoveryTime(), seconds * 1e-3, "90% of the speed");
    }

    @Test
    void theRecoveryTimeIsWhatTheControllerTakesUnlessTheMotorsAreTooWeak() {
        for (double recovery : new double[]{0.06, 0.1, 0.2}) {
            assertEquals(recovery, new RapidFire(wheel(Motor.KRAKEN_X60, 0.0056, 60, 120, recovery), BALL, 9).recoveryTime(), recovery * 0.03);
        }
        double weak = new RapidFire(wheel(Motor.NEO, 0.0056, 40, 6, 0.06), BALL, 9).recoveryTime();
        assertTrue(weak > 0.12, "weak motors take longer than they are asked to: " + weak);
    }

    @Test
    void spinsUpAsFastAsAConstantTorqueLetsIt() {
        Flywheel wheel = wheel(Motor.KRAKEN_X60, 0.004, NO_LIMIT, 20, AT_ONCE);
        double torque = 2 * (20 - 2) * 7.09 / 366 * 22 / 18; // at the wheel
        double seconds = 0.004 * (8 / 0.65 / 0.0508) / torque;
        assertEquals(0.99 * seconds, new RapidFire(wheel, BALL, 8).spinUpTime(), seconds * 0.005, "99% of the speed");
    }

    @Test
    void spinsUpLikeTheRealController() {
        double surface = 13;
        DetailedWheel real = new DetailedWheel(0.6, 0.02, surface);
        double full = real.speed, seconds = 0;
        real.speed = 0;
        for (; real.speed < 0.99 * full; seconds += DetailedWheel.STEP) real.run(DetailedWheel.STEP);

        double spinUp = new RapidFire(lastYears(), BALL, surface * 0.65).spinUpTime();
        assertEquals(1.05 * seconds, spinUp, 0.15 * seconds, "a little slower, as it counts on less voltage than this one's 12");
        double heavy = new RapidFire(wheel(Motor.KRAKEN_X60, 0.0112, 60, 120, 0.08), BALL, surface * 0.65).spinUpTime();
        assertTrue(heavy > 1.6 * spinUp, "a wheel twice as heavy takes much longer: " + spinUp + " and " + heavy);
    }

    /**
     * Last year's controller in detail: VelocityVoltage with its real gains 500 times a second, the motors' own voltage and
     * current limits, and a ball that stays on the wheel for a while. Told only how long the wheel takes to get 90% of its
     * speed back after one ball, the flywheel here must lose as much speed in a burst.
     */
    @ParameterizedTest(name = "kP {0}, ball {1} s on the wheel")
    @CsvSource({"0.6, 0.02", "0.6, 0.03", "0.2, 0.02", "0.1, 0.02", "1.5, 0.01"})
    void losesAsMuchSpeedAsTheRealController(double kP, double contact) {
        double surface = 13;
        DetailedWheel single = new DetailedWheel(kP, contact, surface);
        double full = single.speed;
        single.ball();
        double lowest = full, recovery = 0;
        for (double time = 0; recovery == 0; time += DetailedWheel.STEP) {
            single.run(DetailedWheel.STEP);
            lowest = Math.min(lowest, single.speed);
            if (time > contact && full - single.speed < 0.1 * (full - lowest)) recovery = time;
        }

        RapidFire rapidFire = new RapidFire(wheel(Motor.KRAKEN_X60, 0.0056, 60, 120, recovery), BALL, surface * 0.65);
        for (double rate : new double[]{8, 12, 16, 20, 25}) {
            Random random = new Random(5);
            double lost = 0;
            int bursts = 25, balls = 25;
            for (int burst = 0; burst < bursts; burst++) {
                double[] times = RapidFire.fireTimes(balls, rate, random);
                DetailedWheel wheel = new DetailedWheel(kP, contact, surface);
                for (int i = 0; i < balls; i++) {
                    if (i > 0) wheel.run(times[i] - times[i - 1]);
                    lost += (1 - wheel.speed / full) / (bursts * balls);
                    wheel.ball();
                }
            }
            double expected = rapidFire.missChance(balls, rate, speed -> 1 - speed / (surface * 0.65));
            assertEquals(lost, expected, 0.0065, rate + " balls/s: share of its speed the wheel has lost when a ball comes");
        }
    }

    /** One step of 0.1 ms after the other. Speeds are of the wheel's surface. */
    private static class DetailedWheel {
        static final double STEP = 1e-4;
        private static final double RADIUS = 0.0508, GEARS = 22.0 / 18, INERTIA = 0.0056, KV = 0.126;
        private static final Motor MOTOR = Motor.KRAKEN_X60;

        final double kP, contact, setpoint;
        double speed;
        private double command, untilCommand = 0, contactLeft = 0, taken;

        DetailedWheel(double kP, double contact, double setpoint) {
            this.kP = kP;
            this.contact = contact;
            this.setpoint = setpoint;
            this.speed = setpoint;
            run(0.3); // to where this controller really holds it
        }

        void ball() {
            this.taken = BALL * this.speed * 0.65 * RADIUS * RADIUS / INERTIA;
            this.contactLeft = this.contact;
        }

        void run(double seconds) {
            for (int i = 0; i < Math.round(seconds / STEP); i++) {
                double rotor = this.speed / RADIUS * GEARS; // rad/s
                if ((this.untilCommand -= STEP) <= 0) {
                    this.untilCommand += 0.002;
                    double rps = rotor / (2 * Math.PI), asked = this.setpoint / RADIUS * GEARS / (2 * Math.PI);
                    this.command = Math.max(-12, Math.min(12, KV * asked + this.kP * (asked - rps) + MOTOR.freeCurrent * MOTOR.resistance));
                }
                double made = rotor * MOTOR.voltsPerSpeed;
                double current = Math.max(-120, Math.min(120, (this.command - made) / MOTOR.resistance));
                double fromBattery = (Math.sqrt(made * made + 4 * MOTOR.resistance * 12 * 60) - made) / (2 * MOTOR.resistance);
                double torque = 2 * MOTOR.torquePerAmp * (Math.min(current, fromBattery) - MOTOR.freeCurrent) * GEARS;
                this.speed += torque / INERTIA * RADIUS * STEP;
                if (this.contactLeft > 0) { // pushed hardest halfway through
                    this.speed -= this.taken * Math.PI / 2 * Math.sin(Math.PI * this.contactLeft / this.contact) / this.contact * STEP;
                    this.contactLeft -= STEP;
                }
            }
        }
    }

    @ParameterizedTest(name = "{0}, inertia {1}, {2} balls/s, {3} m/s, recovery {4} s")
    @CsvSource({"KRAKEN_X60, 0.004, 12, 8, 1e-9", "KRAKEN_X60, 0.002, 30, 10, 0.08", "NEO, 0.006, 25, 9, 1e-9", "NEO, 0.003, 30, 12, 0.05",
            "KRAKEN_X44, 0.004, 20, 11, 0.15", "KRAKEN_X60, 0.0056, 14, 9, 0.08"})
    void aBurstIsWhatTinyStepsGive(Motor motor, double inertia, double rate, double exitSpeed, double recovery) {
        Flywheel wheel = wheel(motor, inertia, 40, 60, recovery);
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
            for (double t = times[i]; t < times[i + 1]; t += step) surface = Math.min(full, surface + wheel.acceleration(surface, full) * step);
        }
    }

    @Test
    void everyBallGetsFullSpeedWhenTheWheelHasTime() {
        RapidFire rapidFire = new RapidFire(wheel(Motor.KRAKEN_X60, 0.004, 60, 120, AT_ONCE), BALL, 8);
        double slowEnough = 0.3 / (rapidFire.recoveryTime() / 0.89); // the shortest gap there is, still long enough
        for (WheelShot shot : rapidFire.burst(RapidFire.fireTimes(50, slowEnough, new Random(1)))) {
            assertEquals(8, shot.before(), 1e-9);
            assertTrue(shot.after() < 8);
        }
        assertEquals(0.25, rapidFire.missChance(20, slowEnough, speed -> speed > 7.999 ? 0.25 : 1), 1e-9);
    }

    @Test
    void fasterFireNeverLeavesTheWheelMoreSpeed() {
        RapidFire rapidFire = new RapidFire(wheel(Motor.NEO, 0.004, 40, 60, 0.05), BALL, 9);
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
            BurstSpeeds kept = BurstSpeeds.of(new Burst(rate, lastYears()), BALL);
            assertSame(kept, BurstSpeeds.of(new Burst(rate, lastYears()), BALL), "the same burst is not calculated again");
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
        Flywheel slow = new Flywheel(Motor.NEO, 1, 3, 0.05, 0.003, 40, 60, 0.05, 0.6);
        double top = slow.topSpeed() * 0.6;
        assertTrue(top < 8, "this gearing must be too slow: " + top);
        assertEquals(0.98 * top, new RapidFire(slow, BALL, 8).setpoint(), 1e-9);
        assertTrue(Double.isFinite(new RapidFire(slow, BALL, 8).recoveryTime()));
        assertEquals(0.98 * top, BurstSpeeds.of(new Burst(5, slow), BALL).setpoint(8), 1e-9);
    }
}
