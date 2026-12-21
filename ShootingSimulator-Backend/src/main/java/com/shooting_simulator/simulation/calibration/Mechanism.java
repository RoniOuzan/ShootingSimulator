package com.shooting_simulator.simulation.calibration;

/**
 * How the hood angle the robot reports turns into the launch pitch: {@code pitch = pitchAtZero + pitchPerHoodDegree * hood}.
 * A pivot that reports the pitch itself is (0, 1); a hood measured from vertical is (90, -1).
 */
public record Mechanism(double pitchAtZero, double pitchPerHoodDegree) {
    public double pitch(double hood) {
        return this.pitchAtZero + this.pitchPerHoodDegree * hood;
    }
}
