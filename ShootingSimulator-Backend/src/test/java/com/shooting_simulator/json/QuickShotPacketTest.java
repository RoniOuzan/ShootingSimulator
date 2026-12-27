package com.shooting_simulator.json;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.shooting_simulator.PacketHandler;
import com.shooting_simulator.util.json.JsonUtil;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/** While a slider moves the Live simulator and Optimal tabs only ask for the best shot. It must be the one their charts are drawn for. */
class QuickShotPacketTest {

    private static JsonObject reply(String type, String mode, double distance, double radialVelocity, String axis, boolean obstacle) {
        String request = """
                {
                  "initialX": %s, "simulationType": "%s", "settings": "echo me", "resolutionMode": "BALANCED",
                  "origin": { "initialY": %s, "radialVelocity": %s },
                  "target": { "center": { "x": 0, "y": %s }, "minHitAngle": -90, "maxHitAngle": %s, "axis": "%s", "radius": %s },
                  "physicalValues": { "minAngle": %s, "maxAngle": 90, "minVel": 6, "maxVel": 12, "angleRobustness": 0.01,
                    "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1,
                    "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL" },
                  "cost": { "preset": "BALANCED", "robustnessWeight": 1.0, "initialVelocityWeight": 0.05, "impactVelocityWeight": 0.1,
                    "timeOfFlightWeight": 0.5, "entryAngleWeight": 0.2, "targetImpactAngle": -50 },
                  "obstacles": [%s]
                }""".formatted(-distance, mode, SHOOTER_HEIGHT, radialVelocity, TARGET_HEIGHT, axis.equals("VERTICAL") ? 60 : -10, axis,
                TARGET_RADIUS, axis.equals("VERTICAL") ? 10 : 50, obstacle ? """
                        { "type": "CIRCLE", "id": "lip", "name": "lip", "center": { "x": -0.45, "y": 2.15 }, "radius": 0.08 }""" : "");
        JsonObject[] reply = new JsonObject[1];
        JsonUtil.fromJson(request, PacketHandler.packetType(type))
                .handle((replyType, payload) -> reply[0] = JsonUtil.toJsonObject(payload));
        assertEquals("echo me", reply[0].get("settings").getAsString());
        return reply[0];
    }

    @ParameterizedTest(name = "{0} at {2} m, {3} m/s, {4}, obstacle {5}")
    @CsvSource({
            "CENTER, calculate, 2, 0, HORIZONTAL, false", "CENTER, calculate, 5, 1.5, HORIZONTAL, false",
            "CENTER, calculate, 3, 0, HORIZONTAL, true", "CENTER, calculate, 5, 0, VERTICAL, false", "CENTER, calculate, 30, 0, HORIZONTAL, false",
            "OPTIMAL, optimal, 2, 0, HORIZONTAL, false", "OPTIMAL, optimal, 5, 1.5, HORIZONTAL, false",
            "OPTIMAL, optimal, 3, 0, HORIZONTAL, true", "OPTIMAL, optimal, 5, 0, VERTICAL, false", "OPTIMAL, optimal, 30, 0, HORIZONTAL, false"})
    void isTheShotTheChartsAreDrawnFor(String mode, String type, double distance, double radialVelocity, String axis, boolean obstacle) {
        JsonElement quick = reply("quickShot", mode, distance, radialVelocity, axis, obstacle).get("best");
        JsonElement charts = reply(type, mode, distance, radialVelocity, axis, obstacle).get("bestTrajectory");

        assertEquals(distance == 30, quick == null || quick.isJsonNull(), "only 30 m is out of reach");
        if (distance == 30) {
            assertTrue(charts == null || charts.isJsonNull());
            return;
        }
        for (String part : new String[]{"initialShootingVelocity", "hitSample", "tolerance", "hitChance"}) {
            assertNotNull(quick.getAsJsonObject().get(part), part);
            assertEquals(charts.getAsJsonObject().get(part), quick.getAsJsonObject().get(part), part);
        }
    }
}
