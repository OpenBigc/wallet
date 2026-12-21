package com.smartwallet.app.screencapture;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CaptureTaskCoordinatorTest {

    @Test
    public void manualOrAutomaticCaptureExcludesRetryAndOtherCapture() {
        CaptureTaskCoordinator coordinator = CaptureTaskCoordinator.getInstance();
        assertTrue(coordinator.tryAcquireCapture());
        assertFalse(coordinator.tryAcquireRetry("log-1"));
        assertFalse(coordinator.tryAcquireCapture());
        coordinator.releaseCapture();
    }

    @Test
    public void duplicateRetryIsRejectedUntilFirstTaskReleases() {
        CaptureTaskCoordinator coordinator = CaptureTaskCoordinator.getInstance();
        assertTrue(coordinator.tryAcquireRetry("log-1"));
        coordinator.releaseCapture();
        assertFalse(coordinator.tryAcquireCapture());
        assertFalse(coordinator.tryAcquireRetry("log-1"));
        assertFalse(coordinator.tryAcquireRetry("log-2"));
        coordinator.releaseRetry("log-2");
        assertFalse(coordinator.tryAcquireCapture());
        coordinator.releaseRetry("log-1");
        assertTrue(coordinator.tryAcquireRetry("log-1"));
        coordinator.releaseRetry("log-1");
    }

    @Test
    public void serviceRestartCanReleaseInterruptedCaptureLock() {
        CaptureTaskCoordinator coordinator = CaptureTaskCoordinator.getInstance();
        assertTrue(coordinator.tryAcquireCapture());
        coordinator.releaseCapture();
        assertTrue(coordinator.tryAcquireCapture());
        coordinator.releaseCapture();
    }
}
