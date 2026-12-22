package com.shooting_simulator.simulation.optimal;

import com.shooting_simulator.simulation.Trajectory;

/**
 * The best shot at one pitch, with the slowest and fastest shots around it that still score there
 * (or the flywheel's limits, if every reachable speed up to them scores).
 */
public record TrajectoryCouple(
        Trajectory closeTrajectory,
        Trajectory farTrajectory,
        Trajectory optimalTrajectory
) {}
