package com.shooting_simulator.simulation.physics;

/**
 * A projectile in flight, moved one step at a time with the classic Runge-Kutta method (RK4): it looks at the velocity
 * and acceleration at the start of the step, twice in the middle and at the end, and moves once with their weighted
 * average. That stays exact with steps ten times longer than assuming the acceleration of the start.
 * <p>
 * Plain numbers instead of objects, because the choosers simulate thousands of shots.
 */
final class Flight {

    private static final int CROSSING_ITERATIONS = 45; // halvings of the step: far below rounding

    private final double drag, lift; // m/s² per (m/s)²
    private final double step;

    /** The state at the start of the current step... */
    double time, x, y, vx, vy;
    /** ...and at its end. */
    double nextX, nextY, nextVx, nextVy;

    Flight(AerodynamicsModel aerodynamics, double step, double x, double y, double vx, double vy) {
        this.drag = aerodynamics.getDragPerSpeedSquared();
        this.lift = aerodynamics.getLiftPerSpeedSquared();
        this.step = step;
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        simulateStep();
    }

    /** Goes on to the next step. */
    void advance() {
        this.time += this.step;
        this.x = this.nextX;
        this.y = this.nextY;
        this.vx = this.nextVx;
        this.vy = this.nextVy;
        simulateStep();
    }

    private void simulateStep() {
        double h = this.step;

        double speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);
        double ax1 = accelerationX(this.vx, this.vy, speed), ay1 = accelerationY(this.vx, this.vy, speed);

        double vx2 = this.vx + ax1 * h / 2, vy2 = this.vy + ay1 * h / 2;
        speed = Math.sqrt(vx2 * vx2 + vy2 * vy2);
        double ax2 = accelerationX(vx2, vy2, speed), ay2 = accelerationY(vx2, vy2, speed);

        double vx3 = this.vx + ax2 * h / 2, vy3 = this.vy + ay2 * h / 2;
        speed = Math.sqrt(vx3 * vx3 + vy3 * vy3);
        double ax3 = accelerationX(vx3, vy3, speed), ay3 = accelerationY(vx3, vy3, speed);

        double vx4 = this.vx + ax3 * h, vy4 = this.vy + ay3 * h;
        speed = Math.sqrt(vx4 * vx4 + vy4 * vy4);
        double ax4 = accelerationX(vx4, vy4, speed), ay4 = accelerationY(vx4, vy4, speed);

        this.nextX = this.x + h / 6 * (this.vx + 2 * vx2 + 2 * vx3 + vx4);
        this.nextY = this.y + h / 6 * (this.vy + 2 * vy2 + 2 * vy3 + vy4);
        this.nextVx = this.vx + h / 6 * (ax1 + 2 * ax2 + 2 * ax3 + ax4);
        this.nextVy = this.vy + h / 6 * (ay1 + 2 * ay2 + 2 * ay3 + ay4);
    }

    /** Drag pushes against the velocity, lift to its left, both with the square of the speed. */
    double accelerationX(double vx, double vy, double speed) {
        return -speed * (this.drag * vx + this.lift * vy);
    }

    double accelerationY(double vx, double vy, double speed) {
        return -speed * (this.drag * vy - this.lift * vx) - AerodynamicsModel.GRAVITY;
    }

    // =========================================================================
    // Inside the current step, at a part of it from 0 (start) to 1 (end): the smooth curve (cubic Hermite) through both
    // ends with the right velocities
    // =========================================================================

    double timeAt(double part) {
        return this.time + part * this.step;
    }

    double xAt(double part) {
        return position(this.x, this.vx, this.nextX, this.nextVx, part);
    }

    double yAt(double part) {
        return position(this.y, this.vy, this.nextY, this.nextVy, part);
    }

    double vxAt(double part) {
        return velocity(this.x, this.vx, this.nextX, this.nextVx, part);
    }

    double vyAt(double part) {
        return velocity(this.y, this.vy, this.nextY, this.nextVy, part);
    }

    private double position(double from, double fromVelocity, double to, double toVelocity, double part) {
        double square = part * part, cube = square * part;
        return (2 * cube - 3 * square + 1) * from + (cube - 2 * square + part) * this.step * fromVelocity
                + (3 * square - 2 * cube) * to + (cube - square) * this.step * toVelocity;
    }

    private double velocity(double from, double fromVelocity, double to, double toVelocity, double part) {
        double square = part * part;
        return 6 * (square - part) * (from - to) / this.step
                + (3 * square - 4 * part + 1) * fromVelocity + (3 * square - 2 * part) * toVelocity;
    }

    // =========================================================================
    // Passing the target: the part of the current step where it happens, or NaN
    // =========================================================================

    /** Where it passes this x, moving forward. */
    double passesX(double targetX) {
        if (this.x > targetX || this.nextX <= targetX) return Double.NaN;
        double before = 0, after = 1;
        for (int i = 0; i < CROSSING_ITERATIONS; i++) {
            double middle = (before + after) / 2;
            if (xAt(middle) <= targetX) before = middle;
            else after = middle;
        }
        return after;
    }

    /** Where it passes this height, on its way up or down. */
    double passesY(double targetY, boolean goingUp) {
        // It may turn around inside the step: then only the part going the right way counts
        double from = 0, to = 1;
        if (this.vy > 0 != this.nextVy > 0) {
            double top = turningPoint();
            if (this.vy > 0 == goingUp) to = top;
            else from = top;
        } else if (this.vy > 0 != goingUp) {
            return Double.NaN;
        }

        double sign = goingUp ? 1 : -1;
        if (sign * (yAt(from) - targetY) > 0 || sign * (yAt(to) - targetY) <= 0) return Double.NaN;
        for (int i = 0; i < CROSSING_ITERATIONS; i++) {
            double middle = (from + to) / 2;
            if (sign * (yAt(middle) - targetY) <= 0) from = middle;
            else to = middle;
        }
        return to;
    }

    private double turningPoint() {
        boolean startsUp = this.vy > 0;
        double before = 0, after = 1;
        for (int i = 0; i < CROSSING_ITERATIONS; i++) {
            double middle = (before + after) / 2;
            if (vyAt(middle) > 0 == startsUp) before = middle;
            else after = middle;
        }
        return after;
    }
}
