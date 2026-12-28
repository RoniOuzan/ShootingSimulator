package com.shooting_simulator.simulation.rapidfire;

import com.shooting_simulator.simulation.rapidfire.RapidFire.WheelShot;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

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
        assertEquals(0.75, rapidFire.hitChance(20, slowEnough, speed -> speed > 7.999 ? 0.25 : 1), 1e-9);
    }

    @Test
    void fasterFireNeverLeavesTheWheelMoreSpeed() {
        RapidFire rapidFire = new RapidFire(wheel(Motor.NEO, 0.004, 40, 60), BALL, 9);
        double previous = 1;
        for (int rate = 1; rate <= 30; rate++) {
            double chance = rapidFire.hitChance(25, rate, speed -> 1 - speed / 9);
            assertTrue(chance <= previous + 1e-12, rate + " balls/s");
            previous = chance;
        }
        assertTrue(previous < 0.95, "at 30 balls/s two NEOs must fall behind: " + previous);
    }

    @Test
    void asksForNoMoreThanTheMotorsCanReach() {
        Flywheel slow = new Flywheel(Motor.NEO, 1, 3, 0.05, 0.003, 40, 60, 1, 0.6);
        double top = slow.topSpeed() * 0.6;
        assertTrue(top < 8, "this gearing must be too slow: " + top);
        assertEquals(0.98 * top, new RapidFire(slow, BALL, 8).setpoint(), 1e-9);
        assertTrue(Double.isFinite(new RapidFire(slow, BALL, 8).recoveryTime()));
    }
}
