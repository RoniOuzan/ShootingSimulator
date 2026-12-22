package com.shooting_simulator.simulation.records;

import com.shooting_simulator.util.math.geometry.Translation2d;

public record TargetConfig(
    Translation2d center,
    double radius,
    TargetAxis axis,
    double minHitAngle,
    double maxHitAngle
) {
    /** The shot passes within the target's radius (not a search tolerance) at an allowed entry angle. */
    public boolean isScored(Sample hit) {
        if (hit == null) return false;
        double miss = axis.getErrorAxis(hit.getPosition()) - axis.getErrorAxis(center);
        double entry = hit.getVelocity().getAngle().getDegrees();
        return Math.abs(miss) <= radius && entry >= minHitAngle && entry <= maxHitAngle;
    }

    public TargetConfig moveBy(Translation2d offset) {
        return new TargetConfig(
                center.plus(offset),
                radius,
                axis,
                minHitAngle,
                maxHitAngle
        );
    }
}