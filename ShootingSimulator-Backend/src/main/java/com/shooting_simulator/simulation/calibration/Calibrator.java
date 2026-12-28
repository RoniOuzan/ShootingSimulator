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
import com.shooting_simulator.util.Parallel;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.TreeMap;
import java.util.function.ToDoubleFunction;

/**
 * Fits the shooter to real shots.
 * <p>
 * Each shot says: with this hood angle and wheel speed, from here, the ball crossed the landing height this far from
 * the mark. With a flight model (drag, lift) that pins down the exit speed the ball really had, and so the wheel
 * efficiency {@code eta = exitSpeed / wheelSpeed} at that hood angle. Eta is modelled as a straight line over hood
 * angle. Drag and lift are chosen, when asked, as the values under which one such line explains every shot best,
 * measured as the RMS of how far each shot would land from where it really did.
 * <p>
 * Shots standing still barely tell lift (and only loosely drag) apart from eta; shots while driving do. The result
 * says how tightly each value is pinned down, and keeps the current value when the shots cannot tell.
 * <p>
 * "Lift" is the ball's spin ({@code spinRPSPerMS}) for a ball, and the fixed lift coefficient ({@code liftCoeff})
 * for every other shape.
 */
public class Calibrator {

    private static final Resolution RESOLUTION = CenterResolution.BALANCED;
    private static final double MAX_EXIT_SPEED = 60;

    private static final double DRAG_MAX = 1.6;
    private static final double DRAG_STEP = 0.05;
    /**
     * Lift is searched and judged as a lift coefficient, whatever the shape: a ball's spin gives a fixed coefficient
     * too ({@code 0.2 * 2 pi r * spin}, up to its cap). The ball is searched up to its cap; other shapes up to this.
     */
    private static final double LIFT_COEFF_MAX = 0.6;
    private static final double LIFT_COEFF_STEP = ProjectileShape.MAX_BALL_LIFT_COEFF / 16;
    /** Lift coefficient ranges at most this wide count as fitted, and at most LOOSE_LIFT_COEFF_WIDTH as loose. */
    private static final double TIGHT_LIFT_COEFF_WIDTH = 0.075;
    private static final double LOOSE_LIFT_COEFF_WIDTH = 0.15;

    /** A shot no flight can explain counts as this far off (m), so flights that explain it rank better. */
    private static final double UNEXPLAINED_SHOT_PENALTY = 1.0;

    /** Below this hood-angle spread (degrees, standard deviation) the shots give one eta, not a line. */
    private static final double MIN_HOOD_SPREAD = 1.0;

    /** Shots this close to each other (degrees of hood, share of the wheel speed, m/s of driving) had the same setting. */
    private static final double SAME_HOOD = 1, SAME_WHEEL = 0.03, SAME_DRIVING = 0.25;

    private final double shooterHeight;
    private final double landingHeight;
    private final PhysicalValues projectile;
    private final Mechanism mechanism;
    private final List<CalibrationShot> shots;
    private final ProjectileShape shape;

    public Calibrator(double shooterHeight, double landingHeight, PhysicalValues projectile, Mechanism mechanism, List<CalibrationShot> shots) {
        if (shots == null || shots.isEmpty()) throw new IllegalArgumentException("Add at least one shot.");
        for (int i = 0; i < shots.size(); i++) {
            CalibrationShot s = shots.get(i);
            boolean finite = Double.isFinite(s.distance()) && Double.isFinite(s.radialVelocity()) && Double.isFinite(s.hood())
                    && Double.isFinite(s.wheelSpeed()) && Double.isFinite(s.miss());
            if (!finite || s.distance() <= 0 || s.wheelSpeed() <= 0) {
                throw new IllegalArgumentException("Shot " + (i + 1) + " needs a positive distance and wheel speed, and a number in every column.");
            }
        }
        this.shooterHeight = shooterHeight;
        this.landingHeight = landingHeight;
        this.projectile = projectile;
        this.mechanism = mechanism;
        this.shots = List.copyOf(shots);
        this.shape = ProjectileShape.valueOf(projectile.shape);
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
                new TargetConfig(new Translation2d(landingX, this.landingHeight), 0, TargetAxis.HORIZONTAL, -90, 90),
                flight, List.of(), RESOLUTION);
    }

    /** The exit speed that lands this shot where it was measured, or NaN when no speed can. */
    double exitSpeed(CalibrationShot shot, PhysicalValues flight) {
        Trajectory trajectory = solver(shot, flight, shot.miss()).findTrajectoryForAngle(this.mechanism.pitch(shot.hood()), false, false);
        Sample hit = trajectory.getHitSample();
        if (hit == null || Math.abs(hit.getPosition().getX() - shot.miss()) > 0.01) return Double.NaN;
        return trajectory.getInitialShootingVelocity().getNorm();
    }

    /** Where this shot crosses the landing height at the given exit speed, relative to the mark (m), or NaN. */
    double landing(CalibrationShot shot, double exitSpeed, PhysicalValues flight) {
        return landing(shot, this.mechanism.pitch(shot.hood()), exitSpeed, flight);
    }

    private double landing(CalibrationShot shot, double pitch, double exitSpeed, PhysicalValues flight) {
        Sample hit = solver(shot, flight, 0).simulateHit(exitSpeed, Rotation2d.fromDegrees(pitch), false, false);
        return hit == null ? Double.NaN : hit.getPosition().getX();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // One flight model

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

    record Fit(double drag, double lift, EtaLine line, double[] exitSpeeds, double[] etas, double[] predicted, double rms) {
    }

    Fit fit(double drag, double lift) {
        PhysicalValues flight = flight(drag, lift);
        int n = this.shots.size();
        double[] hoods = new double[n], speeds = new double[n], etas = new double[n], weights = new double[n], predicted = new double[n];
        for (int i = 0; i < n; i++) {
            CalibrationShot shot = this.shots.get(i);
            hoods[i] = shot.hood();
            speeds[i] = exitSpeed(shot, flight);
            etas[i] = speeds[i] / shot.wheelSpeed();
            if (Double.isNaN(speeds[i])) continue;
            // How far the landing moves per unit of eta at this shot.
            double h = 0.01;
            double perSpeed = (landing(shot, speeds[i] + h, flight) - landing(shot, speeds[i] - h, flight)) / (2 * h);
            double perEta = perSpeed * shot.wheelSpeed();
            weights[i] = Double.isFinite(perEta) ? perEta * perEta : 0;
        }
        EtaLine line = EtaLine.fit(hoods, etas, weights);

        double sumSq = 0;
        for (int i = 0; i < n; i++) {
            CalibrationShot shot = this.shots.get(i);
            predicted[i] = line == null || Double.isNaN(etas[i]) ? Double.NaN
                    : landing(shot, line.at(shot.hood()) * shot.wheelSpeed(), flight);
            double error = Double.isNaN(predicted[i]) ? UNEXPLAINED_SHOT_PENALTY : predicted[i] - shot.miss();
            sumSq += error * error;
        }
        return new Fit(drag, lift, line, speeds, etas, predicted, Math.sqrt(sumSq / n));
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

    public record ShotResult(double pitch, Double exitSpeed, Double eta, Double predictedMiss, Double residual) {
    }

    public record SpeedCheck(boolean enoughData, boolean significant, Double effectPercent, Double scatterPercent, String message) {
    }

    /**
     * {@code shape}: the shape fitted. Its lift values are the spin (rps per m/s) for a BALL, else a lift coefficient.
     * {@code mechanism}: the hood-to-pitch line the efficiency was fitted with; the two only make sense together.
     */
    public record CalibrationResult(Determination drag, Determination lift, String shape, Mechanism mechanism, EtaLine eta, double minHood, double maxHood,
                                    double etaAtMinHood, double etaAtMaxHood, double rms, int explainedShots,
                                    List<ShotResult> shots, SpeedCheck speedCheck, ShooterErrors errors) {
    }

    public CalibrationResult calibrate(boolean fitDrag, boolean fitLift) {
        double currentLift = currentLift();

        // Lift coefficient per unit of the lift value: per unit of spin for a ball, 1 for a fixed coefficient.
        // Past its cap a ball's lift coefficient stops growing (ProjectileShape.BALL), so more spin changes nothing.
        double coeffPerLift = this.shape.liftFromSpin()
                ? ProjectileShape.BALL_LIFT_PER_SPIN_PARAMETER * 2 * Math.PI * this.projectile.radius : 1;
        double liftMax = (this.shape.liftFromSpin() ? ProjectileShape.MAX_BALL_LIFT_COEFF : LIFT_COEFF_MAX) / coeffPerLift;
        double liftStep = LIFT_COEFF_STEP / coeffPerLift;
        double[] drags = fitDrag ? steps(0, DRAG_MAX, DRAG_STEP) : new double[]{this.projectile.dragCoeff};
        double[] lifts = fitLift ? steps(0, liftMax, liftStep) : new double[]{currentLift};

        List<Fit> grid = search(drags, lifts);
        Fit best = grid.stream().min(Comparator.comparingDouble(Fit::rms)).orElseThrow();

        // Refine around the best grid point.
        if (fitDrag || fitLift) {
            double[] fineDrags = fitDrag ? around(best.drag(), DRAG_STEP, 0, DRAG_MAX) : drags;
            double[] fineLifts = fitLift ? around(best.lift(), liftStep, 0, liftMax) : lifts;
            List<Fit> fine = search(fineDrags, fineLifts);
            grid.addAll(fine);
            best = grid.stream().min(Comparator.comparingDouble(Fit::rms)).orElseThrow();
        }

        // Values that fit about as well as the best one: the shots' scatter (estimated from the best fit) allows the
        // sum of squared misses to grow by about 4 variances (roughly a 95% range for one value) before a value is ruled out.
        int n = this.shots.size();
        int parameters = 2 + (fitDrag ? 1 : 0) + (fitLift ? 1 : 0);
        double variance = best.rms() * best.rms() * n / Math.max(1, n - parameters);
        double threshold = Math.max(Math.sqrt(best.rms() * best.rms() + 4 * variance / n), best.rms() + 0.003);
        Determination drag = fitDrag
                ? determine(grid, Fit::drag, best.drag(), threshold, 0.4, 0.8, this.projectile.dragCoeff)
                : new Determination(this.projectile.dragCoeff, Status.KEPT, null, null);
        Determination lift = fitLift
                ? determine(grid, Fit::lift, best.lift(), threshold,
                        TIGHT_LIFT_COEFF_WIDTH / coeffPerLift, LOOSE_LIFT_COEFF_WIDTH / coeffPerLift, currentLift)
                : new Determination(currentLift, Status.KEPT, null, null);

        // When only one of the two is pinned down, the best fit paired it with a lift (or drag) the shots cannot
        // tell: refit it with the other held at its current value instead.
        boolean dragUnknown = drag.status() == Status.UNDETERMINED, liftUnknown = lift.status() == Status.UNDETERMINED;
        if (fitDrag && fitLift && dragUnknown != liftUnknown) {
            CalibrationResult refit = calibrate(!dragUnknown, !liftUnknown);
            return new CalibrationResult(dragUnknown ? drag : refit.drag(), liftUnknown ? lift : refit.lift(),
                    refit.shape(), refit.mechanism(), refit.eta(), refit.minHood(), refit.maxHood(), refit.etaAtMinHood(), refit.etaAtMaxHood(),
                    refit.rms(), refit.explainedShots(), refit.shots(), refit.speedCheck(), refit.errors());
        }

        Fit chosen = drag.value() == best.drag() && lift.value() == best.lift() ? best : fit(drag.value(), lift.value());
        return result(chosen, drag, lift);
    }

    private List<Fit> search(double[] drags, double[] lifts) {
        List<double[]> combos = new ArrayList<>();
        for (double d : drags) for (double l : lifts) combos.add(new double[]{d, l});
        return new ArrayList<>(Parallel.range(combos.size())
                .mapToObj(i -> fit(combos.get(i)[0], combos.get(i)[1]))
                .toList());
    }

    private static Determination determine(List<Fit> grid, ToDoubleFunction<Fit> value, double bestValue, double threshold,
                                           double tightWidth, double looseWidth, double current) {
        // Profile: for each value tried, the best fit over everything else.
        TreeMap<Double, Double> profile = new TreeMap<>();
        for (Fit fit : grid) profile.merge(Math.round(value.applyAsDouble(fit) * 1e9) / 1e9, fit.rms(), Math::min);
        double[] xs = profile.keySet().stream().mapToDouble(Double::doubleValue).toArray();
        double[] ys = profile.values().stream().mapToDouble(Double::doubleValue).toArray();

        // Where the profile stays under the threshold, out to where it crosses it between the values tried.
        double low = Double.POSITIVE_INFINITY, high = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < xs.length; i++) {
            if (ys[i] > threshold) continue;
            double lo = i > 0 && ys[i - 1] > threshold ? crossing(xs[i - 1], ys[i - 1], xs[i], ys[i], threshold) : xs[i];
            double hi = i < xs.length - 1 && ys[i + 1] > threshold ? crossing(xs[i + 1], ys[i + 1], xs[i], ys[i], threshold) : xs[i];
            low = Math.min(low, lo);
            high = Math.max(high, hi);
        }
        double width = high - low;
        if (width <= tightWidth) return new Determination(bestValue, Status.FITTED, low, high);
        if (width <= looseWidth) return new Determination(bestValue, Status.LOOSE, low, high);
        return new Determination(current, Status.UNDETERMINED, low, high);
    }

    private CalibrationResult result(Fit fit, Determination drag, Determination lift) {
        double minHood = Double.POSITIVE_INFINITY, maxHood = Double.NEGATIVE_INFINITY;
        List<ShotResult> shotResults = new ArrayList<>();
        int explained = 0;
        double sumSq = 0;
        for (int i = 0; i < this.shots.size(); i++) {
            CalibrationShot shot = this.shots.get(i);
            minHood = Math.min(minHood, shot.hood());
            maxHood = Math.max(maxHood, shot.hood());
            Double residual = Double.isNaN(fit.predicted()[i]) ? null : fit.predicted()[i] - shot.miss();
            if (residual != null) {
                explained++;
                sumSq += residual * residual;
            }
            shotResults.add(new ShotResult(this.mechanism.pitch(shot.hood()), orNull(fit.exitSpeeds()[i]),
                    orNull(fit.etas()[i]), orNull(fit.predicted()[i]), residual));
        }
        // No shot could be explained at all (explainedShots is then 0): report a zero line, never NaN, which JSON cannot carry.
        EtaLine line = fit.line() != null ? fit.line() : new EtaLine(0, 0, 0);
        return new CalibrationResult(drag, lift, this.shape.name(), this.mechanism, line, minHood, maxHood,
                orZero(line.at(minHood)), orZero(line.at(maxHood)),
                explained == 0 ? 0 : Math.sqrt(sumSq / explained), explained, shotResults, speedCheck(fit), ShooterErrors.of(sameSettings(fit)));
    }

    /** The shots that were fired more than once with the same setting, and how far those landed apart. */
    private List<ShooterErrors.Group> sameSettings(Fit fit) {
        List<List<Integer>> settings = new ArrayList<>();
        for (int i = 0; i < this.shots.size(); i++) {
            if (Double.isNaN(fit.exitSpeeds()[i])) continue;
            CalibrationShot shot = this.shots.get(i);
            List<Integer> same = settings.stream().filter(setting -> isSameSetting(this.shots.get(setting.get(0)), shot)).findFirst().orElse(null);
            if (same == null) settings.add(same = new ArrayList<>());
            same.add(i);
        }
        return settings.stream().filter(setting -> setting.size() > 1).map(setting -> group(setting, fit)).filter(Objects::nonNull).toList();
    }

    private static boolean isSameSetting(CalibrationShot a, CalibrationShot b) {
        return Math.abs(a.hood() - b.hood()) <= SAME_HOOD && Math.abs(a.wheelSpeed() / b.wheelSpeed() - 1) <= SAME_WHEEL
                && Math.abs(a.radialVelocity() - b.radialVelocity()) <= SAME_DRIVING;
    }

    /** Null if a shot next to these never comes down where they were measured. */
    private ShooterErrors.Group group(List<Integer> setting, Fit fit) {
        int n = setting.size();
        double hood = 0, wheel = 0, driving = 0, exitSpeed = 0;
        for (int i : setting) {
            CalibrationShot shot = this.shots.get(i);
            hood += shot.hood() / n;
            wheel += shot.wheelSpeed() / n;
            driving += shot.radialVelocity() / n;
            exitSpeed += fit.exitSpeeds()[i] / n;
        }
        PhysicalValues flight = flight(fit.drag(), fit.lift());
        CalibrationShot middle = new CalibrationShot(1, driving, hood, wheel, 0);
        double pitch = this.mechanism.pitch(hood), h = 0.02;
        double perDegree = (landing(middle, pitch + h, exitSpeed, flight) - landing(middle, pitch - h, exitSpeed, flight)) / (2 * h);
        double perSpeed = (landing(middle, pitch, exitSpeed + h, flight) - landing(middle, pitch, exitSpeed - h, flight)) / (2 * h);
        double perDriving = (landing(new CalibrationShot(1, driving + h, hood, wheel, 0), pitch, exitSpeed, flight)
                - landing(new CalibrationShot(1, driving - h, hood, wheel, 0), pitch, exitSpeed, flight)) / (2 * h);
        if (!Double.isFinite(perDegree) || !Double.isFinite(perSpeed) || !Double.isFinite(perDriving)) return null;

        // How far each ball flew, less what the robot saw was different about its shot
        double[] flown = new double[n];
        for (int k = 0; k < n; k++) {
            CalibrationShot shot = this.shots.get(setting.get(k));
            flown[k] = shot.distance() + shot.miss() - perDegree * (this.mechanism.pitch(shot.hood()) - pitch)
                    - perSpeed * exitSpeed * (shot.wheelSpeed() / wheel - 1) - perDriving * (shot.radialVelocity() - driving);
        }
        return ShooterErrors.group(flown, perDegree, perSpeed * exitSpeed / PhysicalValues.ERROR_SPEED);
    }

    /**
     * Does eta depend on wheel speed as well as hood angle? Only the part of the speed spread that the hood angle does
     * not already explain can show it, so both are regressed out first.
     */
    SpeedCheck speedCheck(Fit fit) {
        List<double[]> points = new ArrayList<>(); // hood, wheel, eta residual
        for (int i = 0; i < this.shots.size(); i++) {
            if (Double.isNaN(fit.etas()[i]) || fit.line() == null) continue;
            CalibrationShot shot = this.shots.get(i);
            points.add(new double[]{shot.hood(), shot.wheelSpeed(), fit.etas()[i] - fit.line().at(shot.hood())});
        }
        int n = points.size();
        String needMore = "Needs 4 or more shots where the wheel speed differs by at least 1 m/s at the same hood angle "
                + "(for example the same hood from two distances, or while driving).";
        if (n < 4) return new SpeedCheck(false, false, null, null, needMore);

        // Wheel speed left over after what hood angle predicts.
        double[] hoods = points.stream().mapToDouble(p -> p[0]).toArray();
        double[] wheels = points.stream().mapToDouble(p -> p[1]).toArray();
        double[] leftover = residualAgainst(hoods, wheels);
        double spread = max(leftover) - min(leftover);
        if (spread < 1.0) return new SpeedCheck(false, false, null, null, needMore);

        double suu = 0, sur = 0, etaMean = 0;
        for (int i = 0; i < n; i++) {
            suu += leftover[i] * leftover[i];
            sur += leftover[i] * points.get(i)[2];
            etaMean += fit.line().at(points.get(i)[0]) / n;
        }
        double slope = sur / suu;
        double scatter = 0;
        for (int i = 0; i < n; i++) {
            double e = points.get(i)[2] - slope * leftover[i];
            scatter += e * e;
        }
        scatter = Math.sqrt(scatter / Math.max(1, n - 2));

        double effectPercent = 100 * slope * spread / etaMean;
        double scatterPercent = 100 * scatter / etaMean;
        boolean significant = Math.abs(effectPercent) > 1.5 && Math.abs(effectPercent) > 2 * scatterPercent;
        String message = significant
                ? String.format("Eta changes %+.1f%% across a %.1f m/s wheel-speed spread at the same hood angle "
                        + "(scatter %.1f%%). It depends on wheel speed, not only on hood angle.", effectPercent, spread, scatterPercent)
                : String.format("No clear dependence on wheel speed: %+.1f%% across a %.1f m/s spread, within the "
                        + "%.1f%% scatter. Eta by hood angle alone is enough.", effectPercent, spread, scatterPercent);
        return new SpeedCheck(true, significant, round(effectPercent), round(scatterPercent), message);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Helpers

    /** Where the line from (xOut, yOut) above the threshold to (xIn, yIn) under it reaches the threshold. */
    private static double crossing(double xOut, double yOut, double xIn, double yIn, double threshold) {
        return xIn + (xOut - xIn) * (threshold - yIn) / (yOut - yIn);
    }

    private static double[] residualAgainst(double[] x, double[] y) {
        int n = x.length;
        double mx = 0, my = 0;
        for (int i = 0; i < n; i++) {
            mx += x[i] / n;
            my += y[i] / n;
        }
        double sxx = 0, sxy = 0;
        for (int i = 0; i < n; i++) {
            sxx += (x[i] - mx) * (x[i] - mx);
            sxy += (x[i] - mx) * (y[i] - my);
        }
        double slope = sxx / n < MIN_HOOD_SPREAD * MIN_HOOD_SPREAD ? 0 : sxy / sxx;
        double[] out = new double[n];
        for (int i = 0; i < n; i++) out[i] = y[i] - my - slope * (x[i] - mx);
        return out;
    }

    private static double[] steps(double from, double to, double step) {
        int count = (int) Math.round((to - from) / step) + 1;
        double[] out = new double[count];
        for (int i = 0; i < count; i++) out[i] = from + i * step;
        return out;
    }

    private static double[] around(double center, double step, double min, double max) {
        double[] out = new double[9];
        for (int i = 0; i < 9; i++) out[i] = Math.max(min, Math.min(max, center + (i - 4) * step / 4));
        return out;
    }

    private static double max(double[] v) {
        double m = Double.NEGATIVE_INFINITY;
        for (double x : v) m = Math.max(m, x);
        return m;
    }

    private static double min(double[] v) {
        double m = Double.POSITIVE_INFINITY;
        for (double x : v) m = Math.min(m, x);
        return m;
    }

    private static Double orNull(double value) {
        return Double.isNaN(value) ? null : value;
    }

    private static double orZero(double value) {
        return Double.isNaN(value) ? 0 : value;
    }

    private static double round(double value) {
        return Math.round(value * 100) / 100.0;
    }
}
