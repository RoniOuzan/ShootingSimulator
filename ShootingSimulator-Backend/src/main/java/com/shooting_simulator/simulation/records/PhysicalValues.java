package com.shooting_simulator.simulation.records;

import lombok.AllArgsConstructor;
import lombok.ToString;

@AllArgsConstructor
@ToString
public class PhysicalValues {
    public double minAngle;
    public double maxAngle;
    public double minVel;
    public double maxVel;

    public double velocityRobustness;
    public double angleRobustness;

    public double angleError;
    public double velocityError;

    public double mass;
    public double radius;
    public double innerRadius;
    public double dragCoeff;
    public double spinRPSPerMS;
    public String shape;
    /**
     * Lift coefficient for shapes whose lift does not come from spin (everything but BALL). Null means the shape's
     * default ({@code ProjectileShape}); older saved configs do not send it.
     */
    public Double liftCoeff;

    /**
     * How many degrees of pitch error OPTIMAL takes to be as likely as 1 m/s of speed error. More makes it shoot
     * flatter. Null means {@link #DEFAULT_PITCH_PER_SPEED}; older saved configs do not send it.
     */
    public Double pitchPerSpeed;

    public static final double DEFAULT_PITCH_PER_SPEED = 10;

    public double pitchPerSpeedOrDefault() {
        return this.pitchPerSpeed == null ? DEFAULT_PITCH_PER_SPEED : this.pitchPerSpeed;
    }
}
