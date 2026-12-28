package com.shooting_simulator;

import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.util.math.geometry.Translation2d;

/** Shared configurations for backend tests. Values mirror the frontend's DEFAULT_CONFIG (App.tsx). */
public final class TestFixtures {

    public static final double GRAVITY = 9.81;

    public static final double SHOOTER_HEIGHT = 0.5;
    public static final double TARGET_HEIGHT = 2.0;
    public static final double TARGET_RADIUS = 0.3;

    private TestFixtures() {}

    /** Horizontal target centered at (0, TARGET_HEIGHT), hit only while descending between -90° and -10°. */
    public static TargetConfig target() {
        return new TargetConfig(new Translation2d(0, TARGET_HEIGHT), TARGET_RADIUS, TargetAxis.HORIZONTAL, -90, -10);
    }

    /** Shooter {@code distance} meters in front of the target, moving toward it at {@code radialVelocity} m/s. */
    public static ShooterState shooterAt(double distance, double radialVelocity) {
        return new ShooterState(new Translation2d(-distance, SHOOTER_HEIGHT), radialVelocity);
    }

    /** No drag and no lift, so the projectile must follow a textbook parabola. Wide hardware limits. */
    public static PhysicalValues vacuum() {
        return physical(10, 85, 1, 20, 0.0, 0.0, "DISK");
    }

    /** The frontend defaults: 0.22 kg ball, Cd 0.5, backspin, 50–90° pivot, 6–12 m/s flywheel. */
    public static PhysicalValues defaultBall() {
        return physical(50, 90, 6, 12, 0.5, 1.0, "BALL");
    }

    public static PhysicalValues physical(double minAngle, double maxAngle, double minVel, double maxVel,
                                          double dragCoeff, double spinRPSPerMS, String shape) {
        return new PhysicalValues(
                minAngle, maxAngle, minVel, maxVel,
                0.002,  // velocityRobustness
                0.01,   // angleRobustness
                0.35,   // angleError
                0.1,    // velocityError
                0.22,   // mass
                0.075,  // radius
                0.0,    // innerRadius
                dragCoeff,
                spinRPSPerMS,
                shape,
                null,   // liftCoeff: the shape's default
                null    // rapidFire: every ball gets a wheel at full speed
        );
    }

    /** The frontend's BALANCED cost preset. */
    public static CostWeights balancedCost() {
        return new CostWeights(1.0, 0.05, 0.1, 0.5, 0.2, -50);
    }
}
