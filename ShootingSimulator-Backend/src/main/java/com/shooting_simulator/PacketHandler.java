package com.shooting_simulator;

import com.shooting_simulator.json.*;
import com.shooting_simulator.util.json.JsonUtil;

import java.util.Map;

public class PacketHandler {

    // Register incoming React packets here
    private static final Map<String, Class<? extends DataPacket>> PACKET_TYPES = Map.of(
            "calculate", SimulatorPacket.class,
            "quickShot", QuickShotPacket.class,
            "sweep", SweepPacket.class,
            "surface", SurfacePacket.class,
            "optimal", OptimalPacket.class,
            "calibrate", CalibratePacket.class,
            "compare", ComparePacket.class,
            "shotTest", ShotTestPacket.class
    );

    /** The class a request is read into. */
    public static Class<? extends DataPacket> packetType(String type) {
        Class<? extends DataPacket> packetType = PACKET_TYPES.get(type);
        if (packetType == null) {
            throw new IllegalArgumentException("Unknown packet type: " + type);
        }
        return packetType;
    }

    public void handlePacket(String message, ReplySender replies) {
        BasePacket base = JsonUtil.fromJson(message, BasePacket.class);

        System.out.println("Got " + base.type);
        // Deserialize the specific packet data
        DataPacket packet = JsonUtil.fromJson(base.data, packetType(base.type));

        // Execute the packet logic, giving it the ability to reply
        packet.handle(replies);
    }
}