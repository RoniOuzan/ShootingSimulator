package com.shooting_simulator.json;

import com.shooting_simulator.simulation.ShotTest;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.rapidfire.Burst;
import com.shooting_simulator.simulation.rapidfire.Flywheel;
import com.shooting_simulator.simulation.rapidfire.Motor;
import com.shooting_simulator.util.json.JsonUtil;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;
import java.util.Objects;

import static com.shooting_simulator.TestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

/** Runs the Shot test tab's request, and checks the fired shots against the best shots and the chance to score. */
class ShotTestPacketTest {

    private static final String LIP = """
            { "type": "CIRCLE", "id": "lip", "name": "lip", "center": { "x": -0.45, "y": 2.15 }, "radius": 0.08 }""";

    /** Same shape as ShotTestView's request: ...sharedConfig, physicalValues, and the shots to fire. */
    private static ShotTestPacket request(double distance, int shotCount, long seed, String axis, String obstacles, double maxVel) {
        String hardware = """
                "minAngle": 50, "maxAngle": 90, "minVel": 6, "maxVel": %s, "angleRobustness": 0.01,
                "velocityRobustness": 0.002, "angleError": 0.35, "velocityError": 0.1""".formatted(maxVel);
        String aerodynamics = """
                "mass": 0.22, "radius": 0.075, "dragCoeff": 0.5, "spinRPSPerMS": 1, "shape": "BALL\"""";
        return JsonUtil.fromJson("""
                {
                  "initialX": %s, "shotCount": %s, "seed": %s,
                  "origin": { "initialY": %s, "radialVelocity": 0 },
                  "target": { "center": { "x": 0, "y": %s }, "minHitAngle": -90, "maxHitAngle": -10, "axis": "%s", "radius": %s },
                  "aerodynamics": { %s }, "hardware": { %s }, "physicalValues": { %s, %s },
                  "settings": "echo me",
                  "cost": { "preset": "BALANCED", "robustnessWeight": 1.0, "initialVelocityWeight": 0.05, "impactVelocityWeight": 0.1,
                            "timeOfFlightWeight": 0.5, "entryAngleWeight": 0.2, "targetImpactAngle": -50 },
                  "obstacles": [%s],
                  "resolutionMode": "FAST"
                }
                """.formatted(-distance, shotCount, seed, SHOOTER_HEIGHT, TARGET_HEIGHT, axis, TARGET_RADIUS,
                aerodynamics, hardware, hardware, aerodynamics, obstacles), ShotTestPacket.class);
    }

    private static ShotTestPacket.ShotTestPayload run(ShotTestPacket packet) {
        CapturedReplies replies = new CapturedReplies();
        packet.handle(replies);
        assertNotNull(replies.result, "must send shotTestResults");
        return replies.result;
    }

    @ParameterizedTest(name = "{0} m, {1}, obstacle {2}")
    @CsvSource({"6, HORIZONTAL, false", "7, HORIZONTAL, false", "1.5, HORIZONTAL, true", "5, VERTICAL, false"})
    void theShareThatMissesIsTheChanceToMiss(double distance, String axis, boolean obstacle) {
        int count = 4000;
        ShotTestPacket.ShotTestPayload result = run(request(distance, count, 1, axis, obstacle ? LIP : "", 12));

        assertEquals(count, result.shotCount());
        assertEquals("echo me", result.settings());
        assertEquals(List.of(SimulationType.CENTER, SimulationType.OPTIMAL), result.modes().stream().map(ShotTestPacket.ModeResult::type).toList());
        for (ShotTestPacket.ModeResult mode : result.modes()) {
            assertEquals(count, mode.shots().size());
            assertEquals(mode.missed(), mode.shots().stream().filter(shot -> !shot.scored()).count());

            // 4 standard deviations of a random count, plus the half shot it can't be closer than
            double miss = 1 - mode.hitChance();
            double spread = 4 * Math.sqrt(count * miss * (1 - miss)) + 1;
            assertEquals(miss * count, mode.missed(), spread, mode.type() + " missed");
        }
    }

    @Test
    void firesTheBestShotOfEachMode() {
        for (ShotTestPacket.ModeResult mode : run(request(4, 10, 1, "HORIZONTAL", "", 12)).modes()) {
            Trajectory best = mode.type().create(shooterAt(4, 0), target(), defaultBall(), balancedCost(), List.of(), "FAST").getBestTrajectory();
            assertEquals(best.getInitialShootingVelocity().getAngle().getDegrees(), mode.pitch(), 1e-9);
            assertEquals(best.getInitialShootingVelocity().getNorm(), mode.speed(), 1e-9);
        }
    }

    @Test
    void pathsRunFromTheShooterToWhereTheShotEnds() {
        boolean sawBlocked = false;
        for (ShotTestPacket.ModeResult mode : run(request(1.5, 500, 3, "HORIZONTAL", LIP, 12)).modes()) {
            for (ShotTest.Shot shot : mode.shots()) {
                double[] path = shot.path();
                double endX = path[path.length - 2], endY = path[path.length - 1];
                assertEquals(-1.5, path[0], 1e-9);
                assertEquals(SHOOTER_HEIGHT, path[1], 1e-9);
                // One point every period, then the end
                assertEquals(Math.ceil(shot.endTime() / ShotTest.PATH_PERIOD - 1e-6) + 1, path.length / 2.0, 1, "points for " + shot.endTime() + " s");

                if (shot.scored()) {
                    assertTrue(Math.abs(shot.landing()) <= TARGET_RADIUS, "scored " + shot.landing() + " m from the center");
                    assertEquals(TARGET_HEIGHT, endY, 0.002, "a scored shot ends in the target");
                    assertEquals(shot.landing(), endX, 0.002);
                    assertEquals(shot.landingTime(), shot.endTime(), 1e-9);
                } else if (shot.landing() == null) {
                    sawBlocked = true;
                    assertTrue(Math.hypot(endX + 0.45, endY - 2.15) < 0.08 + 0.2, "stopped by the obstacle, at " + endX + ", " + endY);
                }
            }
        }
        assertTrue(sawBlocked, "this case must have shots that hit the obstacle");
    }

    @Test
    void theSameSeedFiresTheSameShots() {
        List<Double> first = landings(5), again = landings(5), other = landings(6);
        assertEquals(first, again);
        assertNotEquals(first, other);
    }

    private static List<Double> landings(long seed) {
        return run(request(4, 50, seed, "HORIZONTAL", "", 12)).modes().stream()
                .flatMap(mode -> mode.shots().stream()).map(ShotTest.Shot::landing).filter(Objects::nonNull).toList();
    }

    @Test
    void repliesWithNoShotsWhenTheTargetIsOutOfReach() {
        for (ShotTestPacket.ModeResult mode : run(request(15, 100, 1, "HORIZONTAL", "", 7)).modes()) {
            assertNull(mode.pitch());
            assertNull(mode.hitChance());
            assertTrue(mode.shots().isEmpty());
        }
    }

    private static ShotTestPacket rapidFire(double distance, long seed, double rate, double supplyLimit) {
        ShotTestPacket packet = request(distance, 7, seed, "HORIZONTAL", "", 12);
        packet.isRapid = true;
        packet.physicalValues.rapidFire = new Burst(rate, 100, new Flywheel(Motor.KRAKEN_X60, 1, 1.2, 0.0508, 0.004, supplyLimit, 60, 0.5, 0.65));
        return packet;
    }

    /** The shots that are fired and the average of many bursts are calculated in different ways. */
    @ParameterizedTest(name = "{1} balls/s with {2} A")
    @CsvSource({"4, 5, 40", "5, 14, 40", "4, 18, 25"})
    void aBurstScoresAsOftenAsItsAverage(double distance, double rate, double supplyLimit) {
        int bursts = 30;
        double[] missed = new double[2], expected = new double[2];
        for (int seed = 0; seed < bursts; seed++) {
            List<ShotTestPacket.ModeResult> modes = run(rapidFire(distance, seed, rate, supplyLimit)).modes();
            for (int i = 0; i < 2; i++) {
                ShotTestPacket.ModeResult mode = modes.get(i);
                assertEquals(100, mode.shots().size());
                assertEquals(100, mode.wheel().balls().size());
                missed[i] += mode.missed();
                expected[i] = 100 * bursts * (1 - mode.wheel().hitChance());
            }
        }
        for (int i = 0; i < 2; i++) {
            double miss = expected[i] / (100 * bursts);
            // Balls of one burst share its unevenness, so a little wider than for shots that know nothing of each other
            assertEquals(expected[i], missed[i], 6 * Math.sqrt(100 * bursts * miss * (1 - miss)) + 2, "mode " + i);
        }
    }

    @Test
    void aWheelThatKeepsUpScoresLikeSingleShots() {
        for (ShotTestPacket.ModeResult mode : run(rapidFire(4, 1, 2, 40)).modes()) {
            assertEquals(mode.hitChance(), mode.wheel().hitChance(), 1e-4);
            assertEquals(mode.speed(), mode.wheel().setpoint(), 1e-9);
            assertTrue(mode.wheel().scoring().low() < mode.speed() && mode.speed() < mode.wheel().scoring().high());
            assertEquals(mode.wheel().hitChance(), mode.wheel().byRate()[1], 1e-9, "the graph at 2 balls/s");
            assertTrue(mode.wheel().byRate()[29] < mode.wheel().byRate()[1]);
        }
    }

    /** Captures the reply instead of sending it over a socket. Never started, so it opens no port. */
    private static class CapturedReplies implements ReplySender {
        ShotTestPacket.ShotTestPayload result;

        @Override
        public void send(String type, Object payload) {
            if (type.equals("shotTestResults")) {
                result = (ShotTestPacket.ShotTestPayload) payload;
            }
        }
    }
}
