package com.shooting_simulator.simulation.physics;

import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.Sample;
import com.shooting_simulator.simulation.records.TargetAxis;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.Resolution;
import com.shooting_simulator.util.math.geometry.Rotation2d;
import com.shooting_simulator.util.math.geometry.Translation2d;
import lombok.Getter;

import java.util.ArrayList;
import java.util.List;

@Getter
public class TrajectorySolver {

    public static final boolean[] SHOT_PHASES = {true, false};

    /** Seconds between the samples of a trajectory. They are only for drawing it: the simulation has its own steps. */
    public static final double SAMPLE_PERIOD = 0.01;
    /** Seconds. Without drag, a fast shot with a lot of lift can fly loops forever. */
    private static final double LONGEST_FLIGHT = 30;
    private static final int OBSTACLE_CHECKS = 4; // straight lines a step is split into to check it for obstacles

    private final ShooterState state;
    private final TargetConfig target;

    private final Resolution resolution;

    private final PhysicalValues physicalValues;
    private final List<Obstacle> obstacles;

    private final AerodynamicsModel aerodynamicsModel;

    public TrajectorySolver(ShooterState state, TargetConfig target, PhysicalValues physicalValues, List<Obstacle> obstacles, Resolution resolution) {
        this.state = state;
        this.target = target;
        this.physicalValues = physicalValues;
        this.obstacles = obstacles == null ? new ArrayList<>() : obstacles;

        this.resolution = resolution;

        this.aerodynamicsModel = new AerodynamicsModel(physicalValues);
    }

    public boolean isInsideTarget(Sample sample) {
        if (sample == null) return false;
        return isInsideTarget(sample.getPosition()) && isInHitAngleRange(sample.getVelocity().getAngle());
    }

    public boolean isInsideTarget(Translation2d position) {
        boolean withinXBounds = Math.abs(position.getX() - this.target.center().getX()) <= this.resolution.getTargetTolerance();
        boolean withinYBounds = Math.abs(position.getY() - this.target.center().getY()) <= this.resolution.getTargetTolerance();
        return withinXBounds && withinYBounds;
    }

    public Trajectory simulateTrajectory(double exitVelocity, Rotation2d angle, boolean checkObstacles, boolean isFlat) {
        return simulateTrajectory(exitVelocity, angle, true, checkObstacles, isFlat);
    }

    public Trajectory simulateTrajectory(double exitVelocity, Rotation2d angle, boolean checkLimits, boolean checkObstacles, boolean isFlat) {
        if (checkLimits && (angle.getDegrees() < this.physicalValues.minAngle - 1e-3 || angle.getDegrees() > this.physicalValues.maxAngle + 1e-3)) {
            throw new RuntimeException("Angle " + angle.getDegrees() + " is not possible to shoot in this shooter!");
        } else if (checkLimits && (exitVelocity < this.physicalValues.minVel - 1e-3 || exitVelocity > this.physicalValues.maxVel + 1e-3)) {
            throw new RuntimeException("Exit velocity " + exitVelocity + " is not possible to shoot in this shooter!");
        }

        List<Sample> samples = new ArrayList<>();
        Sample hitSample = fly(exitVelocity, angle, checkObstacles, isFlat, samples);
        return new Trajectory(samples, hitSample, this.isInsideTarget(hitSample), new Translation2d(exitVelocity, angle), isFlat);
    }

    /**
     * Where and how this shot passes the target, or null if it doesn't. The same as the hit sample of
     * {@link #simulateTrajectory} without limits, but much faster, because it doesn't keep the path.
     */
    public Sample simulateHit(double exitVelocity, Rotation2d angle, boolean checkObstacles, boolean isFlat) {
        return fly(exitVelocity, angle, checkObstacles, isFlat, null);
    }

    /** Flies the shot until it passes the target, or to the floor if its path is wanted. */
    private Sample fly(double exitVelocity, Rotation2d angle, boolean checkObstacles, boolean isFlat, List<Sample> path) {
        Flight flight = new Flight(this.aerodynamicsModel, this.resolution.getPeriod(),
                this.state.initialPosition().getX(), this.state.initialPosition().getY(),
                exitVelocity * angle.getCos() + this.state.radialVelocity(), exitVelocity * angle.getSin());
        checkObstacles &= !this.obstacles.isEmpty();

        Sample hit = null;
        for (; flight.y >= 0 && flight.time < LONGEST_FLIGHT; flight.advance()) {
            double passes = hit != null ? Double.NaN : this.target.axis() == TargetAxis.VERTICAL
                    ? flight.passesX(this.target.center().getX())
                    : flight.passesY(this.target.center().getY(), isFlat);
            // A step can end below the floor, and what it passes there doesn't count
            if (flight.yAt(passes) < -1e-9) passes = Double.NaN;
            boolean isPassing = !Double.isNaN(passes);

            if (checkObstacles) {
                double blocked = blockedAt(flight, isPassing ? passes : 1);
                if (!Double.isNaN(blocked)) {
                    if (path != null) addSamples(path, flight, blocked);
                    return hit;
                }
            }

            if (isPassing) {
                hit = sampleAt(flight, passes);
                if (path == null) return hit;
                addSamples(path, flight, passes);
                path.add(hit);
                // A vertical target ends the flight. A horizontal one lets it fall on, but not through an obstacle
                if (this.target.axis() == TargetAxis.VERTICAL) return hit;
                if (checkObstacles && !Double.isNaN(blockedAt(flight, 1))) return hit;
            }
            if (path != null) addSamples(path, flight, 1);
        }
        return hit;
    }

    /** The part of the step at which the shot has run into an obstacle, looking up to {@code end}, or NaN. */
    private double blockedAt(Flight flight, double end) {
        Translation2d previous = new Translation2d(flight.x, flight.y);
        for (int i = 1; i <= OBSTACLE_CHECKS; i++) {
            double part = end * i / OBSTACLE_CHECKS;
            Translation2d next = new Translation2d(flight.xAt(part), flight.yAt(part));
            for (Obstacle obstacle : this.obstacles) {
                if (obstacle.isColliding(previous, next)) return part;
            }
            previous = next;
        }
        return Double.NaN;
    }

    /** Adds the samples of the current step up to {@code end} that the path doesn't have yet, down to the floor. */
    private void addSamples(List<Sample> path, Flight flight, double end) {
        // Counted from the last sample, not from a hit in between
        long next = path.isEmpty() ? 0 : (long) Math.floor(path.get(path.size() - 1).getTime() / SAMPLE_PERIOD + 1e-6) + 1;
        for (; ; next++) {
            double part = (next * SAMPLE_PERIOD - flight.time) / this.resolution.getPeriod();
            if (part >= end - 1e-9) return; // the next step starts there
            if (!path.isEmpty() && path.get(path.size() - 1).getPosition().getY() < 0) return;
            path.add(sampleAt(flight, Math.max(0, part)));
        }
    }

    private Sample sampleAt(Flight flight, double part) {
        double vx = flight.vxAt(part), vy = flight.vyAt(part);
        double speed = Math.sqrt(vx * vx + vy * vy);
        return new Sample(
                new Translation2d(flight.xAt(part), flight.yAt(part)),
                new Translation2d(vx, vy),
                new Translation2d(flight.accelerationX(vx, vy, speed), flight.accelerationY(vx, vy, speed)),
                flight.timeAt(part));
    }

    private boolean isInHitAngleRange(Rotation2d angle) {
        return angle.getDegrees() >= this.target.minHitAngle() && angle.getDegrees() <= this.target.maxHitAngle();
    }

    public TrajectorySolver moveTarget(Translation2d offset) {
        return new TrajectorySolver(
                this.state,
                this.target.moveBy(offset),
                this.physicalValues,
                this.obstacles,
                this.resolution
        );
    }

    public TrajectorySolver moveTarget(double offset) {
        return new TrajectorySolver(
                this.state,
                this.target.moveBy(this.target.axis().create(offset)),
                this.physicalValues,
                this.obstacles,
                this.resolution
        );
    }

    public Trajectory findTrajectoryForAngle(double angle, boolean isFlat) {
        return findTrajectoryForAngle(angle, isFlat, true);
    }

    public Trajectory findTrajectoryForAngle(double angle, boolean isFlat, boolean checkLimits) {
        double min = this.physicalValues.minVel;
        double max = this.physicalValues.maxVel;
        Rotation2d pitch = Rotation2d.fromDegrees(angle);

        while (max - min > this.resolution.getVelocity()) {
            double mid = (min + max) / 2.0;
            Sample hit = this.simulateHit(mid, pitch, true, isFlat);

            if (hit == null) {
                min = mid;
            } else {
                boolean overshot = this.target.axis().getErrorAxis(hit.getPosition()) > this.target.axis().getErrorAxis(this.target.center());

                if (isFlat) {
                    if (overshot) min = mid;
                    else max = mid;
                } else {
                    if (overshot) max = mid;
                    else min = mid;
                }
            }
        }
        return this.simulateTrajectory((max + min) / 2.0, Rotation2d.fromDegrees(angle), checkLimits, true, isFlat);
    }

    public Trajectory findTrajectoryForVelocity(double velocity, boolean isFlat) {
        double min = this.physicalValues.minAngle;
        double max = this.physicalValues.maxAngle;

        while (max - min > this.resolution.getAngle()) {
            double mid = (min + max) / 2.0;
            Sample hit = this.simulateHit(velocity, Rotation2d.fromDegrees(mid), false, isFlat);

            if (hit == null) {
                min = mid;
            } else {
                boolean overshot = this.target.axis().getErrorAxis(hit.getPosition()) > this.target.axis().getErrorAxis(this.target.center());

                if (isFlat) {
                    // Flat arc (usually < 45 deg): Increasing angle INCREASES distance.
                    // If we overshot, we need less distance, so decrease the angle.
                    if (overshot) max = mid;
                    else min = mid;
                } else {
                    // High arc/lob (usually > 45 deg): Increasing angle DECREASES distance (shoots higher, lands shorter).
                    // If we overshot, we need less distance, so increase the angle.
                    if (overshot) min = mid;
                    else max = mid;
                }
            }
        }
        return this.simulateTrajectory(velocity, Rotation2d.fromDegrees((max + min) / 2.0), true, isFlat);
    }

    public List<Trajectory> getAllTrajectories(int samples) {
        List<Trajectory> trajectories = new ArrayList<>();

        double angleDT = (this.physicalValues.maxAngle - this.physicalValues.minAngle) / samples;
        for (double angle = this.physicalValues.minAngle; angle <= this.physicalValues.maxAngle; angle += angleDT) {
            for (boolean isFlat : SHOT_PHASES) {
                if (!canReachTarget(this.physicalValues.maxVel, angle, isFlat)) {
                    continue;
                }

                Trajectory trajectory = this.findTrajectoryForAngle(angle, isFlat);

                if (trajectory.isHitTarget()) {
                    trajectories.add(trajectory);
                }
            }
        }

        return trajectories;
    }

    public boolean canReachTarget(double velocity, double angle, boolean isFlat) {
        return this.simulateHit(velocity, Rotation2d.fromDegrees(angle), false, isFlat) != null;
    }
}