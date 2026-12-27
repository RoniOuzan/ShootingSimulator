package com.shooting_simulator.json;

import com.shooting_simulator.SimulatorServer;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.util.json.JsonUtil;
import org.java_websocket.WebSocket;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.util.List;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Runs a surface sweep from the exact JSON the frontend's Surface tab sends (SurfaceSweepView
 * spreads the whole sharedConfig, so the shooter height arrives as origin.initialY), and checks
 * every grid point against the simulator run directly with the same settings.
 */
class SurfacePacketTest {

    /** Same shape as SurfaceSweepView.handleCalculate: ...sharedConfig, physicalValues, sweepBounds. */
    private static final String FRONTEND_REQUEST = """
            {
              "simulationType": "CENTER",
              "origin": { "initialY": %s, "radialVelocity": 0 },
              "target": { "center": { "x": 0, "y": %s }, "minHitAngle": -90, "maxHitAngle": -10, "axis": "HORIZONTAL", "radius": %s },
              "aerodynamics": { "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL" },
              "hardware": { "minAngle": 50, "maxAngle": 90, "minVel": 6, "maxVel": 12, "angleRobustness": 0.01,
                            "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1 },
              "cost": { "preset": "BALANCED", "robustnessWeight": 1.0, "initialVelocityWeight": 0.05, "impactVelocityWeight": 0.1,
                        "timeOfFlightWeight": 0.5, "entryAngleWeight": 0.2, "targetImpactAngle": -50 },
              "obstacles": [],
              "resolutionMode": "FAST",
              "settings": "the settings it was made with",
              "physicalValues": { "minAngle": 50, "maxAngle": 90, "minVel": 6, "maxVel": 12, "angleRobustness": 0.01,
                                  "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1,
                                  "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL" },
              "sweepBounds": { "minDist": 2, "maxDist": 6, "distStep": 2, "minRadialVel": -2, "maxRadialVel": 2, "radialVelStep": 2 }
            }
            """.formatted(SHOOTER_HEIGHT, TARGET_HEIGHT, TARGET_RADIUS);

    @Test
    void sweepUsesTheShooterHeightFromTheConfig() {
        SurfacePacket packet = JsonUtil.fromJson(FRONTEND_REQUEST, SurfacePacket.class);
        CapturingServer server = new CapturingServer();
        packet.handle(null, server);

        SurfacePacket.SurfacePayload result = server.result;
        assertNotNull(result, "the sweep must send surfaceResults");
        assertEquals(List.of(2.0, 4.0, 6.0), result.distances());
        assertEquals(List.of(-2.0, 0.0, 2.0), result.radialVels());
        assertEquals("the settings it was made with", result.settings(), "the frontend exports with the settings it gets back");
        assertMatchesSimulator(result);

        // The centre of every grid cell, solved the same way: the frontend measures the fit's error there
        SurfacePacket.SurfacePayload centers = result.cellCenters();
        assertNotNull(centers, "the sweep must also solve the cell centres");
        assertEquals(List.of(3.0, 5.0), centers.distances());
        assertEquals(List.of(-1.0, 1.0), centers.radialVels());
        assertNull(centers.cellCenters());
        assertMatchesSimulator(centers);
    }

    /** 1 + 25 * 0.2 is just over 6 and 0.6 / 0.2 just under 3: rounding must not drop the last point of a range. */
    @Test
    void sweepsReachTheEndOfTheirRange() {
        String request = FRONTEND_REQUEST.replaceAll("\"sweepBounds\": \\{[^}]*}",
                "\"sweepBounds\": { \"minDist\": 1, \"maxDist\": 6, \"distStep\": 0.2, \"minRadialVel\": 0, \"maxRadialVel\": 0.6, \"radialVelStep\": 0.2 }");
        CapturingServer server = new CapturingServer();

        JsonUtil.fromJson(request, SurfacePacket.class).handle(null, server);
        assertEquals(26, server.result.distances().size());
        assertEquals(6.0, server.result.distances().get(25));
        assertEquals(List.of(0.0, 0.2, 0.4, 0.6), server.result.radialVels());

        JsonUtil.fromJson(request, SweepPacket.class).handle(null, server);
        assertEquals(26, server.sweepResult.data().size());
        assertEquals(6.0, server.sweepResult.data().get(25).distanceX());
        assertEquals("the settings it was made with", server.sweepResult.settings());
    }

    private static void assertMatchesSimulator(SurfacePacket.SurfacePayload result) {
        for (int i = 0; i < result.distances().size(); i++) {
            for (int j = 0; j < result.radialVels().size(); j++) {
                double d = result.distances().get(i), vr = result.radialVels().get(j);
                Trajectory expected = SimulationType.CENTER
                        .create(shooterAt(d, vr), target(), defaultBall(), balancedCost(), List.of(), "FAST")
                        .getBestTrajectory();

                String at = " at d=" + d + ", vr=" + vr + " (shooter height " + SHOOTER_HEIGHT + " m)";
                assertEquals(expected.getInitialShootingVelocity().getAngle().getDegrees(), result.angleMatrix().get(i).get(j), 0.001, "pitch" + at);
                assertEquals(expected.getInitialShootingVelocity().getNorm(), result.velocityMatrix().get(i).get(j), 0.001, "speed" + at);
                assertEquals(expected.getHitSample().getTime(), result.flightTimeMatrix().get(i).get(j), 0.001, "flight time" + at);
            }
        }
    }

    /** Captures the reply instead of sending it over a socket. Never started, so it opens no port. */
    private static class CapturingServer extends SimulatorServer {
        SurfacePacket.SurfacePayload result;
        SweepPacket.SweepPayload sweepResult;

        CapturingServer() {
            super(new InetSocketAddress("localhost", 0));
        }

        @Override
        public void sendPacket(WebSocket conn, String type, Object dataPayload) {
            if (type.equals("surfaceResults")) {
                result = (SurfacePacket.SurfacePayload) dataPayload;
            } else if (type.equals("sweepResults")) {
                sweepResult = (SweepPacket.SweepPayload) dataPayload;
            }
        }
    }
}
