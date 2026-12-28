package com.shooting_simulator.simulation;

import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import com.shooting_simulator.util.Parallel;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.function.IntToDoubleFunction;

/**
 * Fires the same shot many times, each with its own random pitch and speed error, and simulates every one of
 * them. The errors are normally distributed with the expected mechanism error (angleError, velocityError) as one
 * standard deviation, the same assumption as {@link HitChance}: over many shots, the share that misses comes
 * close to its miss chance.
 */
public final class ShotTest {

    /** Time between the points of a path, in seconds. The last point is where the path ends, usually sooner. */
    public static final double PATH_PERIOD = 0.04;

    /** How far off one shot is, in standard deviations. */
    public record ShotError(double pitch, double speed) {}

    /**
     * One simulated shot.
     *
     * @param landing    where it crossed the target's plane, in meters from the target's center (null: it never did)
     * @param landingTime when it crossed the plane, or when it ended if it never did
     * @param endTime    when the path ends: in the target if it scored, otherwise on the floor or at an obstacle
     * @param path       x0, y0, x1, y1, ... every {@link #PATH_PERIOD}, then the point at endTime
     */
    public record Shot(boolean scored, Double landing, double landingTime, double endTime, double[] path) {}

    private ShotTest() {}

    /** Errors for {@code count} shots. The same seed gives the same errors, so two shots can be compared fairly. */
    public static List<ShotError> randomErrors(int count, long seed) {
        Random random = new Random(seed);
        List<ShotError> errors = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            errors.add(new ShotError(random.nextGaussian(), random.nextGaussian()));
        }
        return errors;
    }

    /** Fires {@code shot} once per error. The errors may take it past the hood and flywheel limits, as in HitChance. */
    public static List<Shot> fire(TrajectorySolver solver, Trajectory shot, List<ShotError> errors) {
        double speed = shot.getInitialShootingVelocity().getNorm();
        return fire(solver, shot, errors, i -> speed);
    }

    /** The same, but shot i leaves with its own speed before its error: a flywheel that had not recovered yet. */
    public static List<Shot> fire(TrajectorySolver solver, Trajectory shot, List<ShotError> errors, IntToDoubleFunction speeds) {
        PhysicalValues hardware = solver.getPhysicalValues();
        double pitch = shot.getInitialShootingVelocity().getAngle().getDegrees();

        return Parallel.range(errors.size()).mapToObj(i -> {
            ShotError error = errors.get(i);
            Trajectory trajectory = solver.simulateTrajectory(
                    Math.max(0, speeds.applyAsDouble(i) * (1 + error.speed() * hardware.velocityError / PhysicalValues.ERROR_SPEED)),
                    Rotation2d.fromDegrees(pitch + error.pitch() * hardware.angleError),
                    false, true, shot.isFlat());
            return describe(trajectory, solver.getTarget());
        }).toList();
    }

    private static Shot describe(Trajectory trajectory, TargetConfig target) {
        Sample hit = trajectory.getHitSample();
        boolean scored = target.isScored(hit);
        List<Sample> samples = trajectory.getSamples();
        Sample end = scored ? hit : samples.get(samples.size() - 1);

        double[] path = new double[2 * samples.size() + 2];
        int length = 0;
        double nextTime = 0;
        for (Sample sample : samples) {
            if (sample.getTime() >= end.getTime()) break;
            // The samples are much closer together than the points, so the nearest one is good enough to draw
            if (sample.getTime() < nextTime - 1e-9) continue;
            length = addPoint(path, length, sample.getPosition());
            nextTime += PATH_PERIOD;
        }
        length = addPoint(path, length, end.getPosition());

        Double landing = hit == null ? null
                : round(target.axis().getErrorAxis(hit.getPosition()) - target.axis().getErrorAxis(target.center()), 1e4);
        return new Shot(scored, landing, round((hit == null ? end : hit).getTime(), 1e3), round(end.getTime(), 1e3), Arrays.copyOf(path, length));
    }

    private static int addPoint(double[] path, int length, Translation2d position) {
        path[length] = round(position.getX(), 1e3);
        path[length + 1] = round(position.getY(), 1e3);
        return length + 2;
    }

    private static double round(double value, double scale) {
        return Math.round(value * scale) / scale;
    }
}
