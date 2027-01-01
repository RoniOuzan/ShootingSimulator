package com.shooting_simulator.robot;

import com.shooting_simulator.util.math.geometry.Translation2d;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * A made-up robot that drives and shoots, for testing {@link ShotLogger} without a robot: a flywheel simulated every
 * millisecond, slowed down by every ball, and measured with noise once per 20 ms robot loop.
 */
public class FakeFlywheel {

    private static final double LOOP = 0.02, STEP = 0.001;

    /** What really happened when a ball left. */
    public record Fired(double distance, double radialVelocity, double wheelSpeed) {}

    public final ShotLogger logger;
    public final List<ShotLogger.Shot> logged = new ArrayList<>();
    public final List<Fired> fired = new ArrayList<>();

    public double setpoint = 0;
    public double hood = 25;
    /** Share of its speed the wheel loses to every ball. */
    public double drop = 0.08;
    /** Seconds a ball stays on the wheel. */
    public double contact = 0.03;
    /** Standard deviation of the measured wheel speed, as a share of it. */
    public double noise = 0.004;
    /** How much of the gap to its setpoint the wheel closes per second, and how fast it can change (m/s²). */
    public double gain = 8, maxAcceleration = 15;
    /** Whether update or updateWithSensor is called. */
    public boolean hasSensor = false;

    private final Translation2d target = new Translation2d(3, 4);
    private final Translation2d away = new Translation2d(-0.6, 0.8); // unit vector from the target to the robot
    private final Random random;

    private double distance = 4;
    private double radialVelocity = 0;
    private double wheel = 0;
    private double untilLoop;
    private double contactLeft = 0;
    private double speedBeforeBall;
    private double sensorLeft = 0;
    private double time = 0;

    public FakeFlywheel(File folder, long seed) {
        this.logger = new ShotLogger(folder, ShotLogger.DEFAULT_MIN_DROP, () -> this.time);
        this.random = new Random(seed);
        this.untilLoop = this.random.nextDouble() * LOOP; // shots don't line up with the robot loops
    }

    public void drive(double distance, double radialVelocity) {
        this.distance = distance;
        this.radialVelocity = radialVelocity;
    }

    /** Spins up to this speed and waits until it is there. */
    public void spinUp(double speed) {
        this.setpoint = speed;
        run(2);
    }

    /** Shoots one ball now, and stops when it has left. */
    public void fire() {
        this.speedBeforeBall = this.wheel;
        this.contactLeft = this.contact;
        run(this.contact);
        this.fired.add(new Fired(this.distance, this.radialVelocity, this.speedBeforeBall));
        this.sensorLeft = 0.03;
    }

    /** Fires one ball and really watches the wheel: the seconds until it has 90% of the lost speed back. */
    public double fireAndTimeRecovery() {
        double start = this.time, before = this.wheel, lowest = this.wheel;
        fire();
        for (double left = 0; left < 1; left += STEP) {
            lowest = Math.min(lowest, this.wheel);
            if (before - this.wheel <= 0.1 * (before - lowest)) return this.time - start;
            run(STEP);
        }
        return Double.NaN;
    }

    public void run(double seconds) {
        for (int i = 0; i < Math.round(seconds / STEP); i++) {
            double acceleration = Math.max(-this.maxAcceleration, Math.min(this.maxAcceleration, (this.setpoint - this.wheel) * this.gain));
            this.time += STEP;
            this.wheel += acceleration * STEP;
            if (this.contactLeft > 0) {
                this.wheel -= this.speedBeforeBall * this.drop * STEP / this.contact;
                this.contactLeft -= STEP;
            }
            this.sensorLeft -= STEP;
            this.distance -= this.radialVelocity * STEP;

            this.untilLoop -= STEP;
            if (this.untilLoop <= 0) {
                this.untilLoop += LOOP;
                loop();
            }
        }
    }

    private void loop() {
        Translation2d position = this.target.plus(this.away.times(this.distance));
        Translation2d velocity = this.away.times(-this.radialVelocity);
        double measured = this.wheel * (1 + this.random.nextGaussian() * this.noise);
        ShotLogger.Shot shot = this.hasSensor
                ? this.logger.updateWithSensor(position, velocity, this.target, this.hood, measured, this.sensorLeft > 0)
                : this.logger.update(position, velocity, this.target, this.hood, measured, this.setpoint);
        if (shot != null) this.logged.add(shot);
    }
}
