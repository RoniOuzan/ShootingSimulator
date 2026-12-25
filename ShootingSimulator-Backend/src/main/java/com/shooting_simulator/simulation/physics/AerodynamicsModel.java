package com.shooting_simulator.simulation.physics;

import com.shooting_simulator.simulation.records.PhysicalValues;
import lombok.Getter;

/**
 * The acceleration air gives a projectile. Drag is {@code 0.5 * rho * v² * Cd * A}. Lift grows with v² too: a ball's
 * spin is taken as proportional to its speed, so its lift coefficient stays the same during the flight. That leaves two
 * constants for each projectile.
 */
@Getter
public class AerodynamicsModel {
    static final double GRAVITY = 9.81;
    private static final double AIR_DENSITY = 1.225;

    /** Against the velocity, in m/s² per (m/s)². */
    private final double dragPerSpeedSquared;
    /** Perpendicular to the velocity, up for a shot flying forward, in m/s² per (m/s)². */
    private final double liftPerSpeedSquared;

    public AerodynamicsModel(PhysicalValues physicalValues) {
        ProjectileShape shape = ProjectileShape.valueOf(physicalValues.shape);
        double area = Math.PI * physicalValues.radius * physicalValues.radius;

        // The forces at 1 m/s. The ball spins spinRPSPerMS rotations per second for every m/s.
        double dragForce = 0.5 * AIR_DENSITY * physicalValues.dragCoeff * area;
        double liftForce = shape.calculateMagnusForce(1, physicalValues.spinRPSPerMS * 2 * Math.PI, physicalValues.radius,
                physicalValues.innerRadius, area, AIR_DENSITY, shape.liftCoeff(physicalValues));

        this.dragPerSpeedSquared = dragForce / physicalValues.mass;
        this.liftPerSpeedSquared = liftForce / physicalValues.mass;
    }
}
