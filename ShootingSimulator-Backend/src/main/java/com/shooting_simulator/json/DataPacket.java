package com.shooting_simulator.json;

import com.shooting_simulator.simulation.Trajectory;

import java.util.ArrayList;
import java.util.List;

public interface DataPacket {
    void handle(ReplySender replies);

    /** The same trajectory with fewer samples: enough to draw it. */
    default Trajectory thin(Trajectory t) {
        return new Trajectory(decimate(t.getSamples(), 5), t.getHitSample(), t.isHitTarget(), t.getInitialShootingVelocity(), t.isFlat());
    }

    /** The same trajectory without its samples, which are most of a reply: for a shot that is only a point in a chart. */
    default Trajectory withoutPath(Trajectory t) {
        return new Trajectory(List.of(), t.getHitSample(), t.isHitTarget(), t.getInitialShootingVelocity(), t.isFlat());
    }

    default <T> List<T> decimate(List<T> list, int stride) {
        if (list == null || list.isEmpty()) return list;
        List<T> decimated = new ArrayList<>();
        for (int i = 0; i < list.size(); i += stride) {
            decimated.add(list.get(i));
        }
        // Always include the last point to keep the endpoint accurate
        if ((list.size() - 1) % stride != 0) {
            decimated.add(list.get(list.size() - 1));
        }
        return decimated;
    }
}
