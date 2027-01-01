package com.shooting_simulator.simulation.calibration;

/**
 * One real shot, as the robot logged it and a person measured it.
 *
 * @param distance       Horizontal distance from the shooter to the reference mark (m).
 * @param radialVelocity Robot speed toward the mark when it shot (m/s, positive = toward).
 * @param hood           Hood (or pivot) angle the mechanism reported (degrees, the robot's own units).
 * @param wheelSpeed     Flywheel surface speed the mechanism reported (m/s).
 * @param miss           Where the ball crossed the landing height, relative to the mark (m, positive = long).
 * @param landingHeight  Height at which the miss was measured (m): the target's height, or the ball's radius for the floor.
 */
public record CalibrationShot(double distance, double radialVelocity, double hood, double wheelSpeed, double miss, double landingHeight) {

    CalibrationShot driving(double radialVelocity) {
        return new CalibrationShot(this.distance, radialVelocity, this.hood, this.wheelSpeed, this.miss, this.landingHeight);
    }
}
