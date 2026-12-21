package com.smartwallet.app.screencapture;

import java.util.HashSet;
import java.util.Set;

/** Process-wide exclusion for screenshots and saved-capture retries. */
public final class CaptureTaskCoordinator {

    private static final CaptureTaskCoordinator INSTANCE = new CaptureTaskCoordinator();
    private final Set<String> retryLogIds = new HashSet<>();
    private boolean active;
    private String activeRetryLogId;

    private CaptureTaskCoordinator() {}

    public static CaptureTaskCoordinator getInstance() {
        return INSTANCE;
    }

    public synchronized boolean tryAcquireCapture() {
        if (active) return false;
        active = true;
        activeRetryLogId = null;
        return true;
    }

    public synchronized boolean tryAcquireRetry(String logId) {
        if (active || logId == null || logId.isEmpty() || retryLogIds.contains(logId)) return false;
        active = true;
        activeRetryLogId = logId;
        retryLogIds.add(logId);
        return true;
    }

    public synchronized void releaseRetry(String logId) {
        retryLogIds.remove(logId);
        if (logId != null && logId.equals(activeRetryLogId)) {
            activeRetryLogId = null;
            active = false;
        }
    }

    public synchronized void releaseCapture() {
        if (activeRetryLogId == null) active = false;
    }

    public synchronized boolean isActive() {
        return active;
    }

    synchronized String getActiveRetryLogId() {
        return activeRetryLogId;
    }
}
