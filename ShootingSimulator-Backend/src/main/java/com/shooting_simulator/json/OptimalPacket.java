package com.shooting_simulator.json;

import com.shooting_simulator.simulation.*;
import com.shooting_simulator.simulation.optimal.TrajectoryCouple;
import com.shooting_simulator.simulation.optimal.TrajectoryOptimalChooser;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;

import java.util.List;

public class OptimalPacket implements DataPacket {

    public double initialX;
    public OriginParams origin;

    public TargetConfig target;

    // Limits
    public PhysicalValues physicalValues;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;

    /** Sent back as it came, so the frontend knows which settings the reply is for. */
    public String settings;

    @Override
    public void handle(ReplySender replies) {
        TrajectoryOptimalChooser chooser = new TrajectoryOptimalChooser(
                this.origin.getState(this.initialX),
                this.target,
                this.physicalValues,
                this.cost,
                this.obstacles,
                OptimalResolution.valueOf(this.resolutionMode)
        );

        List<TrajectoryCouple> trajectories = chooser.calculateTrajectories().stream()
                .map(couple -> new TrajectoryCouple(thin(couple.closeTrajectory()), thin(couple.farTrajectory()), withoutPath(couple.optimalTrajectory())))
                .toList();

        ResultsPayload payload = new ResultsPayload(
                this.settings, trajectories, chooser.getBestTrajectory(), chooser.getErrorRoom(), chooser.calculatePitchScores());

        replies.send("optimalResults", payload);
    }

    private record ResultsPayload(
            String settings,
            List<TrajectoryCouple> trajectories,
            Trajectory bestTrajectory,
            TrajectoryOptimalChooser.ErrorRoom errorRoom,
            List<TrajectoryOptimalChooser.PitchScore> pitchScores
    ) {}
}
