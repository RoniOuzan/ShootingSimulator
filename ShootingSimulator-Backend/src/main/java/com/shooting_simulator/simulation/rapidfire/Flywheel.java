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
 * @param recovery    seconds from when a ball starts to slow the wheel down until it has 90% of the lost speed back. The
 *                    robot can measure it, and it is all there is to know about the controller: it pushes harder the
 *                    more speed is missing, so the wheel comes back quickly at first and eases in at the end.
 * @param efficiency  the ball's exit speed for every m/s of the wheel's surface
 * @param loss        how much of its speed a ball takes from the wheel, for what its momentum alone would take. More than
 *                    1: squeezing the ball costs energy too. Less: a hood or another roller helps to push it. The robot can
 *                    measure it. 0 means not known, and counts as 1
 * @param battery     volts. 0 means {@link #BATTERY}
 */
public record Flywheel(
        Motor motor,
        int motors,
        double gearRatio,
        double wheelRadius,
        double inertia,
        double supplyLimit,
        double statorLimit,
        double recovery,
        double efficiency,
        double loss,
        double battery
) {
    /** Volts. Not the 12 of a data sheet: while everything on the robot runs, the battery gives less. */
    static final double BATTERY = 10.5;
    /** Late in a match, or while the robot drives hard. */
    public static final double WEAK_BATTERY = 9;

    /** The share of the lost speed that is not back yet after {@link #recovery}. */
    static final double STILL_MISSING = 0.1;

    public Flywheel {
        if (loss <= 0) loss = 1;
        if (battery <= 0) battery = BATTERY;
    }

    public Flywheel(Motor motor, int motors, double gearRatio, double wheelRadius, double inertia,
                    double supplyLimit, double statorLimit, double recovery, double efficiency) {
        this(motor, motors, gearRatio, wheelRadius, inertia, supplyLimit, statorLimit, recovery, efficiency, 1, BATTERY);
    }

    public Flywheel withBattery(double volts) {
        return new Flywheel(this.motor, this.motors, this.gearRatio, this.wheelRadius, this.inertia,
                this.supplyLimit, this.statorLimit, this.recovery, this.efficiency, this.loss, volts);
    }

    /** The surface speed at which the motors have nothing left to push with. */
    public double topSpeed() {
        double motorSpeed = (this.battery - this.motor.resistance * this.motor.freeCurrent) / this.motor.voltsPerSpeed;
        return motorSpeed / this.gearRatio * this.wheelRadius;
    }

    /** The most the motors can speed the surface up, in m/s². Zero or less past {@link #topSpeed}. */
    public double strongest(double surfaceSpeed) {
        double torque = this.motors * this.motor.torquePerAmp * (current(surfaceSpeed) - this.motor.freeCurrent) * this.gearRatio;
        return torque / this.inertia * this.wheelRadius;
    }

    /** How fast the surface speeds up on the way back to its setpoint, in m/s². */
    public double acceleration(double surfaceSpeed, double setpoint) {
        double asked = (setpoint - surfaceSpeed) * Math.log(1 / STILL_MISSING) / this.recovery;
        return Math.min(asked, strongest(surfaceSpeed));
    }

    /** Through each motor: the least of what the voltage can push, the stator limit and the supply limit allow. */
    double current(double surfaceSpeed) {
        double made = surfaceSpeed / this.wheelRadius * this.gearRatio * this.motor.voltsPerSpeed;
        double resistance = this.motor.resistance;
        double byVoltage = (this.battery - made) / resistance;
        // The power taken from the battery is (current * resistance + made) * current
        double bySupply = (Math.sqrt(made * made + 4 * resistance * this.battery * this.supplyLimit) - made) / (2 * resistance);
        return Math.min(byVoltage, Math.min(this.statorLimit, bySupply));
    }

    /**
     * How much slower one ball leaves the wheel. All of the ball's momentum comes from the wheel, which is as if a
     * weight of inertia / radius² on its surface gave it away. {@link #loss} is how much more or less it really is.
     */
    public double drop(double surfaceSpeed, double ballMass) {
        double exitSpeed = surfaceSpeed * this.efficiency;
        return Math.min(surfaceSpeed, this.loss * ballMass * exitSpeed * this.wheelRadius * this.wheelRadius / this.inertia);
    }
}
