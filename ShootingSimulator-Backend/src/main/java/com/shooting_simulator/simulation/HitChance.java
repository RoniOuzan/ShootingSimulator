package com.shooting_simulator.simulation;

import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.rapidfire.Burst;
import com.shooting_simulator.simulation.rapidfire.BurstSpeeds;
import com.shooting_simulator.simulation.rapidfire.Flywheel;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.util.math.geometry.Rotation2d;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.DoubleUnaryOperator;
import java.util.function.ToDoubleFunction;

/**
 * The chance that a shot scores when the shooter is not exact.
 * <p>
 * The real pitch and exit speed are taken as normally distributed around what was asked for, with the
 * "expected mechanism error" (angleError, velocityError) as one standard deviation each, independent of each
 * other. The speed error is a share of the speed, so a faster shot is less exact. A shot scores if it enters anywhere within the target's radius at an allowed angle, clear of obstacles.
 * <p>
 * For every pitch there are only one or a few ranges of speed that score ({@link #scoringSpeeds}). Knowing them,
 * the speed error is integrated exactly, and only the pitch error needs a sum over nearby pitches. Those pitches
 * lie on a fixed grid, so shots close to each other share the simulations.
 */
public class HitChance {

    /** Of a match, how much the battery is weak for when a shot is picked. More of it hardly helps then, and costs before. */
    private static final double WEAK_SHARE = 0.2;
    private static final double PITCH_SPAN = 8;          // how far to follow the pitch error, in standard deviations (5 makes visible steps)
    private static final int PITCHES_PER_SIGMA = 2;      // enough for a normal distribution: finer changes nothing
    private static final double SPEED_SPAN = 1.5;        // how far past the flywheel limits to look for scoring speeds, as a factor
    private static final double SPEED_PRECISION = 1e-3;  // of the scoring speeds, in standard deviations
    private static final double BEST_SPEED_PRECISION = 1e-5; // finer, as in a burst this speed isn't quite the best, so its rounding shows
    private static final int INTERVAL_CHECKS = 12;       // shots checked inside a range that may be partly blocked
    private static final double MIN_SIGMA = 1e-3;
    private static final double MOST_RAISED = 0.5;       // of the room above the best speed, to make up for a slowed wheel

    /**
     * A chance to miss that is as good as none: one in a million. Room for error beyond it is worth nothing, and shots that
     * are all this certain must be told apart by something else, or rounding does it.
     */
    public static final double CERTAIN = 1e-6;

    private final TrajectorySolver solver;
    private final TargetConfig target;
    private final PhysicalValues physicalValues;
    private final boolean isFlat;

    private final double pitchSigma;
    private final double speedSigma;
    private final double pitchStep;
    /** Null when every ball gets a wheel at full speed. */
    private final BurstSpeeds burst;
    /** The same with a weak battery. */
    private final BurstSpeeds weakBurst;

    private final Map<Long, List<SpeedRange>> gridPitches = new HashMap<>();
    // Most questions about one pitch come right after each other
    private double lastPitch = Double.NaN;
    private List<SpeedRange> lastSpeeds;

    /** Exit speeds from low to high that all score at one pitch. */
    public record SpeedRange(double low, double high) {}

    /** With the expected mechanism error of the solver's shooter. */
    public HitChance(TrajectorySolver solver, boolean isFlat) {
        this(solver, isFlat, solver.getPhysicalValues().angleError, solver.getPhysicalValues().velocityError);
    }

    /** With these errors instead: one standard deviation of pitch (degrees) and of speed (m/s). */
    public HitChance(TrajectorySolver solver, boolean isFlat, double pitchError, double speedError) {
        this.solver = solver;
        this.target = solver.getTarget();
        this.physicalValues = solver.getPhysicalValues();
        this.isFlat = isFlat;

        this.pitchSigma = Math.max(pitchError, MIN_SIGMA);
        this.speedSigma = Math.max(speedError, MIN_SIGMA); // at ERROR_SPEED
        this.pitchStep = this.pitchSigma / PITCHES_PER_SIGMA;
        Burst fired = this.physicalValues.rapidFire;
        this.burst = fired == null ? null : BurstSpeeds.of(fired, this.physicalValues.mass);
        this.weakBurst = fired == null ? null
                : BurstSpeeds.of(new Burst(fired.ballsPerSecond(), fired.flywheel().withBattery(Flywheel.WEAK_BATTERY)), this.physicalValues.mass);
    }

    /**
     * The chance to miss, from 0 to 1. This is what to compare shots by: it stays exact when the chance to
     * hit is so close to 1 that a double can't tell two shots apart.
     */
    public double missChance(double pitch, double speed) {
        return overPitchErrors(pitch, ranges -> missChanceFromSpeed(ranges, speed));
    }

    /** The average over the pitch error of a miss chance that is known for the speeds that score at one pitch. */
    private double overPitchErrors(double pitch, ToDoubleFunction<List<SpeedRange>> missChanceAt) {
        long first = (long) Math.ceil((pitch - PITCH_SPAN * this.pitchSigma) / this.pitchStep);
        long last = (long) Math.floor((pitch + PITCH_SPAN * this.pitchSigma) / this.pitchStep);

        double miss = 0;
        double totalWeight = 0;
        for (long i = first; i <= last; i++) {
            double error = (i * this.pitchStep - pitch) / this.pitchSigma;
            double weight = Math.exp(-error * error / 2);
            totalWeight += weight;
            miss += weight * missChanceAt.applyAsDouble(scoringSpeedsOnGrid(i));
        }
        return miss / totalWeight;
    }

    /**
     * The chance to miss of a ball fired as fast as the shooter fires ({@link PhysicalValues#rapidFire}): one that comes
     * before the flywheel is back at speed leaves slower. Without a rate of fire it is {@link #missChance}.
     */
    public double missChanceInBurst(double pitch, double speed) {
        return missChanceInBurst(pitch, speed, this.burst);
    }

    /**
     * What to pick a shot by: {@link #missChanceInBurst} over a match, for a part of which the battery is weak. The very best
     * shot with a full one can be so close to the wheel's top speed that nearly every ball misses later on.
     */
    public double missChanceInMatch(double pitch, double speed) {
        if (this.burst == null) return missChance(pitch, speed);

        double setpoint = this.burst.setpoint(speed), weakSetpoint = this.weakBurst.setpoint(speed);
        double[] shares = this.burst.shares(setpoint), weakShares = this.weakBurst.shares(weakSetpoint);
        if (setpoint != weakSetpoint) {
            return (1 - WEAK_SHARE) * missChanceOfShares(pitch, setpoint, shares) + WEAK_SHARE * missChanceOfShares(pitch, weakSetpoint, weakShares);
        }
        // The same, but it takes only half as long
        for (int i = 0; i < shares.length; i++) shares[i] = (1 - WEAK_SHARE) * shares[i] + WEAK_SHARE * weakShares[i];
        return missChanceOfShares(pitch, setpoint, shares);
    }

    private double missChanceInBurst(double pitch, double speed, BurstSpeeds burst) {
        if (burst == null) return missChance(pitch, speed);

        double setpoint = burst.setpoint(speed);
        return missChanceOfShares(pitch, setpoint, burst.shares(setpoint));
    }

    /** @param shares of the balls that leave at 0, 1, 2, ... equal steps up to the setpoint */
    private double missChanceOfShares(double pitch, double setpoint, double[] shares) {
        return Math.max(0, overPitchErrors(pitch, ranges -> {
            double tooSlow = ranges.isEmpty() ? Double.MAX_VALUE : ranges.get(0).low() - PITCH_SPAN * sigmaAt(ranges.get(0).low());
            double miss = 0;
            for (int i = 0; i < shares.length; i++) {
                if (shares[i] == 0) continue;
                double ballSpeed = setpoint * i / (shares.length - 1);
                miss += ballSpeed < tooSlow ? shares[i] : shares[i] * missChanceFromSpeed(ranges, ballSpeed);
            }
            return miss;
        }));
    }

    /** The chance to score with this shot, from 0 to 1, as fast as the shooter fires. */
    public double hitChance(Trajectory shot) {
        return hitChance(shot, this.burst);
    }

    /** The same shot, but the shooter fires like this. The robot aims as always: it does not know that its battery is weak. */
    public double hitChance(Trajectory shot, Burst burst) {
        return hitChance(shot, BurstSpeeds.of(burst, this.physicalValues.mass));
    }

    private double hitChance(Trajectory shot, BurstSpeeds burst) {
        return 1 - missChanceInBurst(shot.getInitialShootingVelocity().getAngle().getDegrees(), shot.getInitialShootingVelocity().getNorm(), burst);
    }

    /**
     * How big an error this shot can take in every direction at once, in m/s: the largest ellipse around it in
     * which every pitch and speed scores, where being {@code pitchPerSpeed} degrees off counts as much as 1 m/s.
     */
    public double errorRoom(double pitch, double speed, double pitchPerSpeed) {
        SpeedRange here = nearestRange(scoringSpeeds(pitch), speed);
        if (here == null || !contains(here, speed)) return 0;
        double room = Math.min(speed - here.low(), here.high() - speed);

        for (int direction : new int[]{-1, 1}) {
            SpeedRange previous = here;
            double previousX = 0;
            long column = direction > 0 ? (long) Math.floor(pitch / this.pitchStep) + 1 : (long) Math.ceil(pitch / this.pitchStep) - 1;
            for (; Math.abs(previousX) < room; column += direction) {
                // In these axes the ellipse is a circle, so the room is the distance to the nearest edge
                double x = (column * this.pitchStep - pitch) / pitchPerSpeed;
                SpeedRange range = nearestRange(scoringSpeedsOnGrid(column), speed);
                if (range == null) {
                    room = Math.min(room, Math.abs(x));
                    break;
                }
                room = Math.min(room, distanceToLine(previousX, previous.low() - speed, x, range.low() - speed));
                room = Math.min(room, distanceToLine(previousX, previous.high() - speed, x, range.high() - speed));
                previous = range;
                previousX = x;
            }
        }
        return room;
    }

    private static boolean contains(SpeedRange range, double speed) {
        return speed >= range.low() && speed <= range.high();
    }

    private static SpeedRange nearestRange(List<SpeedRange> ranges, double speed) {
        SpeedRange nearest = null;
        double nearestGap = Double.MAX_VALUE;
        for (SpeedRange range : ranges) {
            double gap = Math.max(0, Math.max(range.low() - speed, speed - range.high()));
            if (gap < nearestGap) {
                nearestGap = gap;
                nearest = range;
            }
        }
        return nearest;
    }

    /** From (0, 0) to the line between two points. */
    private static double distanceToLine(double x1, double y1, double x2, double y2) {
        double dx = x2 - x1, dy = y2 - y1;
        double lengthSquared = dx * dx + dy * dy;
        double along = lengthSquared == 0 ? 0 : Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / lengthSquared));
        return Math.hypot(x1 + along * dx, y1 + along * dy);
    }

    /** The speed the flywheel can reach that misses least at this pitch, or NaN if none scores. */
    public double bestSpeed(double pitch) {
        double best = Double.NaN;
        double bestMiss = Double.MAX_VALUE;
        for (SpeedRange range : scoringSpeeds(pitch)) {
            SpeedRange reachable = reachable(range);
            if (reachable == null) continue;
            double speed = bestSpeedIn(pitch, reachable, (range.low() + range.high()) / 2);
            double miss = missChance(pitch, speed);
            if (miss < bestMiss) {
                bestMiss = miss;
                best = speed;
            }
        }
        return best;
    }

    /**
     * The speed to ask the wheel for when firing at the rate of fire. The balls after the first find a wheel that is not
     * quite back, so it is asked for a little more than {@link #bestSpeed}: enough for the average ball to get that, but at
     * most half of the room there is beyond the expected error. The first ball does get all of it, and the robot only
     * shoots while there is room left.
     */
    public double bestSpeedInBurst(double pitch) {
        double speed = bestSpeed(pitch);
        if (this.burst == null || Double.isNaN(speed)) return speed;

        SpeedRange range = nearestRange(scoringSpeeds(pitch), speed);
        double most = (range.high() - speed - this.physicalValues.velocityError) * MOST_RAISED;
        if (most <= 0) return speed;
        double missing = this.burst.setpoint(speed) / this.burst.average(this.burst.setpoint(speed)) - this.burst.setpoint(speed);
        // Levels off instead of stopping at once, or the polynomials could not follow it
        return Math.min(this.physicalValues.maxVel, speed + most * Math.tanh(missing / most));
    }

    /** @param middle of all the speeds that score, also those the flywheel can't reach */
    private double bestSpeedIn(double pitch, SpeedRange range, double middle) {
        double a = range.low(), b = range.high();
        // Where every speed is as good as certain, the middle one has the most room
        DoubleUnaryOperator cost = speed -> missChance(pitch, speed) + CERTAIN * Math.pow((speed - middle) / this.speedSigma, 2);

        double phi = (Math.sqrt(5) - 1) / 2;
        double x1 = b - phi * (b - a), x2 = a + phi * (b - a);
        double cost1 = cost.applyAsDouble(x1), cost2 = cost.applyAsDouble(x2);
        while (b - a > this.speedSigma * BEST_SPEED_PRECISION) {
            if (cost1 < cost2) {
                b = x2;
                x2 = x1;
                cost2 = cost1;
                x1 = b - phi * (b - a);
                cost1 = cost.applyAsDouble(x1);
            } else {
                a = x1;
                x1 = x2;
                cost1 = cost2;
                x2 = a + phi * (b - a);
                cost2 = cost.applyAsDouble(x2);
            }
        }
        return (a + b) / 2;
    }

    /** {@link #scoringSpeeds}, limited to the speeds the flywheel can be asked for. */
    public List<SpeedRange> reachableScoringSpeeds(double pitch) {
        List<SpeedRange> reachable = new ArrayList<>();
        for (SpeedRange range : scoringSpeeds(pitch)) {
            SpeedRange part = reachable(range);
            if (part != null) reachable.add(part);
        }
        return reachable;
    }

    /** The part of a range that the flywheel can be asked for, or null if there is none. */
    private SpeedRange reachable(SpeedRange range) {
        double low = Math.max(range.low(), this.physicalValues.minVel);
        double high = Math.min(range.high(), this.physicalValues.maxVel);
        return low < high ? new SpeedRange(low, high) : null;
    }

    /**
     * The exit speeds that score at this pitch, slowest first. Usually one range, from the shot that just reaches
     * one edge of the target to the shot that just reaches the other. An obstacle or the allowed entry angle can
     * cut it short or split it. The flywheel limits don't: an error can carry the speed past them, and the tolerance
     * needs both real edges ({@link #reachableScoringSpeeds} applies the limits).
     */
    public List<SpeedRange> scoringSpeeds(double pitch) {
        if (pitch != this.lastPitch) {
            this.lastSpeeds = findScoringSpeeds(pitch);
            this.lastPitch = pitch;
        }
        return this.lastSpeeds;
    }

    private List<SpeedRange> findScoringSpeeds(double pitch) {
        double slowest = Math.max(1e-3, this.physicalValues.minVel / SPEED_SPAN);
        double fastest = this.physicalValues.maxVel * SPEED_SPAN;

        double low = speedLandingAt(-this.target.radius(), pitch, slowest, fastest);
        double high = speedLandingAt(this.target.radius(), pitch, slowest, fastest);
        if (high - low < this.speedSigma * SPEED_PRECISION * 4) {
            return List.of();
        }

        // Just inside both ends, so a rounding error at the very edge is not taken for a miss
        double nudge = this.speedSigma * SPEED_PRECISION;
        low += nudge;
        high -= nudge;
        if (this.solver.getObstacles().isEmpty() && scores(pitch, low) && scores(pitch, high)) {
            return List.of(new SpeedRange(low, high));
        }

        List<SpeedRange> ranges = new ArrayList<>();
        double previous = low;
        boolean previousScores = scores(pitch, low);
        double start = low;
        for (int i = 1; i <= INTERVAL_CHECKS; i++) {
            double speed = low + (high - low) * i / INTERVAL_CHECKS;
            boolean speedScores = scores(pitch, speed);
            if (speedScores != previousScores) {
                double edge = edgeBetween(pitch, previous, speed, previousScores);
                if (speedScores) start = edge;
                else ranges.add(new SpeedRange(start, edge));
            }
            previous = speed;
            previousScores = speedScores;
        }
        if (previousScores) ranges.add(new SpeedRange(start, high));
        return ranges;
    }

    private List<SpeedRange> scoringSpeedsOnGrid(long index) {
        return this.gridPitches.computeIfAbsent(index, i -> findScoringSpeeds(i * this.pitchStep));
    }

    /** The scoring speed closest to where scoring starts or stops between two speeds. */
    private double edgeBetween(double pitch, double a, double b, boolean aScores) {
        while (Math.abs(b - a) > this.speedSigma * SPEED_PRECISION) {
            double middle = (a + b) / 2;
            if (scores(pitch, middle) == aScores) a = middle;
            else b = middle;
        }
        return aScores ? a : b;
    }

    /** The chance that the speed error alone carries the shot out of these ranges. */
    private double missChanceFromSpeed(List<SpeedRange> ranges, double speed) {
        if (ranges.isEmpty()) return 1;

        // Everything slower than the first range, faster than the last, and the gaps in between.
        // Adding up the misses (and not 1 minus the hits) keeps tiny chances exact.
        double sigma = sigmaAt(speed);
        double miss = chanceAbove((speed - ranges.get(0).low()) / sigma)
                + chanceAbove((ranges.get(ranges.size() - 1).high() - speed) / sigma);
        for (int i = 1; i < ranges.size(); i++) {
            miss += chanceAbove((ranges.get(i - 1).high() - speed) / sigma)
                    - chanceAbove((ranges.get(i).low() - speed) / sigma);
        }
        return Math.min(1, miss);
    }

    /** One standard deviation of the speed of a ball that should leave this fast. */
    private double sigmaAt(double speed) {
        return Math.max(MIN_SIGMA, this.speedSigma * speed / PhysicalValues.ERROR_SPEED);
    }

    /**
     * The speed at which the shot lands this far from the target's centre (obstacles and entry angle ignored),
     * or the nearest end of the search if that is out of reach. More speed always carries the shot the same way,
     * except where it doesn't get to the target at all, which is always too slow.
     */
    private double speedLandingAt(double offset, double pitch, double slowest, double fastest) {
        double a = slowest, b = fastest;
        double overA = landing(pitch, a) - offset;
        double overB = landing(pitch, b) - offset;
        if (overA >= 0) return a;
        if (overB <= 0) return b;

        // Bisection until both ends reach the target, then false position (Illinois), which needs far fewer shots
        int lastSide = 0;
        while (b - a > this.speedSigma * SPEED_PRECISION) {
            double middle = Double.isInfinite(overA) ? (a + b) / 2 : (a * overB - b * overA) / (overB - overA);
            double over = landing(pitch, middle) - offset;
            if (Math.abs(over) < 1e-7) return middle;
            if (over < 0) {
                a = middle;
                overA = over;
                if (lastSide < 0) overB /= 2;
                lastSide = -1;
            } else {
                b = middle;
                overB = over;
                if (lastSide > 0) overA /= 2;
                lastSide = 1;
            }
        }
        return (a + b) / 2;
    }

    /** Where the shot passes the target, signed so that it grows with speed. Minus infinity if it never gets there. */
    private double landing(double pitch, double speed) {
        Sample hit = this.solver.simulateHit(speed, Rotation2d.fromDegrees(pitch), false, this.isFlat);
        if (hit == null) return Double.NEGATIVE_INFINITY;

        double offset = this.target.axis().getErrorAxis(hit.getPosition()) - this.target.axis().getErrorAxis(this.target.center());
        // On its way up, a faster ball passes the target's height sooner, so closer to the shooter
        boolean onTheWayUp = this.isFlat && this.target.axis() == TargetAxis.HORIZONTAL;
        return onTheWayUp ? -offset : offset;
    }

    private boolean scores(double pitch, double speed) {
        return this.target.isScored(this.solver.simulateHit(speed, Rotation2d.fromDegrees(pitch), true, this.isFlat));
    }

    /** The chance that a standard normal value is above x, accurate to 7 digits however small it is (Numerical Recipes erfcc). */
    static double chanceAbove(double x) {
        double z = Math.abs(x) / Math.sqrt(2);
        double t = 1 / (1 + 0.5 * z);
        double erfc = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418
                + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587
                + t * (-0.82215223 + t * 0.17087277)))))))));
        return x >= 0 ? erfc / 2 : 1 - erfc / 2;
    }
}
