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
     * What OPTIMAL plans for. True: the best chance to score with {@link #angleError} and {@link #velocityError}, for
     * a wheel that is back at speed before every ball. False (also in older saved configs): rapid fire, a flatter shot
     * that takes less from the wheel.
     */
    public boolean singleShots;
}
