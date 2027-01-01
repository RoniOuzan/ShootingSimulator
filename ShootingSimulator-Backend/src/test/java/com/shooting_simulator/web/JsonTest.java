package com.shooting_simulator.web;

import com.google.gson.JsonParser;
import com.shooting_simulator.PacketHandler;
import com.shooting_simulator.json.DataPacket;
import com.shooting_simulator.util.json.JsonUtil;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** The browser reads requests and writes replies with {@link Json}, the PC with Gson: every packet must come out the same. */
class JsonTest {

    private static final String REQUEST = """
            {
              "initialX": -3, "shotCount": 20, "seed": 1234567890123456789, "simulationType": "OPTIMAL", "notOurs": [1, {"a": null}],
              "origin": { "initialY": 0.5, "radialVelocity": -1.5e0 },
              "target": { "center": { "x": 0, "y": 2 }, "minHitAngle": -90, "maxHitAngle": -10, "axis": "%s", "radius": 0.3 },
              "physicalValues": { "minAngle": 50, "maxAngle": 90, "minVel": 6, "maxVel": 12, "angleRobustness": 0.01,
                "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1, "mass": 0.22, "radius": 0.075,
                "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL",
                "rapidFire": { "ballsPerSecond": 14, "flywheel": { "motor": "NEO_VORTEX", "motors": 2, "gearRatio": 1.5,
                  "wheelRadius": 0.0508, "inertia": 0.004, "supplyLimit": 40, "statorLimit": 80, "recovery": 0.08, "efficiency": 0.6 } } },
              "cost": { "preset": "BALANCED", "robustnessWeight": 1.0, "initialVelocityWeight": 0.05, "impactVelocityWeight": 0.1,
                "timeOfFlightWeight": 0.5, "entryAngleWeight": 0.2, "targetImpactAngle": -50 },
              "shooters": [{ "every": 2, "origin": { "initialY": 0.5, "radialVelocity": 0 },
                "physicalValues": { "minAngle": 60, "maxAngle": 60, "minVel": 6, "maxVel": 9, "angleRobustness": 0.01, "velocityRobustness": 0.002,
                  "angleError": 0.35, "velocityError": 0.1, "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL",
                  "rapidFire": { "ballsPerSecond": 14, "flywheel": { "motor": "NEO", "motors": 1, "gearRatio": 1,
                    "wheelRadius": 0.0508, "inertia": 0.004, "supplyLimit": 40, "statorLimit": 80, "recovery": 0.2, "efficiency": 0.6 } } } }],
              "sweepBounds": { "minDist": 2, "maxDist": 4, "distStep": 1, "minRadialVel": 0, "maxRadialVel": 1, "radialVelStep": 1 },
              "obstacles": [
                { "type": "CIRCLE", "id": "a", "name": "lip", "center": { "x": -0.45, "y": 2.15 }, "radius": 0.08 },
                { "type": "POLYGON", "id": "b", "name": "wall", "vertices": [{ "x": -1.6, "y": 0 }, { "x": -1.4, "y": 0 }, { "x": -1.5, "y": 1 }] }],
              "resolutionMode": "FAST", "settings": "{\\"quote\\": \\"\\\\n \\u05d0 \\/\\"}\\n\\t",
              "mechanism": { "pitchAtZero": 90, "pitchPerHoodDegree": -1 }, "floorHeight": 0.075, "targetHeight": 2,
              "fitDrag": true, "fitLift": false, "fitHood": true, "fitWheelSpeed": true, "leaveOut": true,
              "shots": [
                { "distance": 1.5, "radialVelocity": 0, "hood": 18, "wheelSpeed": 10.72, "miss": 0.05, "landingHeight": 2 },
                { "distance": 1.5, "radialVelocity": 0, "hood": 24, "wheelSpeed": 10.17, "miss": 0.22, "landingHeight": 2 },
                { "distance": 2.5, "radialVelocity": 0, "hood": 22, "wheelSpeed": 11.44, "miss": -0.19, "landingHeight": 2 },
                { "distance": 2.5, "radialVelocity": 0, "hood": 28, "wheelSpeed": 11.22, "miss": 0.26, "landingHeight": 2 },
                { "distance": 3.5, "radialVelocity": 0, "hood": 26, "wheelSpeed": 12.47, "miss": -0.16, "landingHeight": 2 },
                { "distance": 3.5, "radialVelocity": 0, "hood": 32, "wheelSpeed": 11.77, "miss": -0.05, "landingHeight": 2 },
                { "distance": 4.5, "radialVelocity": 0, "hood": 30, "wheelSpeed": 13.67, "miss": 0.18, "landingHeight": 2 },
                { "distance": 4.5, "radialVelocity": 0, "hood": 36, "wheelSpeed": 12.71, "miss": -0.03, "landingHeight": 2 },
                { "distance": 2.5, "radialVelocity": -1.5, "hood": 17, "wheelSpeed": 10.49, "miss": 0.03, "landingHeight": 2 },
                { "distance": 2.5, "radialVelocity": 1.5, "hood": 21, "wheelSpeed": 15.35, "miss": -0.17, "landingHeight": 2 },
                { "distance": 3.5, "radialVelocity": -1.5, "hood": 25, "wheelSpeed": 11.15, "miss": 0.12, "landingHeight": 2 },
                { "distance": 3.5, "radialVelocity": 2.5, "hood": 29, "wheelSpeed": 16.58, "miss": -0.1, "landingHeight": 2 }]
            }""";

    @ParameterizedTest
    @CsvSource({"calculate, HORIZONTAL", "optimal, HORIZONTAL", "quickShot, HORIZONTAL", "sweep, HORIZONTAL", "surface, HORIZONTAL",
            "shotTest, HORIZONTAL", "shotTest, VERTICAL", "calibrate, HORIZONTAL", "compare, HORIZONTAL"})
    void everyPacketIsTheSameAsWithGson(String type, String axis) {
        String request = REQUEST.formatted(axis);
        Class<? extends DataPacket> packetType = PacketHandler.packetType(type);

        DataPacket ours = Json.convert(Json.parse(request), packetType);
        DataPacket gsons = JsonUtil.fromJson(request, packetType);
        assertEquals(JsonUtil.toJson(gsons), JsonUtil.toJson(ours), "the request");

        List<Object> replies = replies(ours);
        List<Object> expected = replies(gsons);
        assertEquals(1, replies.size());
        String written = Json.write(replies.get(0));
        assertEquals(JsonParser.parseString(JsonUtil.toJson(expected.get(0))), JsonParser.parseString(written), "the reply");
        assertTrue(written.length() > 100, "a real answer, not an error: " + written);
    }

    /** The only reply with a list of numbers for every rate of fire, and the wheel around every ball. */
    @Test
    void rapidFireIsTheSameAsWithGson() {
        String request = REQUEST.formatted("HORIZONTAL").replaceFirst("\\{", "{ \"isRapid\": true,");
        DataPacket ours = Json.convert(Json.parse(request), PacketHandler.packetType("shotTest"));
        DataPacket gsons = JsonUtil.fromJson(request, PacketHandler.packetType("shotTest"));
        assertEquals(JsonUtil.toJson(gsons), JsonUtil.toJson(ours), "the request");

        String written = Json.write(replies(ours).get(0));
        assertTrue(written.contains("byRate"), written);
        assertEquals(JsonParser.parseString(JsonUtil.toJson(replies(gsons).get(0))), JsonParser.parseString(written), "the reply");
    }

    private static List<Object> replies(DataPacket packet) {
        List<Object> replies = new ArrayList<>();
        packet.handle((type, payload) -> {
            if (!type.equals("progress")) replies.add(payload); // How long it took differs
        });
        return replies;
    }

    @Test
    void refusesBrokenText() {
        for (String broken : new String[]{"", "{", "{\"a\" 1}", "[1, 2", "\"open", "\"\\", "{} x", "[1,]"}) {
            assertThrows(IllegalArgumentException.class, () -> Json.parse(broken), broken);
        }
        assertEquals(Map.of(), Json.parse(" { } "));
    }
}
