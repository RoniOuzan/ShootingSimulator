package com.shooting_simulator.json;

import com.shooting_simulator.SimulatorServer;
import com.shooting_simulator.simulation.HitChance;
import com.shooting_simulator.simulation.ShotTest;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;
import org.java_websocket.WebSocket;

import java.util.ArrayList;
import java.util.List;

/** Fires CENTER's and OPTIMAL's best shot many times with the same random errors. */
public class ShotTestPacket implements DataPacket {

    private static final int MAX_SHOTS = 5000;

    public double initialX;
    public OriginParams origin;

    public TargetConfig target;

    // Limits
    public PhysicalValues physicalValues;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;

    public int shotCount;
    /** The same seed gives the same errors again. */
    public long seed;

    /** Sent back as it came, so the frontend knows which settings the shots were fired with. */
    public String settings;

    @Override
    public void handle(WebSocket conn, SimulatorServer server) {
        ShooterState state = this.origin.getState(this.initialX);
        TrajectorySolver solver = new TrajectorySolver(
                state, this.target, this.physicalValues, this.obstacles, OptimalResolution.valueOf(this.resolutionMode));
        List<ShotTest.ShotError> errors = ShotTest.randomErrors(Math.max(1, Math.min(MAX_SHOTS, this.shotCount)), this.seed);

        List<ModeResult> modes = new ArrayList<>();
        for (SimulationType type : SimulationType.values()) {
            Trajectory best = type.create(state, this.target, this.physicalValues, this.cost, this.obstacles, this.resolutionMode)
                    .getBestTrajectory();
            modes.add(best == null ? new ModeResult(type, null, null, null, 0, List.of()) : fire(type, solver, best, errors));
        }

        server.sendPacket(conn, "shotTestResults", new ShotTestPayload(this.settings, errors.size(), ShotTest.PATH_PERIOD, modes));
    }

    private static ModeResult fire(SimulationType type, TrajectorySolver solver, Trajectory best, List<ShotTest.ShotError> errors) {
        List<ShotTest.Shot> shots = ShotTest.fire(solver, best, errors);
        return new ModeResult(
                type,
                best.getInitialShootingVelocity().getAngle().getDegrees(),
                best.getInitialShootingVelocity().getNorm(),
                new HitChance(solver, best.isFlat()).hitChance(best),
                (int) shots.stream().filter(shot -> !shot.scored()).count(),
                shots);
    }

    /** pitch, speed and hitChance are null, and there are no shots, when the mode finds no shot from here. */
    record ModeResult(SimulationType type, Double pitch, Double speed, Double hitChance, int missed, List<ShotTest.Shot> shots) {}

    record ShotTestPayload(String settings, int shotCount, double pathPeriod, List<ModeResult> modes) {}
}
