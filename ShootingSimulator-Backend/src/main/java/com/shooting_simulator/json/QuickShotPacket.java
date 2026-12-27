package com.shooting_simulator.json;

import com.shooting_simulator.simulation.HitChance;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;

import java.util.List;

/** Only the best shot from one place: quick enough for a phone to solve while the distance is dragged. */
public class QuickShotPacket implements DataPacket {

    public double initialX;
    public OriginParams origin;

    public TargetConfig target;

    public String simulationType;

    public PhysicalValues physicalValues;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;

    /** Sent back as it came, so the frontend never shows a shot for another distance than the one selected. */
    public String settings;

    @Override
    public void handle(ReplySender replies) {
        ShooterState state = this.origin.getState(this.initialX);
        Trajectory best = SimulationType.valueOf(this.simulationType)
                .create(state, this.target, this.physicalValues, this.cost, this.obstacles, this.resolutionMode)
                .getBestTrajectory();

        Trajectory drawn = null;
        if (best != null) {
            TrajectorySolver solver = new TrajectorySolver(
                    state, this.target, this.physicalValues, this.obstacles, OptimalResolution.valueOf(this.resolutionMode));
            drawn = thin(best);
            drawn.setTolerance(best.getTolerance());
            drawn.setHitChance(new HitChance(solver, best.isFlat()).hitChance(best));
        }
        replies.send("quickShotResults", new QuickShotPayload(this.settings, drawn));
    }

    /** {@code best} is null when there is no shot from here. */
    record QuickShotPayload(String settings, Trajectory best) {}
}
