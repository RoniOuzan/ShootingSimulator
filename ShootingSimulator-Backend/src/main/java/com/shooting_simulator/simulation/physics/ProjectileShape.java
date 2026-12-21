package com.shooting_simulator.simulation.physics;

import com.shooting_simulator.simulation.records.PhysicalValues;

/**
 * How each projectile shape makes lift. A ball's lift comes from its spin ({@link PhysicalValues#spinRPSPerMS}). Every
 * other shape is assumed to fly flat with a fixed lift coefficient: the shape's default here, or
 * {@link PhysicalValues#liftCoeff} when that is set (the calibration fits it). The frontend's {@code DEFAULT_LIFT_COEFF}
 * must match these defaults.
 */
public enum ProjectileShape {

    BALL(0) {
        @Override
        public double calculateMagnusForce(double v, double omega, double r, double innerRadius, double area, double rho, double liftCoeff) {
            // 2D omega = backspin/topspin. We CAN use omega here!
            // Calculate a basic spin parameter: S = (omega * r) / v
            double spinParameter = (v > 0.1) ? Math.abs((omega * r) / v) : 0;

            // Cl scales with spin. Cap it to prevent infinite lift at crazy RPMs.
            double cl = Math.min(MAX_BALL_LIFT_COEFF, BALL_LIFT_PER_SPIN_PARAMETER * spinParameter);

            // Note: If omega is negative (topspin), the vector math in your model
            // naturally handles pushing it downward.
            return cl * 0.5 * rho * (v * v) * area;
        }
    },

    RING(0.05) {
        @Override
        public double calculateMagnusForce(double v, double omega, double r, double innerRadius, double area, double rho, double liftCoeff) {
            if (r <= innerRadius) return 0.0;
            // A ring in a 2D side view is assumed to fly flat (no tumbling), so lift acts on its solid area only.
            double solidArea = Math.PI * ((r * r) - (innerRadius * innerRadius));
            return liftCoeff * 0.5 * rho * (v * v) * solidArea;
        }
    },

    FRISBEE(0.15),

    /** Assumes a perfect spiral. */
    FOOTBALL(0.12),

    DISK(0.0);

    /** The ball's lift coefficient grows with the spin parameter {@code omega * r / v} at this rate... */
    public static final double BALL_LIFT_PER_SPIN_PARAMETER = 0.2;
    /** ...up to this cap, past which more spin adds no lift. */
    public static final double MAX_BALL_LIFT_COEFF = 0.3;

    private final double defaultLiftCoeff;

    ProjectileShape(double defaultLiftCoeff) {
        this.defaultLiftCoeff = defaultLiftCoeff;
    }

    /** True when lift comes from spin (a ball); false when it is a fixed lift coefficient. */
    public boolean liftFromSpin() {
        return this == BALL;
    }

    /** The fixed lift coefficient this projectile flies with: its own setting, or else the shape's default. */
    public double liftCoeff(PhysicalValues values) {
        return values.liftCoeff != null ? values.liftCoeff : this.defaultLiftCoeff;
    }

    /** Fixed-coefficient lift on the full disc area, flying flat. The ball and the ring override this. */
    public double calculateMagnusForce(double v, double omega, double r, double innerRadius, double area, double rho, double liftCoeff) {
        return liftCoeff * 0.5 * rho * (v * v) * area;
    }
}
