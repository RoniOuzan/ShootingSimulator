package com.shooting_simulator.json;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.shooting_simulator.PacketHandler;
import com.shooting_simulator.util.json.JsonUtil;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Every line of the Compare tab must be the shot the other tabs show for that shooter. */
class ComparePacketTest {

    private static final String FIELD = """
            "target": { "center": { "x": 0, "y": 2 }, "minHitAngle": -90, "maxHitAngle": -10, "axis": "HORIZONTAL", "radius": 0.3 },
            "cost": { "preset": "BALANCED", "robustnessWeight": 1.0, "initialVelocityWeight": 0.05, "impactVelocityWeight": 0.1,
              "timeOfFlightWeight": 0.5, "entryAngleWeight": 0.2, "targetImpactAngle": -50 },
            "obstacles": [], "resolutionMode": "FAST", "settings": "echo me",""";

    private static final String USUAL = shooter(0.5, 50, 90, 12, 0.08);
    private static final String FIXED_HOOD = shooter(0.5, 65, 65, 12, 0.08);
    private static final String TALL_AND_WEAK = shooter(1.2, 50, 90, 7, 0.08);
    private static final String SLOW_WHEEL = shooter(0.5, 50, 90, 12, 0.4);

    private static List<JsonArray> lines;
    private static int lastProgress = 0;

    private static String shooter(double height, double minAngle, double maxAngle, double maxVel, double recovery) {
        return """
                "origin": { "initialY": %s, "radialVelocity": 0.5 },
                "physicalValues": { "minAngle": %s, "maxAngle": %s, "minVel": 3, "maxVel": %s, "angleRobustness": 0.01,
                  "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1,
                  "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL",
                  "rapidFire": { "ballsPerSecond": 14, "flywheel": { "motor": "KRAKEN_X60", "motors": 2, "gearRatio": 1.22, "wheelRadius": 0.051,
                    "inertia": 0.0056, "supplyLimit": 60, "statorLimit": 120, "recovery": %s, "efficiency": 0.65 } } }"""
                .formatted(height, minAngle, maxAngle, maxVel, recovery);
    }

    private static JsonObject reply(String type, String request) {
        JsonObject[] reply = new JsonObject[1];
        JsonUtil.fromJson(request, PacketHandler.packetType(type)).handle((replyType, payload) -> {
            JsonObject data = JsonUtil.toJsonObject(payload);
            if (replyType.equals("progress")) lastProgress = data.get("progress").getAsInt();
            else reply[0] = data;
        });
        return reply[0];
    }

    @BeforeAll
    static void compare() {
        JsonObject reply = reply("compare", "{" + FIELD + "\"sweepBounds\": { \"minDist\": 1.5, \"maxDist\": 7.5, \"distStep\": 1.5 }, \"shooters\": [{"
                + String.join("}, {", USUAL, FIXED_HOOD, TALL_AND_WEAK, SLOW_WHEEL) + "}] }");
        assertEquals("echo me", reply.get("settings").getAsString());
        lines = new ArrayList<>();
        reply.getAsJsonArray("shooters").forEach(line -> lines.add(line.getAsJsonArray()));
        assertEquals(4, lines.size());
    }

    @Test
    void everyPointIsThatShootersBestShot() {
        List<String> shooters = List.of(USUAL, FIXED_HOOD, TALL_AND_WEAK, SLOW_WHEEL);
        int outOfReach = 0;
        for (int i = 0; i < shooters.size(); i++) {
            assertEquals(5, lines.get(i).size(), "1.5, 3, 4.5, 6 and 7.5 m");
            for (int k = 0; k < 5; k++) {
                JsonObject point = lines.get(i).get(k).getAsJsonObject();
                double distance = 1.5 + 1.5 * k;
                assertEquals(distance, point.get("distance").getAsDouble(), 1e-9);

                JsonElement best = reply("quickShot", "{" + FIELD + "\"simulationType\": \"OPTIMAL\", \"initialX\": " + -distance + "," + shooters.get(i) + "}").get("best");
                if (best == null || best.isJsonNull()) {
                    assertTrue(isMissing(point, "hitChance") && isMissing(point, "speed"), "no shot from " + distance + " m");
                    outOfReach++;
                    continue;
                }
                JsonObject velocity = best.getAsJsonObject().getAsJsonObject("initialShootingVelocity");
                double x = velocity.get("x").getAsDouble(), y = velocity.get("y").getAsDouble();
                assertEquals(best.getAsJsonObject().get("hitChance").getAsDouble(), point.get("hitChance").getAsDouble(), 1e-9);
                assertEquals(Math.hypot(x, y), point.get("speed").getAsDouble(), 6e-4);
                assertEquals(Math.toDegrees(Math.atan2(y, x)), point.get("pitch").getAsDouble(), 6e-4);
                assertTrue(point.get("highest").getAsDouble() > 2, "it comes down into the target");
            }
        }
        assertTrue(outOfReach > 0, "the weak one can't reach everywhere");
        assertEquals(100, lastProgress);
    }

    @Test
    void aShooterCanBeTriedAtFewerDistances() {
        JsonArray some = reply("compare", "{" + FIELD + "\"sweepBounds\": { \"minDist\": 1.5, \"maxDist\": 7.5, \"distStep\": 1.5 }, \"shooters\": [{ \"every\": 3, "
                + USUAL + "}, { \"every\": 2, " + USUAL + "}] }").getAsJsonArray("shooters");
        assertEquals(List.of(lines.get(0).get(0), lines.get(0).get(3)), some.get(0).getAsJsonArray().asList());
        assertEquals(List.of(lines.get(0).get(0), lines.get(0).get(2), lines.get(0).get(4)), some.get(1).getAsJsonArray().asList());
    }

    /** Geared so strong that the wheel is only just fast enough: fine, until the battery is weak. */
    @Test
    void aWeakBatteryShowsAWheelThatIsGearedTooSlow() {
        String strong = USUAL.replace("\"gearRatio\": 1.22", "\"gearRatio\": 1.6");
        JsonArray shooters = reply("compare", "{" + FIELD + "\"sweepBounds\": { \"minDist\": 2, \"maxDist\": 7, \"distStep\": 5 }, \"shooters\": [{"
                + USUAL + "}, {" + strong + "}] }").getAsJsonArray("shooters");
        JsonObject usualFar = shooters.get(0).getAsJsonArray().get(1).getAsJsonObject(), strongFar = shooters.get(1).getAsJsonArray().get(1).getAsJsonObject();
        JsonObject strongNear = shooters.get(1).getAsJsonArray().get(0).getAsJsonObject();
        assertTrue(strongFar.get("hitChance").getAsDouble() > 0.8, "good with a full battery");
        assertTrue(strongFar.get("weakChance").getAsDouble() < strongFar.get("hitChance").getAsDouble() - 0.3, "far shots need more speed than it has left");
        assertTrue(strongNear.get("weakChance").getAsDouble() > 0.98, "near ones don't");
        assertTrue(usualFar.get("weakChance").getAsDouble() > usualFar.get("hitChance").getAsDouble() - 0.1, "the usual gears are fine");
        assertTrue(usualFar.get("weakChance").getAsDouble() <= usualFar.get("hitChance").getAsDouble() + 1e-9);
    }

    @Test
    void aFasterShotNeedsLongerToSpinUp() {
        double near = lines.get(0).get(0).getAsJsonObject().get("spinUp").getAsDouble(), far = lines.get(0).get(3).getAsJsonObject().get("spinUp").getAsDouble();
        assertTrue(near > 0.1 && far > near && far < 2, near + " s and " + far + " s");
    }

    @Test
    void showsWhatIsWorseAboutAShooter() {
        assertTrue(chance(1, 0) < chance(0, 0) || chance(1, 4) < chance(0, 4), "one angle is not the best one everywhere");
        for (int k = 0; k < 5; k++) {
            assertTrue(chance(1, k) <= chance(0, k) + 0.02, "a fixed hood is never clearly better at distance " + k);
            assertTrue(chance(3, k) <= chance(0, k) + 0.002, "nor a wheel that comes back later at distance " + k);
        }
        assertTrue(chance(3, 2) < chance(0, 2) - 0.02, "14 balls a second need a wheel that is back in time");
        assertEquals(65, lines.get(1).get(1).getAsJsonObject().get("pitch").getAsDouble(), 1e-6);
    }

    /** A shooter that can't reach a place scores nothing from there. */
    private static double chance(int shooter, int point) {
        JsonObject at = lines.get(shooter).get(point).getAsJsonObject();
        return isMissing(at, "hitChance") ? 0 : at.get("hitChance").getAsDouble();
    }

    private static boolean isMissing(JsonObject point, String name) {
        return !point.has(name) || point.get(name).isJsonNull();
    }
}
