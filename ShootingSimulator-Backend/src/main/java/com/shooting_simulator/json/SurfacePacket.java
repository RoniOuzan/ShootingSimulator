package com.shooting_simulator.json;

import com.shooting_simulator.SimulatorServer;
import com.shooting_simulator.simulation.*;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.records.*;
import com.shooting_simulator.util.math.geometry.Translation2d;
import org.java_websocket.WebSocket;

import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

public class SurfacePacket implements DataPacket {

    // Shooter height comes from origin.initialY, like the other packets. Its radialVelocity is
    // ignored: the sweep sets its own radial velocity for every grid point.
    public OriginParams origin;

    public TargetConfig target;

    public String simulationType;

    public SweepBounds sweepBounds;
    public PhysicalValues physicalValues;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;

    /** Sent back as it came, so the frontend fits and exports with the settings the surface was made with. */
    public String settings;

    @Override
    public void handle(WebSocket conn, SimulatorServer server) {
        System.out.println("Simulating Surface...");

        double distanceStep = this.sweepBounds.distStep();
        double radialVelocityStep = this.sweepBounds.radialVelStep();

        // Generate axes
        List<Double> distances = IntStream.range(0, steps(sweepBounds.minDist(), sweepBounds.maxDist(), distanceStep) + 1)
                .mapToDouble(i -> sweepBounds.minDist() + (i * distanceStep))
                .map(x -> Math.round(x * 100.0) / 100.0)
                .boxed().toList();

        List<Double> radialVels = IntStream.range(0, steps(sweepBounds.minRadialVel(), sweepBounds.maxRadialVel(), radialVelocityStep) + 1)
                .mapToDouble(i -> sweepBounds.minRadialVel() + (i * radialVelocityStep))
                .map(rv -> Math.round(rv * 100.0) / 100.0)
                .boxed().toList();

        // The centre of every grid cell: the points furthest from the data the polynomials are fitted on.
        // They are never fitted on; the frontend uses them to measure the fit's error where the robot uses it.
        List<Double> centerDistances = midpoints(distances);
        List<Double> centerRadialVels = midpoints(radialVels);

        Progress progress = new Progress(conn, server,
                distances.size() * radialVels.size() + centerDistances.size() * centerRadialVels.size());

        SurfacePayload grid = sweep(distances, radialVels, progress);
        SurfacePayload centers = sweep(centerDistances, centerRadialVels, progress);

        System.out.println("Simulation Complete. Success rate: " + progress.successCount.get() + "/" + progress.totalSteps
                + " (grid and cell centres)");

        server.sendPacket(conn, "surfaceResults", grid.with(centers, this.settings));
    }

    /** Whole steps that fit in the range; the small extra keeps rounding from dropping the last one. */
    private static int steps(double min, double max, double step) {
        return (int) ((max - min) / step + 1e-9);
    }

    private static List<Double> midpoints(List<Double> axis) {
        return IntStream.range(0, axis.size() - 1)
                .mapToDouble(i -> Math.round((axis.get(i) + axis.get(i + 1)) / 2 * 1000.0) / 1000.0)
                .boxed().toList();
    }

    /** Solves every (distance, radial velocity) pair; points with no shot are null. */
    private SurfacePayload sweep(List<Double> distances, List<Double> radialVels, Progress progress) {
        int numRadialVels = radialVels.size();
        int numDistances = distances.size();

        Double[][] angleData = new Double[numDistances][numRadialVels];
        Double[][] velocityData = new Double[numDistances][numRadialVels];
        Double[][] flightTimeData = new Double[numDistances][numRadialVels];

        Double[][] angTolPosData = new Double[numDistances][numRadialVels];
        Double[][] angTolNegData = new Double[numDistances][numRadialVels];
        Double[][] velTolPosData = new Double[numDistances][numRadialVels];
        Double[][] velTolNegData = new Double[numDistances][numRadialVels];
        Double[][] ellipseAngleData = new Double[numDistances][numRadialVels];

        IntStream.range(0, numDistances * numRadialVels).parallel().forEach(step -> {
            int dIdx = step / numRadialVels;
            int rIdx = step % numRadialVels;

            double x = distances.get(dIdx);
            double radialVelocity = radialVels.get(rIdx);
            Translation2d initialPos = new Translation2d(-x, this.origin.initialY());

            calculatePoint(initialPos, radialVelocity,
                    angleData, velocityData, flightTimeData,
                    angTolPosData, angTolNegData, velTolPosData, velTolNegData, ellipseAngleData,
                    dIdx, rIdx, progress.successCount);

            progress.stepDone();
        });

        return new SurfacePayload(
                distances, radialVels,
                toLists(angleData), toLists(velocityData), toLists(flightTimeData),
                toLists(angTolPosData), toLists(angTolNegData),
                toLists(velTolPosData), toLists(velTolNegData),
                toLists(ellipseAngleData),
                null, null
        );
    }

    private static List<List<Double>> toLists(Double[][] data) {
        return Arrays.stream(data).map(Arrays::asList).collect(Collectors.toList());
    }

    /** Streams "progress" packets (percent done and ETA) across both sweeps. */
    private static class Progress {
        private final WebSocket conn;
        private final SimulatorServer server;
        private final int totalSteps;
        private final long startTimeMs = System.currentTimeMillis();
        private final AtomicInteger currentStep = new AtomicInteger(0);
        private final AtomicInteger lastReportedProgress = new AtomicInteger(-1);
        private final AtomicInteger successCount = new AtomicInteger(0);

        Progress(WebSocket conn, SimulatorServer server, int totalSteps) {
            this.conn = conn;
            this.server = server;
            this.totalSteps = totalSteps;
        }

        void stepDone() {
            int completed = currentStep.incrementAndGet();
            int progress = (int) (((double) completed / totalSteps) * 100);

            if (progress > lastReportedProgress.get()) {
                synchronized (lastReportedProgress) {
                    if (progress > lastReportedProgress.get()) {
                        lastReportedProgress.set(progress);
                        long elapsedTimeMs = System.currentTimeMillis() - startTimeMs;
                        long estimatedTotalTimeMs = (long) (((double) elapsedTimeMs / completed) * totalSteps);
                        long eta = Math.max(0, estimatedTotalTimeMs - elapsedTimeMs);
                        server.sendPacket(conn, "progress", new ProgressPayload(progress, eta));
                    }
                }
            }
        }
    }

    private void calculatePoint(Translation2d initialPos, double radialVelocity,
                                Double[][] angleData, Double[][] velocityData, Double[][] flightTimeData,
                                Double[][] angTolPosData, Double[][] angTolNegData,
                                Double[][] velTolPosData, Double[][] velTolNegData, Double[][] ellipseAngleData,
                                int dIdx, int rIdx, AtomicInteger successCount) {
        Chooser chooser = SimulationType.valueOf(this.simulationType).create(
                new ShooterState(initialPos, radialVelocity),
                this.target,
                this.physicalValues,
                this.cost,
                this.obstacles,
                this.resolutionMode
        );

        Trajectory best = chooser.getBestTrajectory();
        if (best != null) {
            angleData[dIdx][rIdx] = Math.round(best.getInitialShootingVelocity().getAngle().getDegrees() * 1000.0) / 1000.0;
            velocityData[dIdx][rIdx] = Math.round(best.getInitialShootingVelocity().getNorm() * 1000.0) / 1000.0;
            flightTimeData[dIdx][rIdx] = Math.round(best.getHitSample().getTime() * 1000.0) / 1000.0;

            Tolerance tol = best.getTolerance();
            if (tol != null) {
                velTolPosData[dIdx][rIdx] = Math.round(tol.getVelocityPositive() * 1000.0) / 1000.0;
                velTolNegData[dIdx][rIdx] = Math.round(tol.getVelocityNegative() * 1000.0) / 1000.0;
                angTolPosData[dIdx][rIdx] = Math.round(tol.getAnglePositive() * 1000.0) / 1000.0;
                angTolNegData[dIdx][rIdx] = Math.round(tol.getAngleNegative() * 1000.0) / 1000.0;
                ellipseAngleData[dIdx][rIdx] = Math.round(tol.getEllipseAngle() * 1000.0) / 1000.0;
            }

            successCount.incrementAndGet();
        }
    }

    public record SurfacePayload(
            List<Double> distances, List<Double> radialVels,
            List<List<Double>> angleMatrix, List<List<Double>> velocityMatrix, List<List<Double>> flightTimeMatrix,
            List<List<Double>> toleranceAnglePositiveMatrix, List<List<Double>> toleranceAngleNegativeMatrix,
            List<List<Double>> toleranceVelPositiveMatrix, List<List<Double>> toleranceVelNegativeMatrix,
            List<List<Double>> toleranceEllipseAngleMatrix,
            // The same, solved at the centre of every grid cell (null inside cellCenters itself)
            SurfacePayload cellCenters,
            String settings
    ) {
        SurfacePayload with(SurfacePayload centers, String settings) {
            return new SurfacePayload(distances, radialVels, angleMatrix, velocityMatrix, flightTimeMatrix,
                    toleranceAnglePositiveMatrix, toleranceAngleNegativeMatrix,
                    toleranceVelPositiveMatrix, toleranceVelNegativeMatrix, toleranceEllipseAngleMatrix, centers, settings);
        }
    }

    public record SweepBounds(double minDist, double maxDist, double distStep, double minRadialVel, double maxRadialVel, double radialVelStep) {}

    public record ProgressPayload(int progress, long eta) {}
}