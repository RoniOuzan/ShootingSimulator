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
    private static final double GAP_SPAN = 4, GAP_STEP = 0.25;  // of the unevenness, in standard deviations
    private static final double SETTLED = 1e-9, NEVER = 1e-15;
    private static final double READY = 0.99; // of the setpoint: less than that off is within the usual speed error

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
     * @param recovery seconds from the ball until 90% of the speed that is missing then is back
     */
    public record WheelShot(double time, double before, double after, double recovery) {}

    public RapidFire(Flywheel wheel, double ballMass, double exitSpeed) {
        this.wheel = wheel;
        this.ballMass = ballMass;
        this.setpoint = Math.min(exitSpeed, fastest(wheel));

        double step = this.setpoint / wheel.efficiency() / STEPS;
        for (int i = STEPS - 1; i >= 0; i--) {
            this.secondsToSetpoint[i] = this.secondsToSetpoint[i + 1] + step / Math.max(LEAST_ACCELERATION, wheel.acceleration((i + 0.5) * step, STEPS * step));
        }
    }

    /** The fastest exit speed these motors can hold. */
    static double fastest(Flywheel wheel) {
        return REACHABLE * wheel.topSpeed() * wheel.efficiency();
    }

    /** The exit speed the wheel is kept at: the one asked for, or the fastest the motors can hold. */
    public double setpoint() {
        return this.setpoint;
    }

    /**
     * Seconds from one ball, fired at full speed, until 90% of the speed it took is back: what the flywheel says, or longer
     * when the motors can't push that hard.
     */
    public double recoveryTime() {
        return recoveryFrom(this.setpoint);
    }

    /** Seconds from standing still until the wheel is fast enough for the first ball. */
    public double spinUpTime() {
        return secondsFrom(0) - secondsFrom(READY * this.setpoint);
    }

    private double recoveryFrom(double before) {
        double after = after(before);
        return secondsFrom(after) - secondsFrom(this.setpoint - Flywheel.STILL_MISSING * (this.setpoint - after));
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
            shots.add(new WheelShot(fireTimes[i], before, after, recoveryFrom(before)));
        }
        return shots;
    }

    /** The share of balls that miss, on average over all the bursts there could be at this rate. */
    public double missChance(int balls, double ballsPerSecond, DoubleUnaryOperator missChanceAtSpeed) {
        double[] shares = speedShares(balls, ballsPerSecond);
        double missed = 0;
        for (int i = 0; i <= STEPS; i++) {
            if (shares[i] > 0) missed += shares[i] * missChanceAtSpeed.applyAsDouble(this.setpoint * i / STEPS);
        }
        return missed;
    }

    /**
     * The share of balls that leave at i / STEPS of the setpoint. It follows how likely each speed is from one ball to the
     * next instead of firing random bursts, so a slightly different shot gives a slightly different answer, not other luck.
     */
    double[] speedShares(int balls, double ballsPerSecond) {
        int gaps = (int) (2 * GAP_SPAN / GAP_STEP) + 1;
        double[] gap = new double[gaps], gapShare = new double[gaps];
        double sum = 0;
        for (int k = 0; k < gaps; k++) {
            double off = k * GAP_STEP - GAP_SPAN;
            gap[k] = Math.max(SHORTEST_GAP, 1 + UNEVEN * off) / ballsPerSecond;
            gapShare[k] = Math.exp(-off * off / 2);
            sum += gapShare[k];
        }
        for (int k = 0; k < gaps; k++) gapShare[k] /= sum;

        double[] total = new double[STEPS + 1], now = new double[STEPS + 1];
        now[STEPS] = 1;
        for (int ball = 0; ball < balls; ball++) {
            double[] next = new double[STEPS + 1];
            for (int i = 0; i <= STEPS; i++) {
                if (now[i] < NEVER) continue;
                double seconds = secondsFrom(after(this.setpoint * i / STEPS));
                int step = 0;
                for (int k = 0; k < gaps; k++) { // from the shortest gap to the longest, so the steps only go up
                    double share = now[i] * gapShare[k], left = seconds - gap[k];
                    if (left <= 0) {
                        next[STEPS] += share;
                        continue;
                    }
                    while (this.secondsToSetpoint[step + 1] > left) step++;
                    double part = (this.secondsToSetpoint[step] - left) / (this.secondsToSetpoint[step] - this.secondsToSetpoint[step + 1]);
                    next[step] += share * (1 - part);
                    next[step + 1] += share * part;
                }
            }

            double change = 0;
            for (int i = 0; i <= STEPS; i++) change += Math.abs(next[i] - now[i]);
            int same = change < SETTLED ? balls - ball : 1; // from here on every ball is like this one
            for (int i = 0; i <= STEPS; i++) total[i] += now[i] * same / balls;
            if (same > 1) break;
            now = next;
        }
        return total;
    }
}
