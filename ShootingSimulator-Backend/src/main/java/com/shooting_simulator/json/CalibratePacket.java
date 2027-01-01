package com.shooting_simulator.json;

import com.shooting_simulator.simulation.calibration.CalibrationShot;
import com.shooting_simulator.simulation.calibration.Calibrator;
import com.shooting_simulator.simulation.calibration.Mechanism;
import com.shooting_simulator.simulation.calibration.Mistake;
import com.shooting_simulator.simulation.records.PhysicalValues;

import java.util.List;

/** Fits the wheel efficiency (and, when asked, drag, lift and the hood's real angle) to real shots. Replies with {@code calibrationResults}. */
public class CalibratePacket implements DataPacket {

    /** {@code initialY} is the shooter's exit height. */
    public OriginParams origin;
    public PhysicalValues physicalValues;
    public Mechanism mechanism;

    /** The heights a landing can be measured at (m): the ball's radius for the floor, and the target's. Every shot says its own. */
    public double floorHeight, targetHeight;

    public List<CalibrationShot> shots;
    public boolean fitDrag, fitLift;
    /** Also find the angle the ball really leaves at. */
    public boolean fitHood;
    /** Also find how the efficiency changes with wheel speed. */
    public boolean fitWheelSpeed;
    /** Leave out shots that land far from where all the others say. */
    public boolean leaveOut;

    @Override
    public void handle(ReplySender replies) {
        try {
            double shooterHeight = this.origin.initialY();
            Calibrator.CalibrationResult result = new Calibrator(shooterHeight, this.physicalValues, this.mechanism, this.shots)
                    .calibrate(this.fitDrag, this.fitLift, this.fitHood, this.fitWheelSpeed, this.leaveOut);
            Mistake.Suspicion suspicion = Mistake.find(shooterHeight, this.floorHeight, this.targetHeight, this.physicalValues,
                    this.mechanism, this.shots, this.fitDrag, this.fitLift);
            replies.send("calibrationResults", new Reply(result, suspicion, null));
        } catch (RuntimeException e) {
            replies.send("calibrationResults", new Reply(null, null, e.getMessage()));
        }
    }

    private record Reply(Calibrator.CalibrationResult result, Mistake.Suspicion suspicion, String error) {
    }
}
