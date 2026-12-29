package com.shooting_simulator.json;

import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.util.Parallel;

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

        Point[][] points = new Point[this.shooters.size()][distances];
        Progress progress = new Progress(replies, this.shooters.size() * distances);
        Parallel.range(this.shooters.size() * distances).forEach(i -> {
            int shooter = i / distances, at = i % distances;
            points[shooter][at] = solve(this.shooters.get(shooter), this.sweepBounds.minDist() + at * step);
            progress.stepDone();
        });

        replies.send("compareResults", new ComparePayload(this.settings, Arrays.stream(points).map(Arrays::asList).toList()));
    }

    private Point solve(Shooter shooter, double distance) {
        // The one with the best chance to score: it is about what a shooter can do, not how it is aimed
        Trajectory best = SimulationType.OPTIMAL
                .create(shooter.origin().getState(-distance), this.target, shooter.physicalValues(), this.cost, this.obstacles, this.resolutionMode)
                .getBestTrajectory();
        if (best == null) return new Point(round(distance), null, null, null, null);

        double highest = 0;
        for (Sample sample : best.getSamples()) {
            if (sample.getTime() <= best.getHitSample().getTime()) highest = Math.max(highest, sample.getPosition().getY());
        }
        return new Point(round(distance), best.getHitChance(),
                round(best.getInitialShootingVelocity().getAngle().getDegrees()), round(best.getInitialShootingVelocity().getNorm()), round(highest));
    }

    private static double round(double value) {
        return Math.round(value * 1000.0) / 1000.0;
    }

    /** One of the shooters. How fast it fires is in its physical values. */
    public record Shooter(OriginParams origin, PhysicalValues physicalValues) {}

    /**
     * The best shot from one distance: only the distance when there is none.
     *
     * @param highest how high the ball flies on its way to the target, in meters
     */
    public record Point(double distance, Double hitChance, Double pitch, Double speed, Double highest) {}

    /** For every shooter, in the order they were asked, its points. */
    public record ComparePayload(String settings, List<List<Point>> shooters) {}
}
