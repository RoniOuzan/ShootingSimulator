package com.shooting_simulator.simulation.records;

import com.shooting_simulator.simulation.rapidfire.Burst;
import lombok.AllArgsConstructor;
import lombok.ToString;

@AllArgsConstructor
@ToString
public class PhysicalValues {
    /** The exit speed that the expected speed error is for, in m/s: that of a shot from about 4 m. */
    public static final double ERROR_SPEED = 8;

    public double minAngle;
    public double maxAngle;
    public double minVel;
    public double maxVel;

    public double velocityRobustness;
    public double angleRobustness;

    public double angleError;
    /** At {@link #ERROR_SPEED}: what makes a ball leave too fast or slow does so by a share of its speed. */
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
     * How fast the shooter fires, and its flywheel, which OPTIMAL picks its arc and speed for. Null: every ball gets a
     * wheel at full speed.
     */
    public Burst rapidFire;
}
