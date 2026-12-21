package com.shooting_simulator.json;

import com.shooting_simulator.SimulatorServer;
import com.shooting_simulator.simulation.calibration.CalibrationShot;
import com.shooting_simulator.simulation.calibration.Calibrator;
import com.shooting_simulator.simulation.calibration.Mechanism;
import com.shooting_simulator.simulation.records.PhysicalValues;
import org.java_websocket.WebSocket;

import java.util.List;

/** Fits the wheel efficiency (and, when asked, drag and lift) to real shots. Replies with {@code calibrationResults}. */
public class CalibratePacket implements DataPacket {

    /** {@code initialY} is the shooter's exit height. */
    public OriginParams origin;
    public PhysicalValues physicalValues;
    public Mechanism mechanism;

    /** Height at which each shot's miss was measured (m): the target's height, or the ball's radius for the floor. */
    public double landingHeight;

    public List<CalibrationShot> shots;
    public boolean fitDrag;
    public boolean fitLift;

    @Override
    public void handle(WebSocket conn, SimulatorServer server) {
        try {
            Calibrator calibrator = new Calibrator(this.origin.initialY(), this.landingHeight, this.physicalValues, this.mechanism, this.shots);
            server.sendPacket(conn, "calibrationResults", new Reply(calibrator.calibrate(this.fitDrag, this.fitLift), null));
        } catch (RuntimeException e) {
            server.sendPacket(conn, "calibrationResults", new Reply(null, e.getMessage()));
        }
    }

    private record Reply(Calibrator.CalibrationResult result, String error) {
    }
}
