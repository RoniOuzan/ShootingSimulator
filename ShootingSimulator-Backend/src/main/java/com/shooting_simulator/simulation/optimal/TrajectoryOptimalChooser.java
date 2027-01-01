package com.shooting_simulator.simulation.optimal;

import com.shooting_simulator.simulation.Chooser;
import com.shooting_simulator.simulation.HitChance;
import com.shooting_simulator.simulation.HitChance.SpeedRange;
import com.shooting_simulator.simulation.Tolerance;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import lombok.Getter;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/**
 * Chooses the shot with the most room for error anywhere in the target, not the one aimed at its centre.
 * <p>
 * Think of every pitch and speed that scores as an area. The best shot sits where the biggest ellipse fits inside
 * it, an ellipse as wide in degrees as it is high in m/s times {@link #pitchPerSpeed}. How big the biggest ellipse is
 * hardly changes over many pitches, so picking it directly would jump around. Instead this takes the shot with the
 * best {@link HitChance} for errors of that shape: the same shot when the errors are small, and smooth from one
 * distance to the next.
 * <p>
 * Those are the expected mechanism errors, and the balls are fired as fast as the shooter fires
 * ({@link HitChance#missChanceInMatch}), so no pitch has a better chance to score. For a part of the match the battery is
 * weak, which keeps the shot away from speeds the wheel can only just reach with a full one. Which way that moves the shot depends
 * on the flywheel. Strong motors bring back the same share of the speed after any shot, and a higher arc forgives the
 * rest better. Motors that are already doing all they can need a flatter shot, whose slower balls take less from them.
 * <p>
 * At every pitch it takes the speed with the best chance, then picks the pitch with the lowest cost. The other
 * weights (speed, flight time, entry angle) decide between shots with about as much room.
 */
public class TrajectoryOptimalChooser extends Chooser {

    private static final int SWEEP_DIVIDER = 200;
    private static final double SEARCH_STEP = 1; // degrees

    private static final double MISS_TARGET_COST = Double.POSITIVE_INFINITY;

    /** At a robustness weight of 1, each extra 1% chance to miss costs 0.5: as much as 1 s of flight at a weight of 0.5. */
    private static final double SCALE_MISS_CHANCE = 50;
    /**
     * Shots that are almost certain all have a miss chance near zero, but not the same room for error. The logarithm
     * of the miss chance still tells them apart, so it is added with this weight, down to {@link HitChance#CERTAIN}.
     * It hardly matters once more than 1% miss.
     */
    private static final double SCALE_ROOM = 0.1;

    /**
     * Always added per m/s of exit speed, whatever the weights: 1 m/s costs as much as 1% of the chance to score. The arc
     * with the very best chance is a high one, but only by a fraction of a percent, and only if everything is as the
     * settings say. With an empty battery, a pivot that is less exact, or balls that are not all the same, a lower and
     * slower shot loses much less. It also spares the battery and is sooner at the target.
     */
    private static final double PREFER_SLOWER = 0.5;
    private static final double SCALE_VELOCITY = 0.1;
    private static final double SCALE_TIME = 1.0;
    private static final double SCALE_ANGLE = 0.01;
    /**
     * An entry angle this many degrees off costs what it says; closer costs less than its share and further more. With
     * the same cost for every degree, the shot stays on exactly the preferred angle over a stretch of distances and then
     * lets go, a step that the exported polynomials can't follow.
     */
    private static final double FULL_ANGLE_COST = 20;

    /**
     * Expected errors smaller than both of these (degrees and m/s) are scaled up until one is reached. With tiny ones
     * every shot is certain, and what is left to tell them apart is rounding.
     */
    private static final double PITCH_ERROR = 1, SPEED_ERROR = 0.1;

    private static final double TILT_PROBE = 0.25;      // degrees to each side, to measure the tolerance's tilt
    private static final double TOLERANCE_STEP = 0.1;   // degrees
    private static final double MAX_TOLERANCE = 10;     // degrees

    @Getter
    private final TrajectorySolver centerBuilder;

    private final List<Boolean> phases;
    private final double pitchPerSpeed;
    private final HitChance flatChance;
    private final HitChance lobChance;

    private Trajectory bestTrajectory;
    private boolean isSolved = false;

    /** The best shot at one pitch, and how big an error it can take. */
    public record PitchScore(double angle, double speed, ErrorRoom room, double cost) {}

    /** The biggest ellipse of errors that all score: half its height in m/s and half its width in degrees. */
    public record ErrorRoom(double speed, double pitch) {}

    public TrajectoryOptimalChooser(ShooterState state, TargetConfig target, PhysicalValues physicalValues, CostWeights costWeights, List<Obstacle> obstacles, OptimalResolution resolution) {
        super(target, physicalValues, costWeights, obstacles, resolution);

        this.centerBuilder = new TrajectorySolver(state, target, physicalValues, obstacles, resolution);
        double scale = Math.max(1, Math.min(PITCH_ERROR / physicalValues.angleError, SPEED_ERROR / physicalValues.velocityError));
        double pitchError = physicalValues.angleError * scale;
        double speedError = physicalValues.velocityError * scale;
        this.pitchPerSpeed = pitchError / speedError;
        this.flatChance = new HitChance(this.centerBuilder, true, pitchError, speedError);
        this.lobChance = new HitChance(this.centerBuilder, false, pitchError, speedError);
        // A vertical target is only ever passed once, so there both phases are the same shot
        this.phases = target.axis() == TargetAxis.VERTICAL ? List.of(false) : List.of(true, false);
    }

    @Override
    public Trajectory getBestTrajectory() {
        if (!this.isSolved) {
            this.bestTrajectory = findBestTrajectory();
            this.isSolved = true;
        }
        return this.bestTrajectory;
    }

    /** The room for error of the best shot, or null if there is none. */
    public ErrorRoom getErrorRoom() {
        Trajectory best = getBestTrajectory();
        return best == null ? null : errorRoom(best);
    }

    private ErrorRoom errorRoom(Trajectory shot) {
        double room = chance(shot.isFlat()).errorRoom(shot.getInitialShootingVelocity().getAngle().getDegrees(),
                shot.getInitialShootingVelocity().getNorm(), this.pitchPerSpeed);
        return new ErrorRoom(room, room * this.pitchPerSpeed);
    }

    /** The chance to score with the assumed errors: what shots are compared by. */
    private HitChance chance(boolean isFlat) {
        return isFlat ? this.flatChance : this.lobChance;
    }

    private Trajectory findBestTrajectory() {
        Trajectory best = null;
        double bestCost = MISS_TARGET_COST;
        for (boolean isFlat : this.phases) {
            double angle = findBestAngle(isFlat);
            if (Double.isNaN(angle)) continue;

            double cost = getCostAtAngle(angle, isFlat);
            if (cost < bestCost) {
                bestCost = cost;
                best = bestShotAt(angle, isFlat);
            }
        }
        if (best == null) return null;

        best.setHitChance(new HitChance(this.centerBuilder, best.isFlat()).hitChance(best));
        best.setTolerance(shrinkUntilEveryShotInsideHits(best, estimateTolerance(best), this.centerBuilder));
        return best;
    }

    /** Tries the whole pivot range in steps, then refines around the best step. NaN if no pitch scores. */
    private double findBestAngle(boolean isFlat) {
        double min = this.physicalValues.minAngle;
        double max = this.physicalValues.maxAngle;

        double bestAngle = Double.NaN;
        double bestCost = MISS_TARGET_COST;
        int steps = (int) Math.ceil((max - min) / SEARCH_STEP);
        for (int i = 0; i <= steps; i++) {
            double angle = Math.min(max, min + i * SEARCH_STEP);
            double cost = getCostAtAngle(angle, isFlat);
            if (cost < bestCost) {
                bestCost = cost;
                bestAngle = angle;
            }
        }
        if (Double.isNaN(bestAngle)) return Double.NaN;

        double refined = goldenSectionSearch(Math.max(min, bestAngle - SEARCH_STEP), Math.min(max, bestAngle + SEARCH_STEP), isFlat);
        return getCostAtAngle(refined, isFlat) < bestCost ? refined : bestAngle;
    }

    /** The shot most likely to score at this pitch, or null if none does. */
    private Trajectory bestShotAt(double angle, boolean isFlat) {
        double speed = chance(isFlat).bestSpeedInBurst(angle);
        if (Double.isNaN(speed)) return null;

        Trajectory shot = this.centerBuilder.simulateTrajectory(speed, Rotation2d.fromDegrees(angle), true, isFlat);
        return this.target.isScored(shot.getHitSample()) ? shot : null;
    }

    @Override
    protected double getCostAtAngle(double angle, boolean isFlat) {
        Trajectory shot = bestShotAt(angle, isFlat);
        return shot == null ? MISS_TARGET_COST
                : getCost(shot, chance(isFlat).missChanceInMatch(angle, shot.getInitialShootingVelocity().getNorm()));
    }

    private double getCost(Trajectory shot, double missChance) {
        Sample hit = shot.getHitSample();
        double entryAngleError = Math.pow(hit.getVelocity().getAngle().getDegrees() - this.costWeights.targetImpactAngle(), 2) / FULL_ANGLE_COST;

        double robustness = missChance * SCALE_MISS_CHANCE + SCALE_ROOM * Math.log(1 + missChance / HitChance.CERTAIN);

        return robustness * this.costWeights.robustnessWeight()
                + shot.getInitialShootingVelocity().getNorm() * PREFER_SLOWER
                + shot.getInitialShootingVelocity().getNorm() * SCALE_VELOCITY * this.costWeights.initialVelocityWeight()
                + hit.getVelocity().getNorm() * SCALE_VELOCITY * this.costWeights.impactVelocityWeight()
                + hit.getTime() * SCALE_TIME * this.costWeights.timeOfFlightWeight()
                + entryAngleError * SCALE_ANGLE * this.costWeights.entryAngleWeight();
    }

    // =========================================================================
    // SWEEP: what the Optimal shot tab draws
    // =========================================================================

    /** The best shot at every pitch that scores, with the slowest and fastest scoring shots around it. */
    public List<TrajectoryCouple> calculateTrajectories() {
        List<TrajectoryCouple> couples = new ArrayList<>();
        forEverySweepShot((angle, shot) -> {
            double speed = shot.getInitialShootingVelocity().getNorm();
            for (SpeedRange range : chance(shot.isFlat()).reachableScoringSpeeds(angle)) {
                if (speed < range.low() || speed > range.high()) continue;
                couples.add(new TrajectoryCouple(
                        this.centerBuilder.simulateTrajectory(range.low(), Rotation2d.fromDegrees(angle), true, shot.isFlat()),
                        this.centerBuilder.simulateTrajectory(range.high(), Rotation2d.fromDegrees(angle), true, shot.isFlat()),
                        shot));
            }
        });
        return couples;
    }

    /** How the best shot at every pitch compares, by pitch. */
    public List<PitchScore> calculatePitchScores() {
        TreeMap<Double, PitchScore> scores = new TreeMap<>();
        forEverySweepShot((angle, shot) -> {
            double speed = shot.getInitialShootingVelocity().getNorm();
            double missChance = chance(shot.isFlat()).missChanceInMatch(angle, speed);
            // A pitch can score both on the way up and on the way down: keep the better one
            scores.merge(angle, new PitchScore(angle, speed, errorRoom(shot), getCost(shot, missChance)),
                    (a, b) -> a.cost() <= b.cost() ? a : b);
        });
        return new ArrayList<>(scores.values());
    }

    private interface SweepShot {
        void accept(double angle, Trajectory shot);
    }

    private void forEverySweepShot(SweepShot action) {
        double min = this.physicalValues.minAngle;
        double max = this.physicalValues.maxAngle;
        for (boolean isFlat : this.phases) {
            for (int i = 0; i <= SWEEP_DIVIDER; i++) {
                double angle = min + (max - min) * i / SWEEP_DIVIDER;
                Trajectory shot = bestShotAt(angle, isFlat);
                if (shot != null) action.accept(angle, shot);
            }
        }
    }

    // =========================================================================
    // TOLERANCE: a first estimate of the scoring area around the best shot
    // =========================================================================

    /**
     * An ellipse around the best shot, tilted along the middle of the scoring speeds. It is as tall as the scoring
     * speeds at the best pitch, and as wide as its tilted axis stays among them. The edges of the ellipse can still
     * stick out; {@link #shrinkUntilEveryShotInsideHits} takes care of that.
     */
    private Tolerance estimateTolerance(Trajectory best) {
        double pitch = best.getInitialShootingVelocity().getAngle().getDegrees();
        double speed = best.getInitialShootingVelocity().getNorm();
        HitChance chance = chance(best.isFlat());

        SpeedRange range = rangeAround(chance.scoringSpeeds(pitch), speed);
        if (range == null) return new Tolerance(0, 0, 0, 0);

        double slope = scoringSlope(chance, pitch, range);
        double tilt = Math.atan(slope);

        return new Tolerance(
                Math.max(0, (range.high() - speed) * Math.cos(tilt) - this.physicalValues.velocityError),
                Math.max(0, (speed - range.low()) * Math.cos(tilt) - this.physicalValues.velocityError),
                Math.max(0, pitchRoom(chance, pitch, speed, slope, 1) - this.physicalValues.angleError),
                Math.max(0, pitchRoom(chance, pitch, speed, slope, -1) - this.physicalValues.angleError),
                Math.toDegrees(tilt));
    }

    /** How much the middle of the scoring speeds rises per degree of pitch. */
    private static double scoringSlope(HitChance chance, double pitch, SpeedRange range) {
        double middle = (range.low() + range.high()) / 2;
        SpeedRange above = rangeAround(chance.scoringSpeeds(pitch + TILT_PROBE), middle);
        SpeedRange below = rangeAround(chance.scoringSpeeds(pitch - TILT_PROBE), middle);

        double rise = 0, run = 0;
        if (above != null) {
            rise += (above.low() + above.high()) / 2 - middle;
            run += TILT_PROBE;
        }
        if (below != null) {
            rise += middle - (below.low() + below.high()) / 2;
            run += TILT_PROBE;
        }
        return run == 0 ? 0 : rise / run;
    }

    /** How far the pitch can move along the slope, up (1) or down (-1), before the shot stops scoring. */
    private static double pitchRoom(HitChance chance, double pitch, double speed, double slope, int direction) {
        double room = 0;
        while (room < MAX_TOLERANCE) {
            double next = direction * (room + TOLERANCE_STEP);
            if (rangeAround(chance.scoringSpeeds(pitch + next), speed + next * slope) == null) break;
            room += TOLERANCE_STEP;
        }
        return room;
    }

    private static SpeedRange rangeAround(List<SpeedRange> ranges, double speed) {
        for (SpeedRange range : ranges) {
            if (speed >= range.low() && speed <= range.high()) return range;
        }
        return null;
    }
}
