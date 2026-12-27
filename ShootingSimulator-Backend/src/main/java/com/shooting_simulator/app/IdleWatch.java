package com.shooting_simulator.app;

/** Tells when the app's last window has been closed for a while. Times are in nanoseconds, as {@link System#nanoTime}. */
class IdleWatch {

    private final long closedFor;
    private boolean everConnected = false;
    private long lastUse;

    IdleWatch(long closedFor) {
        this.closedFor = closedFor;
    }

    /** The page was loaded: a window is opening, or was refreshed. */
    synchronized void used(long now) {
        lastUse = now;
    }

    /** Never idle before the first window connects: the browser may be slow, or have to be opened by hand. */
    synchronized boolean isIdle(boolean connected, long now) {
        if (connected) {
            everConnected = true;
            lastUse = now;
        }
        return everConnected && now - lastUse >= closedFor;
    }
}
