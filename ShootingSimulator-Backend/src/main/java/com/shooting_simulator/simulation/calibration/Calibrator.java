package com.shooting_simulator.simulation.calibration;

import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.physics.ProjectileShape;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.CenterResolution;
import com.shooting_simulator.simulation.resolution.Resolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.function.IntPredicate;
import java.util.function.ToDoubleFunction;

import static com.shooting_simulator.simulation.calibration.LandingFit.DRAG;
import static com.shooting_simulator.simulation.calibration.LandingFit.EFFICIENCY;
import static com.shooting_simulator.simulation.calibration.LandingFit.EXTRA_SPEED;
import static com.shooting_simulator.simulation.calibration.LandingFit.HOOD_OFFSET;
import static com.shooting_simulator.simulation.calibration.LandingFit.LIFT;
import static com.shooting_simulator.simulation.calibration.LandingFit.PER_HOOD_DEGREE;

/**
 * Fits the shooter to real shots.
 * <p>
 * Each shot says: with this hood angle and wheel speed, from here, the ball crossed this height this far from the mark.
 * With a flight model (drag, lift) that pins down the exit speed the ball really had, and so the wheel efficiency
 * {@code eta = exitSpeed / wheelSpeed} at that hood angle. Eta is modelled as a straight line over hood angle, and when
 * the shots can tell it also changes with wheel speed. Drag, lift and how much steeper the ball leaves than the hood
 * says are chosen, when asked, together with it: the values under which every shot lands closest to where it really did
 * ({@link LandingFit}).
 * <p>
 * Shots standing still barely tell lift (and only loosely drag) apart from eta; shots while driving do. The hood's
 * angle shows only when some shots were measured at another height than the rest. The result says how tightly each
 * value is pinned down, and keeps the current value when the shots cannot tell.
 * <p>
 * A shot that lands far from where all the others say, a jam or a typo, is left out. What is wrong with all of them,
 * such as the wrong height, is what {@link Mistake} is for.
 * <p>
 * "Lift" is the ball's spin ({@code spinRPSPerMS}) for a ball, and the fixed lift coefficient ({@code liftCoeff})
 * for every other shape.
 */
public class Calibrator {

    private static final Resolution RESOLUTION = CenterResolution.BALANCED;
    private static final double MAX_EXIT_SPEED = 60;

    private static final double DRAG_MAX = 1.6;
    /**
     * Lift is searched and judged as a lift coefficient, whatever the shape: a ball's spin gives a fixed coefficient
     * too ({@code 0.2 * 2 pi r * spin}, up to its cap). The ball is searched up to its cap; other shapes up to this.
     */
    private static final double LIFT_COEFF_MAX = 0.6;
    private static final double HOOD_OFFSET_MAX = 10;
    private static final double EXTRA_SPEED_MAX = 8;
    /** The same for how much faster the ball leaves than the efficiency says, m/s. */
    private static final double USUAL_EXTRA_SPEED = 1;
    /**
     * When the efficiency may change with wheel speed: when the shots tell it this exactly (m/s, one standard deviation),
     * or when it is this many of those from 0. Never at one height, where it can hide a wrong hood angle or height.
     */
    private static final double TIGHT_EXTRA_SPEED = 0.25, LOOSE_EXTRA_SPEED = 0.5, CLEARLY_THERE = 3;
    /** With fewer shots than this beyond the numbers that are fitted, they always agree and look exact. */
    private static final int ENOUGH_FREEDOM = 3;
    /** How far off the hood's angle usually is, degrees. Without this, shots that say little about it move it for nothing. */
    private static final double USUAL_HOOD_OFFSET = 2.5;
    /** The same for the drag and lift in the settings, and how far off good shots are (m). Only to notice a {@link Mistake}. */
    private static final double USUAL_DRAG_OFFSET = 0.2, USUAL_LIFT_COEFF_OFFSET = 0.08, USUAL_MISS = 0.1;
    /** How exactly people read a landing off the floor or a video, m. */
    private static final double USUAL_READING_ERROR = 0.05;

    /** Ranges at most this wide count as fitted, and at most the loose one as loose. */
    private static final double TIGHT_DRAG = 0.4, LOOSE_DRAG = 0.8;
    private static final double TIGHT_LIFT_COEFF = 0.075, LOOSE_LIFT_COEFF = 0.15;
    private static final double TIGHT_HOOD_OFFSET = 2, LOOSE_HOOD_OFFSET = 5;

    /** Fewer shots than this at another height than the rest don't show the hood's angle. */
    private static final int ENOUGH_AT_OTHER_HEIGHT = 4;
    private static final double SAME_HEIGHT = 0.1;

    /** How often (out of all calibrations) a good shot may be taken for a bad one, and how close one always counts (m). */
    private static final double WRONGLY_LEFT_OUT = 0.01, NEVER_LEFT_OUT = 0.1;

    /** How little a shot that scatters a lot may be worth. */
    private static final double LEAST_WORTH = 0.04;

    /** Below this hood-angle spread (degrees, standard deviation) the shots give one eta, not a line. */
    private static final double MIN_HOOD_SPREAD = 1.0;

    /** Shots this close to each other (degrees of hood, share of the wheel speed, m/s of driving) had the same setting. */
    private static final double SAME_HOOD = 1, SAME_WHEEL = 0.03, SAME_DRIVING = 0.25;

    private final double shooterHeight;
    private final PhysicalValues projectile;
    private final Mechanism mechanism;
    private final List<CalibrationShot> shots;
    private final ProjectileShape shape;
    /** The middle hood angle, where the efficiency line is anchored. */
    private final double hoodRef;
    private final LandingFit fit;
    private final double[] ownSpread;

    public Calibrator(double shooterHeight, PhysicalValues projectile, Mechanism mechanism, List<CalibrationShot> shots) {
        if (shots == null || shots.isEmpty()) throw new IllegalArgumentException("Add at least one shot.");
        for (int i = 0; i < shots.size(); i++) {
            CalibrationShot s = shots.get(i);
            boolean finite = Double.isFinite(s.distance()) && Double.isFinite(s.radialVelocity()) && Double.isFinite(s.hood())
                    && Double.isFinite(s.wheelSpeed()) && Double.isFinite(s.miss()) && Double.isFinite(s.landingHeight());
            if (!finite || s.distance() <= 0 || s.wheelSpeed() <= 0) {
                throw new IllegalArgumentException("Shot " + (i + 1) + " needs a positive distance and wheel speed, and a number in every column.");
            }
        }
        this.shooterHeight = shooterHeight;
        this.projectile = projectile;
        this.mechanism = mechanism;
        this.shots = List.copyOf(shots);
        this.shape = ProjectileShape.valueOf(projectile.shape);
        this.hoodRef = shots.stream().mapToDouble(CalibrationShot::hood).average().orElseThrow();
        this.fit = landingFit();
        this.ownSpread = ownSpreads();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // One shot

    /** The projectile with this drag and lift (spin for a ball, lift coefficient otherwise), with wide limits. */
    PhysicalValues flight(double drag, double lift) {
        PhysicalValues p = this.projectile;
        boolean spin = this.shape.liftFromSpin();
        return new PhysicalValues(-90, 90, 0.3, MAX_EXIT_SPEED, p.velocityRobustness, p.angleRobustness,
                p.angleError, p.velocityError, p.mass, p.radius, p.innerRadius, drag,
                spin ? lift : p.spinRPSPerMS, p.shape, spin ? p.liftCoeff : Double.valueOf(lift), null);
    }

    /** The lift the projectile has now: its spin for a ball, its lift coefficient otherwise. */
    double currentLift() {
        return this.shape.liftFromSpin() ? this.projectile.spinRPSPerMS : this.shape.liftCoeff(this.projectile);
    }

    private TrajectorySolver solver(CalibrationShot shot, PhysicalValues flight, double landingX) {
        return new TrajectorySolver(
                new ShooterState(new Translation2d(-shot.distance(), this.shooterHeight), shot.radialVelocity()),
                new TargetConfig(new Translation2d(landingX, shot.landingHeight()), 0, TargetAxis.HORIZONTAL, -90, 90),
                flight, List.of(), RESOLUTION);
    }

    /** The exit speed that lands this shot where it was measured, or NaN when no speed can. */
    double exitSpeed(CalibrationShot shot, PhysicalValues flight) {
        return exitSpeed(shot, this.mechanism.pitch(shot.hood()), flight);
    }

    private double exitSpeed(CalibrationShot shot, double pitch, PhysicalValues flight) {
        Trajectory trajectory = solver(shot, flight, shot.miss()).findTrajectoryForAngle(pitch, false, false);
        Sample hit = trajectory.getHitSample();
        if (hit == null || Math.abs(hit.getPosition().getX() - shot.miss()) > 0.01) return Double.NaN;
        return trajectory.getInitialShootingVelocity().getNorm();
    }

    /** Where this shot crosses the height it was measured at with the given exit speed, relative to the mark (m), or NaN. */
    double landing(CalibrationShot shot, double exitSpeed, PhysicalValues flight) {
        return landing(shot, this.mechanism.pitch(shot.hood()), exitSpeed, flight);
    }

    private double landing(CalibrationShot shot, double pitch, double exitSpeed, PhysicalValues flight) {
        if (!(exitSpeed > 0) || exitSpeed > MAX_EXIT_SPEED) return Double.NaN;
        Sample hit = solver(shot, flight, 0).simulateHit(exitSpeed, Rotation2d.fromDegrees(pitch), false, false);
        return hit == null ? Double.NaN : hit.getPosition().getX();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // All shots, with one flight

    /** Eta as a straight line over hood angle: {@code eta = atRef + slope * (hood - hoodRef)}. */
    public record EtaLine(double hoodRef, double atRef, double slope) {
        public double at(double hood) {
            return this.atRef + this.slope * (hood - this.hoodRef);
        }

        /**
         * Weighted least squares. With each shot weighted by the square of how far its landing moves per unit of eta,
         * this minimises (to first order) the squared landing misses, the same measure the flight search ranks by.
         */
        static EtaLine fit(double[] hoods, double[] etas, double[] weights) {
            double sumW = 0, sumHood = 0, sumEta = 0;
            int n = 0;
            for (int i = 0; i < hoods.length; i++) {
                if (Double.isNaN(etas[i]) || !(weights[i] > 0)) continue;
                n++;
                sumW += weights[i];
                sumHood += weights[i] * hoods[i];
                sumEta += weights[i] * etas[i];
            }
            if (n == 0) return null;
            double hoodMean = sumHood / sumW, etaMean = sumEta / sumW, sxx = 0, sxy = 0;
            for (int i = 0; i < hoods.length; i++) {
                if (Double.isNaN(etas[i]) || !(weights[i] > 0)) continue;
                sxx += weights[i] * (hoods[i] - hoodMean) * (hoods[i] - hoodMean);
                sxy += weights[i] * (hoods[i] - hoodMean) * (etas[i] - etaMean);
            }
            double slope = sxx / sumW < MIN_HOOD_SPREAD * MIN_HOOD_SPREAD ? 0 : sxy / sxx;
            return new EtaLine(hoodMean, etaMean, slope);
        }
    }

    /**
     * What every shot says under one flight.
     *
     * @param mechanism  with the hood's real angle
     * @param exitSpeeds that each shot must have had, NaN when no speed can
     * @param etas       the same as efficiencies
     * @param predicted  where the line puts each shot, NaN if it never gets there
     * @param counts     which shots were used
     */
    private record Fit(double drag, double lift, Mechanism mechanism, EtaLine line, double[] exitSpeeds, double[] etas,
                       double[] predicted, boolean[] counts) {
    }

    /** The efficiency line that is best when the drag and lift are these: close to the best fit, without searching. */
    private EtaLine lineThroughShots(double drag, double lift) {
        PhysicalValues flight = flight(drag, lift);
        int n = this.shots.size();
        double[] hoods = new double[n], etas = new double[n], weights = new double[n];
        for (int i = 0; i < n; i++) {
            CalibrationShot shot = this.shots.get(i);
            hoods[i] = shot.hood();
            double speed = exitSpeed(shot, flight);
            etas[i] = speed / shot.wheelSpeed();
            if (Double.isNaN(speed)) continue;
            // How far the landing moves per unit of eta at this shot.
            double h = 0.01;
            double perSpeed = (landing(shot, speed + h, flight) - landing(shot, speed - h, flight)) / (2 * h);
            double perEta = perSpeed * shot.wheelSpeed();
            weights[i] = Double.isFinite(perEta) ? perEta * perEta : 0;
        }
        return EtaLine.fit(hoods, etas, weights);
    }

    /** Lift coefficient per unit of the lift value: per unit of spin for a ball, 1 for a fixed coefficient. */
    private double coeffPerLift() {
        return this.shape.liftFromSpin()
                ? ProjectileShape.BALL_LIFT_PER_SPIN_PARAMETER * 2 * Math.PI * this.projectile.radius : 1;
    }

    private LandingFit landingFit() {
        // Past its cap a ball's lift coefficient stops growing (ProjectileShape.BALL), so more spin changes nothing.
        double liftMax = (this.shape.liftFromSpin() ? ProjectileShape.MAX_BALL_LIFT_COEFF : LIFT_COEFF_MAX) / coeffPerLift();
        return new LandingFit(
                (i, shooter) -> {
                    CalibrationShot shot = this.shots.get(i);
                    return landing(shot, this.mechanism.pitch(shot.hood()) + shooter[HOOD_OFFSET], exitSpeed(shot, shooter),
                            flight(shooter[DRAG], shooter[LIFT]));
                },
                this.shots.stream().mapToDouble(CalibrationShot::miss).toArray(),
                new double[]{0.01, -1, 0, 0, -HOOD_OFFSET_MAX, -EXTRA_SPEED_MAX},
                new double[]{20, 1, DRAG_MAX, liftMax, HOOD_OFFSET_MAX, EXTRA_SPEED_MAX},
                new double[]{1e-4, 1e-5, 1e-3, 1e-3 / coeffPerLift(), 0.01, 1e-3});
    }

    /** The shooter that explains these shots best, tried from a few flights: the nearest valley may not be the deepest. */
    private LandingFit.Solution solve(boolean[] free, boolean[] counts) {
        double lift = currentLift();
        double[] drags = free[DRAG] ? new double[]{this.projectile.dragCoeff, 0.2, 0.9} : new double[]{this.projectile.dragCoeff};
        LandingFit.Solution best = null;
        for (double drag : drags) {
            EtaLine line = lineThroughShots(drag, lift);
            double[] start = {0.6, 0, drag, lift, 0, 0};
            if (line != null) {
                start[EFFICIENCY] = line.at(this.hoodRef);
                start[PER_HOOD_DEGREE] = free[PER_HOOD_DEGREE] ? line.slope() : 0;
            }
            LandingFit.Solution found = this.fit.solve(start, free, counts);
            if (best == null || found.sum() < best.sum()) best = found;
        }
        return best;
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Shots that don't belong

    /**
     * Every shot but those that land far from where all the others say. Takes out the worst one again and again, and
     * then puts back all after the last that really was too far off, as two bad shots can hide each other.
     */
    private boolean[] goodShots(boolean[] free) {
        int n = this.shots.size(), numbers = LandingFit.count(free);
        boolean[] counts = LandingFit.all(n), good = counts.clone();
        LandingFit.Solution best = weigh(solve(free, counts), free, counts);
        for (int left = n; left > n - mostBadShots() && left - numbers >= 4; left--) {
            double[] pull = this.fit.pull(best, free, counts), expected = expectedSpreads(best.shooter());
            int worst = -1, freedom = left - numbers - 1;
            double furthest = 0;
            for (int i = 0; i < n; i++) {
                if (!counts[i]) continue;
                // Without the part that it pulled the shooter towards itself
                double off = meters(best, i) / Math.sqrt(Math.max(0.05, 1 - pull[i]));
                double others = Math.max(0, best.sum() - this.fit.worth(i) * square(off)) / freedom;
                // A few shots can agree by luck, so they don't count as more exact than the shooter is expected to be
                double deviations = off / Math.max(expected[i], Math.sqrt(others / this.fit.worth(i)));
                if (deviations > furthest) {
                    furthest = deviations;
                    worst = i;
                }
            }
            if (worst < 0) break;
            boolean isBad = meters(best, worst) > NEVER_LEFT_OUT && (this.ownSpread[worst] > 0
                    ? meters(best, worst) > ShooterErrors.OUTLIER * this.ownSpread[worst]
                    : asNormal(furthest, freedom) > furthestOfGood(left));
            counts[worst] = false;
            if (isBad) good = counts.clone();
            best = weigh(this.fit.solve(best.shooter(), free, counts), free, counts);
        }
        return good;
    }

    /** @param freedom how many shots there are beyond the numbers they were fitted with */
    record Agreement(double rms, int freedom, double lowestEta, double highestEta) {
    }

    /** How well one shooter explains these shots, not counting the worst few, as those may be bad ones. */
    Agreement agreement(boolean fitDrag, boolean fitLift) {
        boolean[] free = asked(fitDrag, fitLift, true);
        int n = this.shots.size();
        boolean[] counts = LandingFit.all(n);
        // Every shooter that could be, but a strange one counts against it, or it would hide what is wrong
        this.fit.expect(DRAG, this.projectile.dragCoeff, USUAL_DRAG_OFFSET, square(USUAL_MISS));
        this.fit.expect(LIFT, currentLift(), USUAL_LIFT_COEFF_OFFSET / coeffPerLift(), square(USUAL_MISS));
        this.fit.expect(HOOD_OFFSET, 0, USUAL_HOOD_OFFSET, square(USUAL_MISS));
        LandingFit.Solution best = solve(free, counts);
        for (int round = 0; round < 3; round++) {
            double[] off = Arrays.stream(best.off()).map(each -> Double.isNaN(each) ? LandingFit.UNEXPLAINED : Math.abs(each)).toArray();
            double[] sorted = off.clone();
            Arrays.sort(sorted);
            boolean[] closest = new boolean[n];
            for (int i = 0; i < n; i++) closest[i] = off[i] <= sorted[n - 1 - mostBadShots()];
            if (Arrays.equals(closest, counts)) break;
            counts = closest;
            best = this.fit.solve(best.shooter(), free, counts);
        }
        double lowest = Double.POSITIVE_INFINITY, highest = Double.NEGATIVE_INFINITY;
        for (CalibrationShot shot : this.shots) {
            double eta = best.shooter()[EFFICIENCY] + best.shooter()[PER_HOOD_DEGREE] * (shot.hood() - this.hoodRef);
            lowest = Math.min(lowest, eta);
            highest = Math.max(highest, eta);
        }
        int left = LandingFit.count(counts), freedom = left - LandingFit.count(free);
        return new Agreement(Math.sqrt(Math.max(best.sum() / left, 1e-6)), Math.max(0, freedom), lowest, highest);
    }

    /**
     * Some shots land further from where they should than others: steep ones, and ones while driving, as the driving speed
     * is hard to measure and the ball flies with it for a second or more. This makes them worth less by as much as they
     * scatter more. Shots that were fired many times show that themselves, the others by how far off they are. (Weighing
     * each by how far the expected errors move it was tried too: no better.)
     */
    private LandingFit.Solution weigh(LandingFit.Solution best, boolean[] free, boolean[] counts) {
        int n = this.shots.size();
        for (int round = 0; round < 3; round++) {
            double[] pull = this.fit.pull(best, free, counts);
            List<List<Double>> off = List.of(new ArrayList<>(), new ArrayList<>()); // standing, driving
            for (int i = 0; i < n; i++) {
                if (!counts[i] || Double.isNaN(best.off()[i]) || this.ownSpread[i] > 0) continue;
                off.get(isDriving(i) ? 1 : 0).add(best.off()[i] / Math.sqrt(Math.max(0.05, 1 - pull[i])));
            }
            // By the middle one, as a bad shot would make all of its kind look bad
            double[] spread = off.stream().mapToDouble(kind -> kind.size() < 3 ? 0 : ShooterErrors.spreadAroundZero(kind)).toArray();
            double[] variance = new double[n];
            double least = Double.MAX_VALUE;
            for (int i = 0; i < n; i++) {
                variance[i] = square(this.ownSpread[i] > 0 ? this.ownSpread[i] : spread[isDriving(i) ? 1 : 0]);
                if (counts[i] && variance[i] > 0) least = Math.min(least, variance[i]);
            }
            boolean changed = false;
            for (int i = 0; i < n; i++) {
                double worth = variance[i] > 0 && least < Double.MAX_VALUE ? Math.min(1, Math.max(LEAST_WORTH, least / variance[i])) : 1;
                changed |= Math.abs(worth / this.fit.worth(i) - 1) > 0.05;
                this.fit.setWorth(i, worth);
            }
            if (!changed) break;
            best = this.fit.solve(best.shooter(), free, counts);
        }
        return best;
    }

    private double exitSpeed(CalibrationShot shot, double[] shooter) {
        return (shooter[EFFICIENCY] + shooter[PER_HOOD_DEGREE] * (shot.hood() - this.hoodRef)) * shot.wheelSpeed() + shooter[EXTRA_SPEED];
    }

    /** How far apart the shots with the same setting as each one landed (m), or 0 if there are too few to tell. */
    private double[] ownSpreads() {
        double[] spreads = new double[this.shots.size()];
        for (List<Integer> setting : settings(this.shots, i -> true)) {
            if (setting.size() < ShooterErrors.ENOUGH_FOR_OUTLIERS) continue;
            double spread = ShooterErrors.spread(setting.stream().mapToDouble(i -> this.shots.get(i).distance() + this.shots.get(i).miss()).toArray());
            for (int i : setting) spreads[i] = spread;
        }
        return spreads;
    }

    private boolean isDriving(int shot) {
        return Math.abs(this.shots.get(shot).radialVelocity()) > SAME_DRIVING;
    }

    private static double meters(LandingFit.Solution solution, int shot) {
        double off = solution.off()[shot];
        return Double.isNaN(off) ? LandingFit.UNEXPLAINED : Math.abs(off);
    }

    /** How far the expected pitch and speed error move the landing of each shot (m), with what reading it off adds. */
    private double[] expectedSpreads(double[] shooter) {
        PhysicalValues flight = flight(shooter[DRAG], shooter[LIFT]);
        double[] spreads = new double[this.shots.size()];
        for (int i = 0; i < spreads.length; i++) {
            CalibrationShot shot = this.shots.get(i);
            double pitch = this.mechanism.pitch(shot.hood()) + shooter[HOOD_OFFSET], speed = exitSpeed(shot, shooter), h = 0.02;
            double byPitch = (landing(shot, pitch + h, speed, flight) - landing(shot, pitch - h, speed, flight)) / (2 * h) * this.projectile.angleError;
            double bySpeed = (landing(shot, pitch, speed + h, flight) - landing(shot, pitch, speed - h, flight)) / (2 * h)
                    * this.projectile.velocityError * speed / PhysicalValues.ERROR_SPEED;
            double squares = square(byPitch) + square(bySpeed);
            spreads[i] = Math.sqrt(square(USUAL_READING_ERROR) + (Double.isFinite(squares) ? squares : square(USUAL_MISS)));
        }
        return spreads;
    }

    private int mostBadShots() {
        return Math.max(1, this.shots.size() / 8);
    }

    /** This many standard deviations, of a standard deviation that is itself known from few shots, as if it were known exactly. */
    private static double asNormal(double deviations, int freedom) {
        double ratio = Math.min(1e12, deviations * deviations / freedom);
        return (8.0 * freedom + 1) / (8 * freedom + 3) * Math.sqrt(freedom * Math.log(1 + ratio));
    }

    /** How many standard deviations off the furthest of this many good shots may be. */
    private static double furthestOfGood(int shots) {
        double t = 2 * Math.log(2 * shots / WRONGLY_LEFT_OUT);
        return Math.sqrt(t - Math.log(t) - Math.log(2 * Math.PI));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // The search

    public enum Status {
        /** Not asked to fit: the current value was used. */
        KEPT,
        /** Fitted and tightly pinned down. */
        FITTED,
        /** Fitted, but a wide range fits about as well. */
        LOOSE,
        /** The shots cannot tell: the current value was kept. */
        UNDETERMINED
    }

    public record Determination(double value, Status status, Double low, Double high) {
    }

    /** {@code leftOut}: it landed too far from where all the others say, so it was not used. */
    public record ShotResult(double pitch, Double exitSpeed, Double eta, Double predictedMiss, Double residual, boolean leftOut) {
    }

    /**
     * {@code shape}: the shape fitted. Its lift values are the spin (rps per m/s) for a BALL, else a lift coefficient.
     * {@code hoodOffset}: how many degrees steeper the ball leaves than {@code mechanism}, the hood-to-pitch line that
     * was asked for, says.
     * {@code extraSpeed}: the ball leaves at {@code eta(hood) * wheel + extraSpeed}. When it is not 0, the ratio of exit
     * and wheel speed changes with wheel speed.
     * The efficiency was fitted with all of these; they only make sense together.
     */
    public record CalibrationResult(Determination drag, Determination lift, Determination hoodOffset, Determination extraSpeed,
                                    String shape, Mechanism mechanism, EtaLine eta, double minHood, double maxHood, double minWheel, double maxWheel,
                                    double rms, int explainedShots, List<ShotResult> shots, ShooterErrors errors) {
    }

    /**
     * @param fitHood       also find the angle the ball really leaves at, if some shots were measured at another height
     * @param fitWheelSpeed also find how the efficiency changes with wheel speed, if the shots can tell
     * @param leaveOut      leave out shots that land far from where all the others say
     */
    public CalibrationResult calibrate(boolean fitDrag, boolean fitLift, boolean fitHood, boolean fitWheelSpeed, boolean leaveOut) {
        boolean isAtTwoHeights = isMeasuredAtTwoHeights();
        boolean[] asked = asked(fitDrag, fitLift, fitHood && isAtTwoHeights);
        Found found = find(asked, leaveOut);
        if (fitWheelSpeed) {
            boolean[] withSpeed = asked.clone();
            withSpeed[EXTRA_SPEED] = true;
            Found other = find(withSpeed, leaveOut);
            double extra = other.best().shooter()[EXTRA_SPEED];
            double error = this.fit.uncertainty(other.best(), other.free(), other.counts())[EXTRA_SPEED]
                    * Math.sqrt(variance(other.best(), other.free(), other.counts()));
            int freedom = LandingFit.count(other.counts()) - LandingFit.count(other.free());
            boolean canTell = freedom >= ENOUGH_FREEDOM && error > 0;
            boolean isKnown = canTell && isAtTwoHeights && (error < LOOSE_EXTRA_SPEED || Math.abs(extra) > CLEARLY_THERE * error);
            if (isKnown) found = other;
            found.known()[EXTRA_SPEED] = canTell
                    ? new Determination(isKnown ? extra : 0, !isKnown ? Status.UNDETERMINED : error < TIGHT_EXTRA_SPEED ? Status.FITTED : Status.LOOSE,
                            extra - 2 * error, extra + 2 * error)
                    : new Determination(0, Status.UNDETERMINED, null, null);
        }
        if (fitHood && !isAtTwoHeights) found.known()[HOOD_OFFSET] = new Determination(0, Status.UNDETERMINED, null, null);
        return result(found);
    }

    private Found find(boolean[] asked, boolean leaveOut) {
        boolean[] counts = leaveOut ? goodShots(asked) : LandingFit.all(this.shots.size());
        Found found = find(asked, counts);
        if (leaveOut) {
            // With fewer numbers to fit, a bad shot has less to hide behind
            boolean[] good = goodShots(found.free());
            if (!Arrays.equals(good, counts)) found = find(asked, good);
        }
        return found;
    }

    private boolean[] asked(boolean fitDrag, boolean fitLift, boolean fitHood) {
        double spread = Math.sqrt(this.shots.stream().mapToDouble(shot -> square(shot.hood() - this.hoodRef)).average().orElse(0));
        return new boolean[]{true, spread >= MIN_HOOD_SPREAD, fitDrag, fitLift, fitHood, false};
    }

    /** At one height, a ball that leaves at another angle looks just like one with another speed. */
    private boolean isMeasuredAtTwoHeights() {
        double lowest = this.shots.stream().mapToDouble(CalibrationShot::landingHeight).min().orElse(0);
        long low = this.shots.stream().filter(shot -> shot.landingHeight() < lowest + SAME_HEIGHT).count();
        return Math.min(low, this.shots.size() - low) >= ENOUGH_AT_OTHER_HEIGHT;
    }

    /** {@code known}: of every number of the shooter that may be held. {@code free}: those that were not. */
    private record Found(LandingFit.Solution best, Determination[] known, boolean[] free, boolean[] counts) {
    }

    /** Fits every number that these shots can tell. One they can't is held at its current value and the rest fitted again. */
    private Found find(boolean[] asked, boolean[] counts) {
        double[] current = {0, 0, this.projectile.dragCoeff, currentLift(), 0, 0};
        double[] tight = {0, 0, TIGHT_DRAG, TIGHT_LIFT_COEFF / coeffPerLift(), TIGHT_HOOD_OFFSET};
        double[] loose = {0, 0, LOOSE_DRAG, LOOSE_LIFT_COEFF / coeffPerLift(), LOOSE_HOOD_OFFSET};
        Determination[] known = new Determination[LandingFit.COUNT];
        for (int p = DRAG; p <= EXTRA_SPEED; p++) known[p] = new Determination(current[p], Status.KEPT, null, null);

        boolean[] free = asked.clone();
        while (true) {
            LandingFit.Solution best = weigh(solve(free, counts), free, counts);
            if (free[HOOD_OFFSET]) {
                this.fit.expect(HOOD_OFFSET, 0, USUAL_HOOD_OFFSET, variance(best, free, counts));
                best = this.fit.solve(best.shooter(), free, counts);
            }
            if (free[EXTRA_SPEED]) {
                this.fit.expect(EXTRA_SPEED, 0, USUAL_EXTRA_SPEED, variance(best, free, counts));
                best = this.fit.solve(best.shooter(), free, counts);
            }
            int vaguest = -1;
            double vague = 1;
            for (int p = DRAG; p <= HOOD_OFFSET; p++) {
                if (!free[p]) continue;
                double[] range = range(best, p, tight[p], free, counts);
                double width = range[1] - range[0];
                Status status = width <= tight[p] ? Status.FITTED : width <= loose[p] ? Status.LOOSE : Status.UNDETERMINED;
                known[p] = new Determination(status == Status.UNDETERMINED ? current[p] : best.shooter()[p], status, range[0], range[1]);
                if (width / loose[p] > vague) {
                    vague = width / loose[p];
                    vaguest = p;
                }
            }
            if (vaguest < 0) return new Found(best, known, free, counts);
            free[vaguest] = false;
        }
    }

    /**
     * The values that fit about as well as the best one, whatever the other numbers do about it: the shots' scatter
     * (estimated from the best fit) allows the sum of squared misses to grow by about 4 variances (roughly a 95% range
     * for one value) before a value is ruled out.
     */
    private double[] range(LandingFit.Solution best, int number, double tight, boolean[] free, boolean[] counts) {
        int n = LandingFit.count(counts);
        double variance = variance(best, free, counts);
        double most = Math.max(best.sum() + 4 * variance, n * square(Math.sqrt(best.sum() / n) + 0.003));
        double guess = this.fit.uncertainty(best, free, counts)[number] * Math.sqrt(most - best.sum());
        if (!(guess > 0) || guess > 10 * tight) guess = tight;
        double exactTo = tight / 20;
        return new double[]{
                this.fit.limit(best, number, -1, most, guess, exactTo, free, counts),
                this.fit.limit(best, number, 1, most, guess, exactTo, free, counts)};
    }

    private static double variance(LandingFit.Solution best, boolean[] free, boolean[] counts) {
        return best.sum() / Math.max(1, LandingFit.count(counts) - LandingFit.count(free));
    }

    private CalibrationResult result(Found found) {
        Fit fit = fitOf(found);
        double minHood = Double.POSITIVE_INFINITY, maxHood = Double.NEGATIVE_INFINITY;
        double minWheel = Double.POSITIVE_INFINITY, maxWheel = Double.NEGATIVE_INFINITY;
        List<ShotResult> shotResults = new ArrayList<>();
        int explained = 0;
        double sumSq = 0;
        for (int i = 0; i < this.shots.size(); i++) {
            CalibrationShot shot = this.shots.get(i);
            Double residual = Double.isNaN(fit.predicted()[i]) ? null : fit.predicted()[i] - shot.miss();
            if (fit.counts()[i]) {
                minHood = Math.min(minHood, shot.hood());
                maxHood = Math.max(maxHood, shot.hood());
                minWheel = Math.min(minWheel, shot.wheelSpeed());
                maxWheel = Math.max(maxWheel, shot.wheelSpeed());
                if (residual != null) {
                    explained++;
                    sumSq += residual * residual;
                }
            }
            shotResults.add(new ShotResult(fit.mechanism().pitch(shot.hood()), orNull(fit.exitSpeeds()[i]),
                    orNull(fit.etas()[i]), orNull(fit.predicted()[i]), residual, !fit.counts()[i]));
        }
        // No shot could be explained at all (explainedShots is then 0): report a zero line.
        EtaLine line = explained > 0 ? fit.line() : new EtaLine(0, 0, 0);
        Determination[] known = found.known();
        return new CalibrationResult(known[DRAG], known[LIFT], known[HOOD_OFFSET], known[EXTRA_SPEED], this.shape.name(), this.mechanism, line,
                minHood, maxHood, minWheel, maxWheel, explained == 0 ? 0 : Math.sqrt(sumSq / explained), explained, shotResults,
                ShooterErrors.of(sameSettings(fit)));
    }

    private Fit fitOf(Found found) {
        double[] shooter = found.best().shooter();
        PhysicalValues flight = flight(shooter[DRAG], shooter[LIFT]);
        Mechanism real = new Mechanism(this.mechanism.pitchAtZero() + shooter[HOOD_OFFSET], this.mechanism.pitchPerHoodDegree());
        int n = this.shots.size();
        double[] speeds = new double[n], etas = new double[n], predicted = new double[n];
        for (int i = 0; i < n; i++) {
            CalibrationShot shot = this.shots.get(i);
            speeds[i] = exitSpeed(shot, real.pitch(shot.hood()), flight);
            etas[i] = speeds[i] / shot.wheelSpeed();
            predicted[i] = found.best().off()[i] + shot.miss();
        }
        return new Fit(shooter[DRAG], shooter[LIFT], real, new EtaLine(this.hoodRef, shooter[EFFICIENCY], shooter[PER_HOOD_DEGREE]),
                speeds, etas, predicted, found.counts());
    }

    /** The shots that were fired more than once with the same setting, and how far those landed apart. */
    private List<ShooterErrors.Group> sameSettings(Fit fit) {
        return settings(this.shots, i -> !Double.isNaN(fit.exitSpeeds()[i]) && fit.counts()[i]).stream()
                .filter(setting -> setting.size() > 1).map(setting -> group(setting, fit)).filter(Objects::nonNull).toList();
    }

    /** Which shots had the same setting. */
    private static List<List<Integer>> settings(List<CalibrationShot> shots, IntPredicate counts) {
        List<List<Integer>> settings = new ArrayList<>();
        for (int i = 0; i < shots.size(); i++) {
            if (!counts.test(i)) continue;
            CalibrationShot shot = shots.get(i);
            List<Integer> same = settings.stream().filter(setting -> isSameSetting(shots.get(setting.get(0)), shot)).findFirst().orElse(null);
            if (same == null) settings.add(same = new ArrayList<>());
            same.add(i);
        }
        return settings;
    }

    /** One shot for every setting, the middle of all that had it, so 40 shots of one setting say no more than one of another. */
    static List<CalibrationShot> oneOfEachSetting(List<CalibrationShot> shots) {
        return settings(shots, i -> true).stream().map(setting -> middle(shots, setting)).toList();
    }

    private static CalibrationShot middle(List<CalibrationShot> shots, List<Integer> setting) {
        return new CalibrationShot(mean(shots, setting, CalibrationShot::distance), mean(shots, setting, CalibrationShot::radialVelocity),
                mean(shots, setting, CalibrationShot::hood), mean(shots, setting, CalibrationShot::wheelSpeed),
                mean(shots, setting, CalibrationShot::miss), mean(shots, setting, CalibrationShot::landingHeight));
    }

    private static double mean(List<CalibrationShot> shots, List<Integer> setting, ToDoubleFunction<CalibrationShot> value) {
        return setting.stream().mapToDouble(i -> value.applyAsDouble(shots.get(i))).average().orElseThrow();
    }

    private static boolean isSameSetting(CalibrationShot a, CalibrationShot b) {
        return Math.abs(a.hood() - b.hood()) <= SAME_HOOD && Math.abs(a.wheelSpeed() / b.wheelSpeed() - 1) <= SAME_WHEEL
                && Math.abs(a.radialVelocity() - b.radialVelocity()) <= SAME_DRIVING && Math.abs(a.landingHeight() - b.landingHeight()) <= SAME_HEIGHT;
    }

    /** Null if a shot next to these never comes down where they were measured. */
    private ShooterErrors.Group group(List<Integer> setting, Fit fit) {
        int n = setting.size();
        CalibrationShot middle = middle(this.shots, setting);
        double hood = middle.hood(), wheel = middle.wheelSpeed(), driving = middle.radialVelocity();
        double exitSpeed = setting.stream().mapToDouble(i -> fit.exitSpeeds()[i]).average().orElseThrow();
        PhysicalValues flight = flight(fit.drag(), fit.lift());
        double pitch = fit.mechanism().pitch(hood), h = 0.02;
        double perDegree = (landing(middle, pitch + h, exitSpeed, flight) - landing(middle, pitch - h, exitSpeed, flight)) / (2 * h);
        double perSpeed = (landing(middle, pitch, exitSpeed + h, flight) - landing(middle, pitch, exitSpeed - h, flight)) / (2 * h);
        double perDriving = (landing(middle.driving(driving + h), pitch, exitSpeed, flight)
                - landing(middle.driving(driving - h), pitch, exitSpeed, flight)) / (2 * h);
        if (!Double.isFinite(perDegree) || !Double.isFinite(perSpeed) || !Double.isFinite(perDriving)) return null;

        // How far each ball flew, less what the robot saw was different about its shot
        double[] flown = new double[n];
        for (int k = 0; k < n; k++) {
            CalibrationShot shot = this.shots.get(setting.get(k));
            flown[k] = shot.distance() + shot.miss() - perDegree * (fit.mechanism().pitch(shot.hood()) - pitch)
                    - perSpeed * exitSpeed * (shot.wheelSpeed() / wheel - 1) - perDriving * (shot.radialVelocity() - driving);
        }
        return ShooterErrors.group(flown, perDegree, perSpeed * exitSpeed / PhysicalValues.ERROR_SPEED);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Helpers

    private static Double orNull(double value) {
        return Double.isNaN(value) ? null : value;
    }

    private static double square(double value) {
        return value * value;
    }
}
