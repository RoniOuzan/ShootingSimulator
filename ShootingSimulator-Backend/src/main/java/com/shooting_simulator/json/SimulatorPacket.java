package com.shooting_simulator.json;

import java.util.ArrayList;
import java.util.List;

import com.shooting_simulator.simulation.*;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.CenterResolution;
import lombok.AllArgsConstructor;

import com.shooting_simulator.util.math.geometry.Translation2d;

public class SimulatorPacket implements DataPacket {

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
        TrajectoryCenterChooser chooser = new TrajectoryCenterChooser(
                this.origin.getState(this.initialX),
                this.target,
                this.physicalValues,
                this.cost,
                this.obstacles,
                CenterResolution.valueOf(this.resolutionMode)
        );

        List<TrajectoryCenterChooser.RobustnessPoint> rawRobustness = chooser.getRobustnessSweep();
        List<TrajectoryCenterChooser.RobustnessPoint> downsampledRobustness = decimate(rawRobustness, 10);

        List<Trajectory> rawTrajectories = chooser.getTrajectories();
        List<Trajectory> downsampledTrajectories = new ArrayList<>();

        for (Trajectory t : rawTrajectories) {
            downsampledTrajectories.add(thin(t));
        }

        Trajectory best = chooser.findBestTrajectory();
        if (best != null) {
            best.setHitChance(new HitChance(chooser.getBuilder(), best.isFlat()).hitChance(best));
        }

        ResultsPayload payload = new ResultsPayload(
                this.settings,
                downsampledTrajectories,
                chooser.getCloseTrajectories().stream().map(this::withoutPath).toList(),
                chooser.getFarTrajectories().stream().map(this::withoutPath).toList(),
                best, downsampledRobustness, chooser.getCostSweep());

        // Send the results back to the React client that requested it!
        replies.send("results", payload);
    }

    @SuppressWarnings("unused")
    @AllArgsConstructor
    private static class ResultsPayload {
        public String settings;
        public List<Trajectory> trajectories;
        public List<Trajectory> closeTrajectories;
        public List<Trajectory> farTrajectories;
        public Trajectory bestTrajectory;
        public List<TrajectoryCenterChooser.RobustnessPoint> robustnessData;
        public List<Translation2d> costData;
    }
}