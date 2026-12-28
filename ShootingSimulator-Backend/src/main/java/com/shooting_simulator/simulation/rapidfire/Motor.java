package com.shooting_simulator.simulation.rapidfire;

/** One motor at 12 V, with the numbers of WPILib 2026's DCMotor. FOC changes nothing once the current is limited. */
public enum Motor {
    KRAKEN_X60(7.09, 366, 2, 6000),
    KRAKEN_X44(4.11, 279, 2, 7758),
    FALCON_500(4.69, 257, 1.5, 6380),
    NEO_VORTEX(3.60, 211, 3.6, 6784),
    NEO(2.6, 105, 1.8, 5676),
    MINION(3.17, 211, 2, 7704);

    public static final double VOLTAGE = 12;

    /** Nm per A. */
    final double torquePerAmp;
    final double resistance;
    /** The voltage the motor makes by turning, per rad/s. */
    final double voltsPerSpeed;
    /** What it needs just to turn, in A. */
    final double freeCurrent;

    Motor(double stallTorque, double stallCurrent, double freeCurrent, double freeRpm) {
        this.torquePerAmp = stallTorque / stallCurrent;
        this.resistance = VOLTAGE / stallCurrent;
        this.voltsPerSpeed = (VOLTAGE - this.resistance * freeCurrent) / (freeRpm * 2 * Math.PI / 60);
        this.freeCurrent = freeCurrent;
    }
}
