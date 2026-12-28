package com.shooting_simulator.simulation.rapidfire;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.function.DoubleUnaryOperator;

/**
 * Many balls through one flywheel, faster than it may recover. Every ball slows the wheel ({@link Flywheel#drop}),
 * then the motors push it back to its setpoint ({@link Flywheel#acceleration}). A ball that comes sooner leaves slower.
 * Speeds here are exit speeds: what the wheel would give a ball at that moment.
 */
public final class RapidFire {

    /** Balls don't come evenly: one standard deviation of the time between two, as a share of it. */
    private static final double UNEVEN = 0.2;
    private static final double SHORTEST_GAP = 0.3; // of the usual one
    /** Close to its top speed a motor only creeps up, so a faster setpoint is not reached in a match. */
    private static final double REACHABLE = 0.98;
    private static final double LEAST_ACCELERATION = 1e-3; // with limits so low that the motors can't even turn
    private static final int STEPS = 500;
    private static final int BURSTS = 40;

    private final Flywheel wheel;
    private final double ballMass;
    private final double setpoint;
    /** Seconds from an exit speed of i / STEPS of the setpoint back to the setpoint. */
    private final double[] secondsToSetpoint = new double[STEPS + 1];

    /**
     * The wheel around one ball.
     *
     * @param time     when the ball was fired, in seconds after the first
     * @param before   the exit speed the wheel had for it
     * @param after    and what it has left for the next
     * @param recovery seconds from there back to the setpoint
     */
    public record WheelShot(double time, double before, double after, double recovery) {}

    public RapidFire(Flywheel wheel, double ballMass, double exitSpeed) {
        this.wheel = wheel;
        this.ballMass = ballMass;
        this.setpoint = Math.min(exitSpeed, REACHABLE * wheel.topSpeed() * wheel.efficiency());

        double step = this.setpoint / wheel.efficiency() / STEPS;
        for (int i = STEPS - 1; i >= 0; i--) {
            this.secondsToSetpoint[i] = this.secondsToSetpoint[i + 1] + step / Math.max(LEAST_ACCELERATION, wheel.acceleration((i + 0.5) * step));
        }
    }

    /** The exit speed the wheel is kept at: the one asked for, or the fastest the motors can hold. */
    public double setpoint() {
        return this.setpoint;
    }

    /** Seconds from one ball, fired at full speed, until the wheel is back. */
    public double recoveryTime() {
        return secondsFrom(after(this.setpoint));
    }

    private double after(double exitSpeed) {
        return exitSpeed - this.wheel.drop(exitSpeed / this.wheel.efficiency(), this.ballMass) * this.wheel.efficiency();
    }

    private double secondsFrom(double exitSpeed) {
        double at = Math.max(0, Math.min(STEPS, exitSpeed / this.setpoint * STEPS));
        int below = Math.min(STEPS - 1, (int) at);
        return this.secondsToSetpoint[below] + (at - below) * (this.secondsToSetpoint[below + 1] - this.secondsToSetpoint[below]);
    }

    /** The exit speed some seconds after it was {@code exitSpeed}. */
    private double recovered(double exitSpeed, double seconds) {
        double left = secondsFrom(exitSpeed) - seconds;
        if (left <= 0) return this.setpoint;
        int low = 0, high = STEPS; // the seconds go down from low to high
        while (high - low > 1) {
            int middle = (low + high) / 2;
            if (this.secondsToSetpoint[middle] > left) low = middle;
            else high = middle;
        }
        double part = (this.secondsToSetpoint[low] - left) / (this.secondsToSetpoint[low] - this.secondsToSetpoint[high]);
        return (low + part) / STEPS * this.setpoint;
    }

    /** When each ball of a burst is fired. The same random numbers give the same unevenness at every rate. */
    public static double[] fireTimes(int balls, double ballsPerSecond, Random random) {
        double[] times = new double[balls];
        for (int i = 1; i < balls; i++) {
            times[i] = times[i - 1] + Math.max(SHORTEST_GAP, 1 + UNEVEN * random.nextGaussian()) / ballsPerSecond;
        }
        return times;
    }

    /** What the wheel does during a burst that starts at full speed. */
    public List<WheelShot> burst(double[] fireTimes) {
        List<WheelShot> shots = new ArrayList<>(fireTimes.length);
        double before = this.setpoint;
        for (int i = 0; i < fireTimes.length; i++) {
            if (i > 0) before = recovered(shots.get(i - 1).after(), fireTimes[i] - fireTimes[i - 1]);
            double after = after(before);
            shots.add(new WheelShot(fireTimes[i], before, after, secondsFrom(after)));
        }
        return shots;
    }

    /** The share of balls that score, on average over many bursts at this rate. */
    public double hitChance(int balls, double ballsPerSecond, DoubleUnaryOperator missChanceAtSpeed) {
        double missed = 0;
        Random random = new Random(1);
        for (int i = 0; i < BURSTS; i++) {
            for (WheelShot shot : burst(fireTimes(balls, ballsPerSecond, random))) missed += missChanceAtSpeed.applyAsDouble(shot.before());
        }
        return 1 - missed / (BURSTS * balls);
    }
}
