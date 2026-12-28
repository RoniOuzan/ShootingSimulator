package com.shooting_simulator.simulation.records;

import com.shooting_simulator.simulation.rapidfire.Burst;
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
     * How fast the shooter fires, which OPTIMAL picks its arc for: the faster, the flatter, as a slower ball takes less
     * from the wheel. Null: every ball gets a wheel at full speed.
     */
    public Burst rapidFire;
}
