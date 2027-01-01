package com.shooting_simulator.simulation.calibration;

import java.util.Arrays;

/**
 * Finds the shooter whose shots land closest to where the real ones did (least squares, Levenberg-Marquardt).
 * <p>
 * A shooter is six numbers, see the constants. Any of them can be held and any shot can be left out, so asking "what
 * if" is one more {@link #solve}, which costs a few dozen simulated landings per shot.
 */
final class LandingFit {

    /** Where the numbers of a shooter are. Efficiency at the middle hood angle, and how much it changes per degree. */
    static final int EFFICIENCY = 0, PER_HOOD_DEGREE = 1, DRAG = 2, LIFT = 3,
    /** How many degrees steeper the ball leaves than the hood says. */
    HOOD_OFFSET = 4,
    /** How much faster the ball leaves than efficiency * wheel, at any wheel speed (m/s): then the ratio of the two changes with wheel speed. */
    EXTRA_SPEED = 5;
    static final int COUNT = 6;

    /** Where a shot of this shooter lands, relative to the mark (m), or NaN if it never gets there. */
    interface Landing {
        double of(int shot, double[] shooter);
    }

    /** A shot that never gets there counts as this far off (m), so shooters that explain it rank better. */
    static final double UNEXPLAINED = 1.0;

    private static final int MOST_ROUNDS = 40;
    private static final double CONVERGED = 1e-6;

    private final Landing landing;
    private final double[] landed;
    private final double[] lowest, highest, nudge;
    /** What a number probably is, and how much the sum grows with the square of how far it is from that. */
    private final double[] usual = new double[COUNT], strength = new double[COUNT];
    /** How much each shot is worth, 1 or less. */
    private final double[] worth;

    /**
     * @param landed  where each shot really landed
     * @param lowest  of every number
     * @param highest of every number
     * @param nudge   a small change of every number, to see what it does
     */
    LandingFit(Landing landing, double[] landed, double[] lowest, double[] highest, double[] nudge) {
        this.landing = landing;
        this.landed = landed;
        this.lowest = lowest;
        this.highest = highest;
        this.nudge = nudge;
        this.worth = new double[landed.length];
        Arrays.fill(this.worth, 1);
    }

    double worth(int shot) {
        return this.worth[shot];
    }

    void setWorth(int shot, double worth) {
        this.worth[shot] = worth;
    }

    /**
     * This number is probably close to that: only shots that show it move it further away.
     *
     * @param variance of how far the shots land from where they should (m²)
     * @param within   how far from it the number usually is
     */
    void expect(int number, double usual, double within, double variance) {
        this.usual[number] = usual;
        this.strength[number] = variance / square(within);
    }

    /**
     * @param off how far from the real landing each shot lands (m), also of those left out; NaN if it never gets there
     * @param sum of the squares, of the shots that count, and what unusual numbers add
     */
    record Solution(double[] shooter, double[] off, double sum) {}

    private Solution at(double[] shooter, boolean[] counts) {
        double[] off = new double[this.landed.length];
        double sum = 0;
        for (int i = 0; i < off.length; i++) {
            off[i] = this.landing.of(i, shooter) - this.landed[i];
            if (counts[i]) sum += this.worth[i] * square(Double.isNaN(off[i]) ? UNEXPLAINED : off[i]);
        }
        for (int p = 0; p < COUNT; p++) sum += this.strength[p] * square(shooter[p] - this.usual[p]);
        return new Solution(shooter, off, sum);
    }

    /** The best shooter near {@code start}, changing only the numbers that are free. */
    Solution solve(double[] start, boolean[] free, boolean[] counts) {
        Solution best = at(start.clone(), counts);
        double damping = 1e-3;
        for (int round = 0; round < MOST_ROUNDS; round++) {
            double[][] slopes = slopes(best, free, counts);
            Solution better = null;
            for (; better == null && damping < 1e6; damping *= 8) {
                Solution next = at(step(best, slopes, free, damping), counts);
                double gained = best.sum() - next.sum();
                if (Math.abs(gained) <= CONVERGED * best.sum()) return gained > 0 ? next : best;
                if (gained > 0) better = next;
            }
            if (better == null) return best;
            best = better;
            damping = Math.max(1e-7, damping / 80);
        }
        return best;
    }

    /** How far each number moves each landing: {@code [number][shot]}, 0 where it can't be told. */
    private double[][] slopes(Solution from, boolean[] free, boolean[] counts) {
        double[][] slopes = new double[COUNT][this.landed.length];
        for (int p = 0; p < COUNT; p++) {
            if (!free[p]) continue;
            double[] moved = from.shooter().clone();
            // Away from a limit
            double by = moved[p] + this.nudge[p] <= this.highest[p] ? this.nudge[p] : -this.nudge[p];
            moved[p] += by;
            for (int i = 0; i < this.landed.length; i++) {
                if (!counts[i] || Double.isNaN(from.off()[i])) continue;
                double slope = (this.landing.of(i, moved) - this.landed[i] - from.off()[i]) / by;
                if (Double.isFinite(slope)) slopes[p][i] = slope;
            }
        }
        return slopes;
    }

    private double[] step(Solution from, double[][] slopes, boolean[] free, double damping) {
        boolean[] moves = free.clone();
        double[] pull = new double[COUNT];
        for (int p = 0; p < COUNT; p++) {
            for (int i = 0; i < this.landed.length; i++) if (slopes[p][i] != 0) pull[p] -= this.worth[i] * slopes[p][i] * from.off()[i];
            pull[p] -= this.strength[p] * (from.shooter()[p] - this.usual[p]);
            // One that is at its limit and wants to go further stays
            double now = from.shooter()[p];
            if (!free[p] || now <= this.lowest[p] && pull[p] < 0 || now >= this.highest[p] && pull[p] > 0) moves[p] = false;
        }
        double[] by = solveNormal(products(slopes), pull, moves, damping);
        double[] next = from.shooter().clone();
        for (int p = 0; p < COUNT; p++) next[p] = Math.max(this.lowest[p], Math.min(this.highest[p], next[p] + by[p]));
        return next;
    }

    private double[][] products(double[][] slopes) {
        double[][] products = new double[COUNT][COUNT];
        for (int p = 0; p < COUNT; p++) {
            for (int q = 0; q <= p; q++) {
                for (int i = 0; i < slopes[p].length; i++) products[p][q] += this.worth[i] * slopes[p][i] * slopes[q][i];
                products[q][p] = products[p][q];
            }
            products[p][p] += this.strength[p];
        }
        return products;
    }

    /** Solves {@code (products + damping * diagonal) x = right} for the numbers that move, 0 for the others. */
    private static double[] solveNormal(double[][] products, double[] right, boolean[] moves, double damping) {
        double[][] a = new double[COUNT][];
        double[] b = right.clone();
        for (int p = 0; p < COUNT; p++) {
            a[p] = products[p].clone();
            a[p][p] *= 1 + damping;
        }
        double[] x = new double[COUNT];
        for (int p = 0; p < COUNT; p++) {
            if (!moves[p] || !(a[p][p] > 1e-12 * products[p][p])) continue;
            for (int q = p + 1; q < COUNT; q++) {
                if (!moves[q]) continue;
                double factor = a[q][p] / a[p][p];
                for (int r = p; r < COUNT; r++) a[q][r] -= factor * a[p][r];
                b[q] -= factor * b[p];
            }
        }
        for (int p = COUNT - 1; p >= 0; p--) {
            if (!moves[p] || !(a[p][p] > 1e-12 * products[p][p])) continue;
            double sum = b[p];
            for (int q = p + 1; q < COUNT; q++) if (moves[q]) sum -= a[p][q] * x[q];
            x[p] = sum / a[p][p];
        }
        return x;
    }

    /**
     * How far this number can go before the best that the others can do about it gets worse than {@code most}.
     *
     * @param guess    how far that may be
     * @param exactTo  how exactly it has to be known
     */
    double limit(Solution best, int number, int direction, double most, double guess, double exactTo, boolean[] free, boolean[] counts) {
        boolean[] others = free.clone();
        others[number] = false;
        double center = best.shooter()[number];
        double furthest = direction > 0 ? this.highest[number] - center : center - this.lowest[number];
        double inside = 0, outside = furthest;
        double tried = Math.min(guess, furthest);
        Solution last = best;
        for (int i = 0; i < 12 && outside - inside > exactTo; i++) {
            double[] start = last.shooter().clone();
            start[number] = center + direction * tried;
            Solution at = solve(start, others, counts);
            boolean isInside = at.sum() <= most;
            if (isInside) {
                if (tried >= furthest) return center + direction * furthest;
                inside = tried;
                last = at;
            } else {
                outside = tried;
            }
            // The sum grows with the square of the distance
            double grown = at.sum() - best.sum();
            double next = grown > 0 ? tried * Math.sqrt((most - best.sum()) / grown) : tried * 3;
            next = Math.min(next, isInside ? tried * 3 : outside);
            // A little past it, so both sides close in
            next += (isInside ? 0.4 : -0.4) * exactTo;
            tried = next > inside && next < outside ? next : next >= furthest && outside >= furthest ? furthest : (inside + outside) / 2;
        }
        return center + direction * (inside + outside) / 2;
    }

    /** How uncertain each number is, one standard deviation per meter that the shots are off. */
    double[] uncertainty(Solution at, boolean[] free, boolean[] counts) {
        double[][] products = products(slopes(at, free, counts));
        double[] out = new double[COUNT];
        for (int p = 0; p < COUNT; p++) {
            if (!free[p]) continue;
            double[] one = new double[COUNT];
            one[p] = 1;
            out[p] = Math.sqrt(Math.max(0, solveNormal(products, one, free, 1e-9)[p]));
        }
        return out;
    }

    /**
     * How much each shot pulls the shooter towards itself, 0 to 1: at 1 it lands where it did only because one number
     * is there for it alone.
     */
    double[] pull(Solution at, boolean[] free, boolean[] counts) {
        double[][] slopes = slopes(at, free, counts), products = products(slopes);
        double[] pull = new double[this.landed.length];
        for (int i = 0; i < pull.length; i++) {
            double[] shot = new double[COUNT];
            for (int p = 0; p < COUNT; p++) shot[p] = slopes[p][i];
            double[] moved = solveNormal(products, shot, free, 1e-9);
            for (int p = 0; p < COUNT; p++) pull[i] += this.worth[i] * shot[p] * moved[p];
        }
        return pull;
    }

    static int count(boolean[] flags) {
        int count = 0;
        for (boolean flag : flags) if (flag) count++;
        return count;
    }

    static boolean[] all(int count) {
        boolean[] all = new boolean[count];
        Arrays.fill(all, true);
        return all;
    }

    private static double square(double x) {
        return x * x;
    }
}
