package com.shooting_simulator.simulation.rapidfire;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * How fast the balls of a burst leave, for every exit speed the wheel is asked for. That depends only on the wheel, the
 * ball and the rate of fire, and a search or a surface asks for the same few speeds over and over, so they are kept.
 */
public final class BurstSpeeds {

    private static final double SPACING = 0.1; // m/s between the speeds that are kept
    /** After the first few the wheel is as slow as it gets, so a longer burst hardly changes the best shot. */
    private static final int BALLS = 25;

    /** A comparison solves several shooters at once. More than these are never in use at the same time. */
    private static final int MOST_KEPT = 64;
    private static final Map<Asked, BurstSpeeds> KNOWN = new ConcurrentHashMap<>();

    private record Asked(Burst burst, double ballMass) {}

    private final Burst burst;
    private final double ballMass;
    private final double fastest;
    private final Map<Integer, double[]> shares = new ConcurrentHashMap<>();

    private BurstSpeeds(Burst burst, double ballMass) {
        this.burst = burst;
        this.ballMass = ballMass;
        this.fastest = RapidFire.fastest(burst.flywheel());
    }

    /** The one of last time, if there was one for the same burst. */
    public static BurstSpeeds of(Burst burst, double ballMass) {
        Asked asked = new Asked(burst, ballMass);
        BurstSpeeds known = KNOWN.get(asked);
        if (known != null) return known;
        if (KNOWN.size() >= MOST_KEPT) KNOWN.clear();
        known = new BurstSpeeds(burst, ballMass);
        KNOWN.put(asked, known);
        return known;
    }

    /** The exit speed the wheel is kept at when it is asked for this one. */
    public double setpoint(double speed) {
        return Math.min(speed, this.fastest);
    }

    /**
     * The share of balls that leave at 0, 1, 2, ... equal steps up to the setpoint. Between the speeds that are kept it is
     * a cubic curve through the nearest four: with straight lines the best shot would hop from one kept speed to the next.
     */
    public double[] shares(double setpoint) {
        int below = Math.max(2, (int) (setpoint / SPACING));
        double x = Math.max(0, setpoint / SPACING - below);
        double[] a = sharesAt(below - 1), b = sharesAt(below), c = sharesAt(below + 1), d = sharesAt(below + 2);
        double ofA = -x * (x - 1) * (x - 2) / 6, ofB = (x + 1) * (x - 1) * (x - 2) / 2;
        double ofC = -(x + 1) * x * (x - 2) / 2, ofD = (x + 1) * x * (x - 1) / 6;

        double[] shares = new double[a.length];
        for (int i = 0; i < shares.length; i++) shares[i] = ofA * a[i] + ofB * b[i] + ofC * c[i] + ofD * d[i];
        return shares;
    }

    /** The speed the balls get on average, as a share of the setpoint. */
    public double average(double setpoint) {
        double[] shares = shares(setpoint);
        double average = 0;
        for (int i = 0; i < shares.length; i++) average += shares[i] * i / (shares.length - 1);
        return average;
    }

    private double[] sharesAt(int index) {
        return this.shares.computeIfAbsent(index, i ->
                new RapidFire(this.burst.flywheel(), this.ballMass, i * SPACING).speedShares(BALLS, this.burst.ballsPerSecond()));
    }
}
