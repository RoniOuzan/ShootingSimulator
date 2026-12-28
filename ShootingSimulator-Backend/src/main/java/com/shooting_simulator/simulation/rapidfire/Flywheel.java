package com.shooting_simulator.simulation.rapidfire;

/**
 * A flywheel and the motors that keep it at speed. Speeds here are of the wheel's surface, in m/s.
 *
 * @param motors      how many of them turn this wheel
 * @param gearRatio   motor turns for one turn of the wheel
 * @param wheelRadius meters
 * @param inertia     of everything that turns, seen at the wheel, in kg·m²
 * @param supplyLimit what each motor may take from the battery, in A
 * @param statorLimit what may flow through each motor, in A: its torque
 * @param push        the share of what the motors are allowed that the controller really uses on the way back to
 *                    speed, 0 to 1: it eases off before the wheel is there, and reacts a little late
 * @param efficiency  the ball's exit speed for every m/s of the wheel's surface
 */
public record Flywheel(
        Motor motor,
        int motors,
        double gearRatio,
        double wheelRadius,
        double inertia,
        double supplyLimit,
        double statorLimit,
        double push,
        double efficiency
) {
    /** The surface speed at which the motors have nothing left to push with. */
    public double topSpeed() {
        double motorSpeed = (Motor.VOLTAGE - this.motor.resistance * this.motor.freeCurrent) / this.motor.voltsPerSpeed;
        return motorSpeed / this.gearRatio * this.wheelRadius;
    }

    /** How fast the surface speeds up on the way back to its setpoint, in m/s². Zero or less past {@link #topSpeed}. */
    public double acceleration(double surfaceSpeed) {
        double torque = this.motors * this.motor.torquePerAmp * (current(surfaceSpeed) - this.motor.freeCurrent) * this.gearRatio;
        return this.push * torque / this.inertia * this.wheelRadius;
    }

    /** Through each motor: the least of what the voltage can push, the stator limit and the supply limit allow. */
    double current(double surfaceSpeed) {
        double made = surfaceSpeed / this.wheelRadius * this.gearRatio * this.motor.voltsPerSpeed;
        double resistance = this.motor.resistance;
        double byVoltage = (Motor.VOLTAGE - made) / resistance;
        // The power taken from the battery is (current * resistance + made) * current
        double bySupply = (Math.sqrt(made * made + 4 * resistance * Motor.VOLTAGE * this.supplyLimit) - made) / (2 * resistance);
        return Math.min(byVoltage, Math.min(this.statorLimit, bySupply));
    }

    /**
     * How much slower one ball leaves the wheel. All of the ball's momentum comes from the wheel, which is as if a
     * weight of inertia / radius² on its surface gave it away. The motors are too slow to help while the ball is in.
     */
    public double drop(double surfaceSpeed, double ballMass) {
        double exitSpeed = surfaceSpeed * this.efficiency;
        return Math.min(surfaceSpeed, ballMass * exitSpeed * this.wheelRadius * this.wheelRadius / this.inertia);
    }
}
