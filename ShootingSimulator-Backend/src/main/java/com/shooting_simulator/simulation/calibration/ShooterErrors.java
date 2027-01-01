package com.shooting_simulator.simulation.calibration;

import com.shooting_simulator.simulation.records.PhysicalValues;

import java.util.Arrays;
import java.util.List;

/**
 * How much the balls of one and the same setting differ: the expected mechanism error, measured.
 * <p>
 * Balls fired with the same hood angle and wheel speed don't land in the same place. A speed error moves the landing
 * about as much at every pitch, a pitch error hardly near 45 degrees and a lot at a steep one. So how far the landings
 * spread at different pitches tells the two apart: this finds the pair of errors that makes the spread of every group of
 * shots most likely.
 *
 * @param pitch degrees, one standard deviation
 * @param speed m/s at {@link PhysicalValues#ERROR_SPEED}, one standard deviation
 * @param shots how many shots had another one with the same setting
 */
public record ShooterErrors(Estimate pitch, Estimate speed, int shots) {

    /** {@code low} to {@code high} holds the real error 8 times out of 10. Not {@code isKnown}: only that it is below high. */
    public record Estimate(double value, double low, double high, boolean isKnown) {}

    /**
     * Shots with the same setting.
     *
     * @param variance of where they landed (m²), over {@code count - 1}
     * @param perDegree how far one degree of pitch moves the landing (m)
     * @param perSpeed  how far a speed error of 1 m/s at ERROR_SPEED does (m)
     */
    record Group(int count, double variance, double perDegree, double perSpeed) {}

    /** Fewer shots than this beyond the first of every group say too little. */
    private static final int MIN_REPEATS = 6;
    /** How exactly a landing can be read off the floor or a video, m. */
    private static final double READING_ERROR = 0.02;

    // More than this and something is loose
    private static final double MOST_PITCH = 1.5, MOST_SPEED = 0.8;
    private static final int STEPS = 300;
    /** How much less likely (in logarithms) a value may be and still be in the range: 80% of a normal distribution. */
    private static final double RANGE = 0.821;
    /** A range wider than this times the value says little more than how big the error is at most. */
    private static final double WIDEST_KNOWN = 1.3;

    /** With fewer shots than this, one that is far off can't be told from ones that spread a lot. */
    static final int ENOUGH_FOR_OUTLIERS = 8;
    static final double OUTLIER = 6; // standard deviations, as those of 20 shots are uncertain themselves

    /** Shots with the same setting, by how far each ball flew. One far from all the others, a jam or a typo, is left out. */
    static Group group(double[] flown, double perDegree, double perSpeed) {
        double[] kept = flown;
        if (flown.length >= ENOUGH_FOR_OUTLIERS) {
            double middle = median(flown);
            double most = OUTLIER * spread(flown);
            kept = Arrays.stream(flown).filter(each -> Math.abs(each - middle) <= most).toArray();
        }
        double mean = Arrays.stream(kept).average().orElse(0);
        double squares = Arrays.stream(kept).map(each -> (each - mean) * (each - mean)).sum();
        return new Group(kept.length, squares / (kept.length - 1), perDegree, perSpeed);
    }

    /** The standard deviation, which a few that are far off hardly change. */
    static double spread(double[] values) {
        double middle = median(values);
        return spreadAroundZero(Arrays.stream(values).mapToObj(each -> each - middle).toList());
    }

    static double spreadAroundZero(List<Double> values) {
        return Math.max(READING_ERROR, 1.4826 * median(values.stream().mapToDouble(Math::abs).toArray()));
    }

    private static double median(double[] values) {
        double[] sorted = values.clone();
        Arrays.sort(sorted);
        return (sorted[(sorted.length - 1) / 2] + sorted[sorted.length / 2]) / 2;
    }

    /** Null when too few shots were fired with the same setting. */
    static ShooterErrors of(List<Group> groups) {
        int repeats = groups.stream().mapToInt(group -> group.count() - 1).sum();
        if (repeats < MIN_REPEATS) return null;

        // The best that every pitch error can do with any speed error, and the other way around
        double[] byPitch = new double[STEPS + 1], bySpeed = new double[STEPS + 1];
        Arrays.fill(byPitch, Double.MAX_VALUE);
        Arrays.fill(bySpeed, Double.MAX_VALUE);
        for (int i = 0; i <= STEPS; i++) {
            for (int j = 0; j <= STEPS; j++) {
                double unlikely = unlikelihood(groups, MOST_PITCH * i / STEPS, MOST_SPEED * j / STEPS);
                byPitch[i] = Math.min(byPitch[i], unlikely);
                bySpeed[j] = Math.min(bySpeed[j], unlikely);
            }
        }
        return new ShooterErrors(estimate(byPitch, MOST_PITCH), estimate(bySpeed, MOST_SPEED), repeats + groups.size());
    }

    /** Minus the logarithm of how likely these errors make the spread of every group. */
    private static double unlikelihood(List<Group> groups, double pitch, double speed) {
        double sum = 0;
        for (Group group : groups) {
            double byPitch = group.perDegree() * pitch, bySpeed = group.perSpeed() * speed;
            double variance = byPitch * byPitch + bySpeed * bySpeed + READING_ERROR * READING_ERROR;
            sum += (group.count() - 1) / 2.0 * (Math.log(variance) + group.variance() / variance);
        }
        return sum;
    }

    private static Estimate estimate(double[] unlikely, double most) {
        int best = 0;
        for (int i = 1; i < unlikely.length; i++) if (unlikely[i] < unlikely[best]) best = i;
        int low = best, high = best;
        while (low > 0 && unlikely[low - 1] <= unlikely[best] + RANGE) low--;
        while (high < STEPS && unlikely[high + 1] <= unlikely[best] + RANGE) high++;
        double step = most / STEPS;
        return new Estimate(best * step, low * step, high * step, best > 0 && high < STEPS && high - low <= WIDEST_KNOWN * best);
    }
}
