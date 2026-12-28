package com.shooting_simulator.simulation.rapidfire;

/**
 * How the shooter fires: this many balls, this fast, through this flywheel. Slow enough, and every ball gets a wheel that
 * is back at full speed.
 */
public record Burst(double ballsPerSecond, int balls, Flywheel flywheel) {}
