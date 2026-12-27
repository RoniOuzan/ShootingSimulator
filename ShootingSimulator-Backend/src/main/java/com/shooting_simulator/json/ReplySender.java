package com.shooting_simulator.json;

/** Sends a reply back to the page that asked: over the WebSocket on a PC, or straight to the page in a browser. */
@FunctionalInterface
public interface ReplySender {
    void send(String type, Object payload);
}
