package com.shooting_simulator.simulation.calibration;

import com.shooting_simulator.simulation.records.PhysicalValues;

import java.util.ArrayList;
import java.util.List;
import java.util.function.UnaryOperator;

/**
 * What people get wrong about all their shots at once. Nothing in the result shows it: the other numbers bend until the
 * shots fit more or less, and then the robot misses. But with the mistake undone the same shots agree much better.
 */
public enum Mistake {
    /** Measured on the floor but entered as at the target's height, or the other way around. */
    HEIGHT,
    /** The landings are meters, not centimeters. */
    METERS,
    /** Past the mark is entered as minus. */
    LANDING_SIGN,
    /** Driving toward the target is entered as minus. */
    DRIVING_SIGN,
    /** The hood is measured from vertical but entered as the pitch, or the other way around. */
    HOOD_FROM_VERTICAL,
    /** Every landing is one row too low in the table, so it belongs to the shot before. */
    ONE_ROW_LOW,
    /** Every landing is one row too high. */
    ONE_ROW_HIGH;

    /** @param closer how many times better the shots agree with this mistake undone */
    public record Suspicion(Mistake mistake, double closer) {}

    /** Fewer different settings than this always agree with something. */
    private static final int ENOUGH_SHOTS = 7;
    /** Undone, the shots must be this many times closer: other things that are wrong also change it a little. */
    private static final double MUCH_CLOSER = 1.3;
    /** And that must be this unlikely (in logarithms) to be luck. */
    private static final double NOT_LUCK = 3;
    /** No wheel gives the ball more than its own speed, or this little of it. */
    private static final double LEAST_EFFICIENCY = 0.1, MOST_EFFICIENCY = 1.15;

    /** The mistake that explains these shots much better than taking them as they are, or null. */
    public static Suspicion find(double shooterHeight, double floorHeight, double targetHeight,
                                 PhysicalValues projectile, Mechanism mechanism,
                                 List<CalibrationShot> shots, boolean fitDrag, boolean fitLift) {
        List<CalibrationShot> settings = Calibrator.oneOfEachSetting(shots);
        if (settings.size() < ENOUGH_SHOTS) return null;
        Calibrator.Agreement now = new Calibrator(shooterHeight, projectile, mechanism, settings).agreement(fitDrag, fitLift);
        Suspicion likely = null;
        double most = 0;
        for (Mistake mistake : values()) {
            List<CalibrationShot> undone = mistake.undo(shots, floorHeight, targetHeight);
            if (undone.equals(shots) && mistake != HOOD_FROM_VERTICAL) continue;
            Mechanism hood = mistake == HOOD_FROM_VERTICAL ? new Mechanism(90 - mechanism.pitchAtZero(), -mechanism.pitchPerHoodDegree()) : mechanism;
            Calibrator.Agreement then = new Calibrator(shooterHeight, projectile, hood, Calibrator.oneOfEachSetting(undone)).agreement(fitDrag, fitLift);
            double closer = now.rms() / then.rms();
            double notLuck = then.freedom() * Math.log(closer);
            boolean isPossible = then.lowestEta() > LEAST_EFFICIENCY && then.highestEta() < MOST_EFFICIENCY;
            if (closer < MUCH_CLOSER || notLuck < NOT_LUCK || !isPossible) continue;
            if (likely == null || notLuck > most) {
                likely = new Suspicion(mistake, closer);
                most = notLuck;
            }
        }
        return likely;
    }

    List<CalibrationShot> undo(List<CalibrationShot> shots, double floorHeight, double targetHeight) {
        return switch (this) {
            case HEIGHT -> each(shots, shot -> with(shot, shot.radialVelocity(), shot.miss(),
                    Math.abs(shot.landingHeight() - floorHeight) < Math.abs(shot.landingHeight() - targetHeight) ? targetHeight : floorHeight));
            case METERS -> each(shots, shot -> with(shot, shot.radialVelocity(), shot.miss() * 100, shot.landingHeight()));
            case LANDING_SIGN -> each(shots, shot -> with(shot, shot.radialVelocity(), -shot.miss(), shot.landingHeight()));
            case DRIVING_SIGN -> each(shots, shot -> with(shot, -shot.radialVelocity(), shot.miss(), shot.landingHeight()));
            case HOOD_FROM_VERTICAL -> shots;
            case ONE_ROW_LOW -> landingsFrom(shots, 1);
            case ONE_ROW_HIGH -> landingsFrom(shots, -1);
        };
    }

    /** Every shot with the landing of the one that many rows further, where there is one. */
    private static List<CalibrationShot> landingsFrom(List<CalibrationShot> shots, int further) {
        List<CalibrationShot> moved = new ArrayList<>();
        for (int i = 0; i < shots.size(); i++) {
            if (i + further < 0 || i + further >= shots.size()) continue;
            CalibrationShot landing = shots.get(i + further);
            moved.add(with(shots.get(i), shots.get(i).radialVelocity(), landing.miss(), landing.landingHeight()));
        }
        return moved;
    }

    private static List<CalibrationShot> each(List<CalibrationShot> shots, UnaryOperator<CalibrationShot> change) {
        return shots.stream().map(change).toList();
    }

    private static CalibrationShot with(CalibrationShot shot, double radialVelocity, double miss, double landingHeight) {
        return new CalibrationShot(shot.distance(), radialVelocity, shot.hood(), shot.wheelSpeed(), miss, landingHeight);
    }
}
