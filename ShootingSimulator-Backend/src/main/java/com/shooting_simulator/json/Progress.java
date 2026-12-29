package com.shooting_simulator.json;

import java.util.concurrent.atomic.AtomicInteger;

/** Tells the frontend how far a long run is: "progress" replies with the percent done and the time left. */
class Progress {
    private final ReplySender replies;
    private final int totalSteps;
    private final long startTimeMs = System.currentTimeMillis();
    private final AtomicInteger currentStep = new AtomicInteger(0);
    private final AtomicInteger lastReportedProgress = new AtomicInteger(-1);
    private final AtomicInteger successCount = new AtomicInteger(0);

    Progress(ReplySender replies, int totalSteps) {
        this.replies = replies;
        this.totalSteps = totalSteps;
    }

    /** Several threads may call this at once. */
    void stepDone() {
        int completed = this.currentStep.incrementAndGet();
        int progress = (int) (((double) completed / this.totalSteps) * 100);

        if (progress > this.lastReportedProgress.get()) {
            synchronized (this.lastReportedProgress) {
                if (progress > this.lastReportedProgress.get()) {
                    this.lastReportedProgress.set(progress);
                    long elapsedTimeMs = System.currentTimeMillis() - this.startTimeMs;
                    long estimatedTotalTimeMs = (long) (((double) elapsedTimeMs / completed) * this.totalSteps);
                    long eta = Math.max(0, estimatedTotalTimeMs - elapsedTimeMs);
                    this.replies.send("progress", new ProgressPayload(progress, eta));
                }
            }
        }
    }

    void foundShot() {
        this.successCount.incrementAndGet();
    }

    int found() {
        return this.successCount.get();
    }

    int total() {
        return this.totalSteps;
    }

    public record ProgressPayload(int progress, long eta) {}
}
