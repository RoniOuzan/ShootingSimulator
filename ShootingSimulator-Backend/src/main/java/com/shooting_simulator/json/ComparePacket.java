package com.shooting_simulator.json;

import com.shooting_simulator.simulation.HitChance;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.rapidfire.Burst;
import com.shooting_simulator.simulation.rapidfire.Flywheel;
import com.shooting_simulator.simulation.rapidfire.RapidFire;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;
import com.shooting_simulator.util.Parallel;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** How well several shooters score on the same target, at every distance, each with its own best shot. */
public class ComparePacket implements DataPacket {

    public List<Shooter> shooters;

    public TargetConfig target;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;
    public SweepPacket.SweepBounds sweepBounds;

    /** Sent back as it came, so the frontend knows which shooters these were. */
    public String settings;

    @Override
    public void handle(ReplySender replies) {
        double step = this.sweepBounds.distStep();
        // Whole steps that fit in the range; the small extra keeps rounding from dropping the last one
        int distances = (int) ((this.sweepBounds.maxDist() - this.sweepBounds.minDist()) / step + 1e-9) + 1;

        List<Point[]> points = new ArrayList<>();
        List<Runnable> shots = new ArrayList<>();
        for (Shooter shooter : this.shooters) {
            int every = Math.max(1, shooter.every());
            Point[] line = new Point[(distances - 1) / every + 1];
            points.add(line);
            for (int i = 0; i < line.length; i++) {
                int at = i;
                shots.add(() -> line[at] = solve(shooter, this.sweepBounds.minDist() + at * every * step));
            }
        }

        Progress progress = new Progress(replies, shots.size());
        Parallel.range(shots.size()).forEach(i -> {
            shots.get(i).run();
            progress.stepDone();
        });

        replies.send("compareResults", new ComparePayload(this.settings, points.stream().map(Arrays::asList).toList()));
    }

    private Point solve(Shooter shooter, double distance) {
        // The one with the best chance to score: it is about what a shooter can do, not how it is aimed
        ShooterState state = shooter.origin().getState(-distance);
        PhysicalValues values = shooter.physicalValues();
        Trajectory best = SimulationType.OPTIMAL
                .create(state, this.target, values, this.cost, this.obstacles, this.resolutionMode)
                .getBestTrajectory();
        if (best == null) return new Point(round(distance), null, null, null, null, null, null);

        double highest = 0;
        for (Sample sample : best.getSamples()) {
            if (sample.getTime() <= best.getHitSample().getTime()) highest = Math.max(highest, sample.getPosition().getY());
        }

        double speed = best.getInitialShootingVelocity().getNorm();
        Double spinUp = null, weakChance = null;
        if (values.rapidFire != null) {
            Flywheel wheel = values.rapidFire.flywheel();
            spinUp = round(new RapidFire(wheel, values.mass, speed).spinUpTime());
            TrajectorySolver solver = new TrajectorySolver(state, this.target, values, this.obstacles, OptimalResolution.valueOf(this.resolutionMode));
            weakChance = new HitChance(solver, best.isFlat())
                    .hitChance(best, new Burst(values.rapidFire.ballsPerSecond(), wheel.withBattery(Flywheel.WEAK_BATTERY)));
        }
        return new Point(round(distance), best.getHitChance(), weakChance, round(best.getInitialShootingVelocity().getAngle().getDegrees()), round(speed), round(highest), spinUp);
    }

    private static double round(double value) {
        return Math.round(value * 1000.0) / 1000.0;
    }

    /**
     * One of the shooters. How fast it fires is in its physical values.
     *
     * @param every only at every so many distances, starting with the first. 0 or 1: at all of them
     */
    public record Shooter(OriginParams origin, PhysicalValues physicalValues, int every) {}

    /**
     * The best shot from one distance: only the distance when there is none.
     *
     * @param weakChance the chance to score with the same shot when the battery is weak
     * @param highest    how high the ball flies on its way to the target, in meters
     * @param spinUp     seconds the wheel needs from standing still to this shot's speed
     */
    public record Point(double distance, Double hitChance, Double weakChance, Double pitch, Double speed, Double highest, Double spinUp) {}

    /** For every shooter, in the order they were asked, its points. */
    public record ComparePayload(String settings, List<List<Point>> shooters) {}
}
