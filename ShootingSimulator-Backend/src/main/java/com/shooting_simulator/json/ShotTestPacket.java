package com.shooting_simulator.json;

import com.shooting_simulator.simulation.HitChance;
import com.shooting_simulator.simulation.ShotTest;
import com.shooting_simulator.simulation.Trajectory;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.physics.TrajectorySolver;
import com.shooting_simulator.simulation.rapidfire.Flywheel;
import com.shooting_simulator.simulation.rapidfire.RapidFire;
import com.shooting_simulator.simulation.records.CostWeights;
import com.shooting_simulator.simulation.records.PhysicalValues;
import com.shooting_simulator.simulation.records.ShooterState;
import com.shooting_simulator.simulation.records.TargetConfig;
import com.shooting_simulator.simulation.resolution.OptimalResolution;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.function.DoubleUnaryOperator;

/**
 * Fires CENTER's and OPTIMAL's best shot many times with the same random errors: one by one, each from a wheel at full
 * speed, or as a burst that the flywheel has to keep up with ({@link RapidFire}).
 */
public class ShotTestPacket implements DataPacket {

    private static final int MAX_SHOTS = 5000;
    private static final int MAX_BALLS = 200;
    private static final int MAX_RATE = 30; // balls per second, of the graph
    private static final int SPEEDS = 250;

    public double initialX;
    public OriginParams origin;

    public TargetConfig target;

    // Limits
    public PhysicalValues physicalValues;
    public CostWeights cost;
    public List<Obstacle> obstacles;

    public String resolutionMode;

    public int shotCount;
    /** The same seed gives the same errors again. */
    public long seed;

    /** Null: one by one. */
    public Burst rapidFire;

    /** Sent back as it came, so the frontend knows which settings the shots were fired with. */
    public String settings;

    @Override
    public void handle(ReplySender replies) {
        ShooterState state = this.origin.getState(this.initialX);
        TrajectorySolver solver = new TrajectorySolver(
                state, this.target, this.physicalValues, this.obstacles, OptimalResolution.valueOf(this.resolutionMode));
        int count = this.rapidFire == null ? Math.min(MAX_SHOTS, this.shotCount) : Math.min(MAX_BALLS, this.rapidFire.balls());
        List<ShotTest.ShotError> errors = ShotTest.randomErrors(Math.max(1, count), this.seed);

        List<ModeResult> modes = new ArrayList<>();
        for (SimulationType type : SimulationType.values()) {
            Trajectory best = type.create(state, this.target, this.physicalValues, this.cost, this.obstacles, this.resolutionMode)
                    .getBestTrajectory();
            modes.add(best == null ? new ModeResult(type, null, null, null, 0, List.of(), null) : fire(type, solver, best, errors));
        }

        replies.send("shotTestResults", new ShotTestPayload(this.settings, errors.size(), ShotTest.PATH_PERIOD, modes));
    }

    private ModeResult fire(SimulationType type, TrajectorySolver solver, Trajectory best, List<ShotTest.ShotError> errors) {
        double pitch = best.getInitialShootingVelocity().getAngle().getDegrees();
        double speed = best.getInitialShootingVelocity().getNorm();
        HitChance chance = new HitChance(solver, best.isFlat());

        WheelResult wheel = this.rapidFire == null ? null : wheelOf(chance, pitch, speed, errors.size());
        List<ShotTest.Shot> shots = wheel == null ? ShotTest.fire(solver, best, errors)
                : ShotTest.fire(solver, best, errors, i -> wheel.balls().get(i).before());
        return new ModeResult(type, pitch, speed, 1 - chance.missChance(pitch, speed),
                (int) shots.stream().filter(shot -> !shot.scored()).count(), shots, wheel);
    }

    private WheelResult wheelOf(HitChance chance, double pitch, double speed, int balls) {
        RapidFire rapidFire = new RapidFire(this.rapidFire.flywheel(), this.physicalValues.mass, speed);
        // One table for the thousands of balls below: the wheel is never faster than its setpoint
        double[] misses = new double[SPEEDS + 1];
        double setpoint = rapidFire.setpoint();
        for (int i = 0; i <= SPEEDS; i++) misses[i] = chance.missChance(pitch, setpoint * i / SPEEDS);
        DoubleUnaryOperator missChance = ballSpeed -> {
            double at = ballSpeed / setpoint * SPEEDS;
            int below = Math.min(SPEEDS - 1, (int) at);
            return misses[below] + (at - below) * (misses[below + 1] - misses[below]);
        };

        double rate = Math.max(0.1, this.rapidFire.ballsPerSecond());
        double[] byRate = new double[MAX_RATE];
        for (int i = 0; i < MAX_RATE; i++) byRate[i] = rapidFire.hitChance(balls, i + 1, missChance);

        HitChance.SpeedRange scoring = null; // around the speed that is asked for
        for (HitChance.SpeedRange range : chance.scoringSpeeds(pitch)) {
            if (scoring == null || range.low() <= speed) scoring = range;
        }
        return new WheelResult(setpoint, rapidFire.recoveryTime(), rapidFire.hitChance(balls, rate, missChance), scoring, byRate,
                rapidFire.burst(RapidFire.fireTimes(balls, rate, new Random(this.seed))));
    }

    /** Balls fired faster than one by one, and the flywheel that has to keep up. */
    record Burst(double ballsPerSecond, int balls, Flywheel flywheel) {}

    /**
     * pitch, speed and hitChance are null, and there are no shots, when the mode finds no shot from here.
     *
     * @param hitChance of a ball from a wheel at full speed
     * @param wheel     null without rapid fire
     */
    record ModeResult(SimulationType type, Double pitch, Double speed, Double hitChance, int missed, List<ShotTest.Shot> shots, WheelResult wheel) {}

    /**
     * How the flywheel keeps up. All speeds are exit speeds.
     *
     * @param setpoint     slower than the shot asks for when the motors can't get there
     * @param recoveryTime seconds from one ball until the wheel is back at full speed
     * @param hitChance    of the balls of many such bursts
     * @param scoring      the speeds that score at this pitch
     * @param byRate       the hit chance at 1, 2, 3, ... balls per second
     * @param balls        the wheel around each fired shot
     */
    record WheelResult(double setpoint, double recoveryTime, double hitChance, HitChance.SpeedRange scoring, double[] byRate, List<RapidFire.WheelShot> balls) {}

    record ShotTestPayload(String settings, int shotCount, double pathPeriod, List<ModeResult> modes) {}
}
