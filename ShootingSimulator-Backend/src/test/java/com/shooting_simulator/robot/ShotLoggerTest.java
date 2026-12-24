package com.shooting_simulator.robot;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Runs the exported ShotLogger on a made-up robot ({@link FakeFlywheel}) and compares its log with what was fired. */
class ShotLoggerTest {

    @TempDir
    File folder;

    private ShotLogger logger;

    private FakeFlywheel robot(long seed) {
        if (this.logger != null) this.logger.close();
        this.logger = new ShotLogger(this.folder);
        return new FakeFlywheel(this.logger, seed);
    }

    @AfterEach
    void close() {
        if (this.logger != null) this.logger.close();
    }

    /** Every shot is logged once, with the wheel speed from before the ball and where the robot was when it left. */
    private static void assertLogged(FakeFlywheel robot, double wheelError) {
        assertEquals(robot.fired.size(), robot.logged.size(), "number of shots");
        for (int i = 0; i < robot.fired.size(); i++) {
            FakeFlywheel.Fired fired = robot.fired.get(i);
            ShotLogger.Shot shot = robot.logged.get(i);
            assertEquals(i + 1, shot.number());
            assertEquals(fired.wheelSpeed(), shot.wheelSurfaceSpeed(), fired.wheelSpeed() * wheelError, "wheel speed of shot " + (i + 1));
            assertEquals(fired.radialVelocity(), shot.radialVelocity(), 1e-9, "driving speed of shot " + (i + 1));
            // Known to within the ball's time on the wheel and one loop
            assertEquals(fired.distance(), shot.distance(), 0.01 + Math.abs(fired.radialVelocity()) * 0.04, "distance of shot " + (i + 1));
        }
    }

    @ParameterizedTest
    @CsvSource({"0.05, 0", "0.08, 0", "0.15, 0", "0.3, 0", "0.05, 2", "0.08, 2", "0.08, -2.5", "0.15, 2.5", "0.15, -2"})
    void logsEveryShot(double drop, double radialVelocity) {
        for (int seed = 0; seed < 20; seed++) {
            FakeFlywheel robot = robot(seed);
            robot.drop = drop;
            for (int i = 0; i < 10; i++) {
                robot.drive(8, 0);
                robot.spinUp(8 + i);
                robot.hood = 20 + i;
                robot.drive(6 + radialVelocity * 0.5, radialVelocity);
                robot.run(0.5);
                robot.fire();
                robot.run(0.6);
                assertEquals(robot.hood, robot.logged.get(robot.logged.size() - 1).hoodDegrees(), 1e-9);
            }
            assertLogged(robot, 0.01);
        }
    }

    /** Six balls a second: the wheel never gets all its speed back in between. */
    @Test
    void tellsQuickShotsApart() {
        for (int seed = 0; seed < 50; seed++) {
            FakeFlywheel robot = robot(seed);
            robot.maxAcceleration = 30;
            robot.spinUp(14);
            for (int i = 0; i < 12; i++) {
                robot.fire();
                robot.run(0.14);
            }
            assertLogged(robot, 0.025);
        }
    }

    @ParameterizedTest
    @ValueSource(doubles = {1, 3, 8, 30})
    void changingTheWheelSpeedIsNotAShot(double gain) {
        for (int seed = 0; seed < 20; seed++) {
            FakeFlywheel robot = robot(seed);
            robot.gain = gain;
            for (double setpoint : new double[]{14, 9, 12, 11, 6, 13, 4, 0, 10, 3}) robot.spinUp(setpoint);

            // Driving closer and back: the setpoint moves all the time and the wheel follows it
            for (int i = 0; i < 1000; i++) {
                robot.setpoint = 11 + 3 * Math.sin(i * 0.02 * 1.5);
                robot.run(0.02);
            }
            robot.setpoint = 0;
            robot.run(3);
            assertEquals(List.of(), robot.logged);
        }
    }

    @Test
    void aSensorLogsShotsThatHardlySlowTheWheel() {
        for (int seed = 0; seed < 20; seed++) {
            FakeFlywheel robot = robot(seed);
            robot.hasSensor = true;
            for (double drop : new double[]{0.01, 0.03, 0.1, 0.25}) {
                robot.drop = drop;
                robot.drive(5, 1.5);
                robot.spinUp(12);
                robot.fire();
                robot.run(0.5);
            }
            assertLogged(robot, 0.015);
        }
    }

    @Test
    void writesAFileTheAppCanRead() throws IOException {
        FakeFlywheel robot = robot(1);
        robot.spinUp(12);
        assertEquals(0, this.folder.list().length, "no file before the first shot");
        robot.fire();
        robot.run(1);
        robot.drive(5, -1);
        robot.fire();
        robot.run(1);
        this.logger.close();

        File[] files = this.folder.listFiles();
        assertEquals(1, files.length);
        assertTrue(files[0].getName().matches("shots-\\d{4}-\\d\\d-\\d\\d_\\d\\d-\\d\\d-\\d\\d\\.csv"), files[0].getName());

        List<String> lines = Files.readAllLines(files[0].toPath());
        assertEquals("shot,time,distance_m,radial_velocity_mps,hood_deg,wheel_speed_mps,miss_cm", lines.get(0));
        assertEquals(3, lines.size());
        for (int i = 0; i < 2; i++) {
            String[] cells = lines.get(i + 1).split(",", -1);
            ShotLogger.Shot shot = robot.logged.get(i);
            assertEquals(7, cells.length);
            assertEquals(String.valueOf(i + 1), cells[0]);
            assertEquals(shot.distance(), Double.parseDouble(cells[2]), 0.006);
            assertEquals(shot.radialVelocity(), Double.parseDouble(cells[3]), 0.006);
            assertEquals(shot.hoodDegrees(), Double.parseDouble(cells[4]), 0.006);
            assertEquals(shot.wheelSurfaceSpeed(), Double.parseDouble(cells[5]), 0.006);
            assertEquals("", cells[6]);
        }
    }

    @Test
    void aFolderThatCannotBeWrittenDoesNotStopTheRobot() throws IOException {
        File notAFolder = new File(this.folder, "file");
        Files.writeString(notAFolder.toPath(), "");
        this.logger = new ShotLogger(notAFolder);
        FakeFlywheel robot = new FakeFlywheel(this.logger, 1);
        robot.spinUp(12);
        robot.fire();
        robot.run(1);
        assertLogged(robot, 0.01);
    }
}
