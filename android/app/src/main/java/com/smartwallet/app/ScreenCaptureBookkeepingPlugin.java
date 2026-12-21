package com.smartwallet.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import androidx.annotation.Nullable;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.smartwallet.app.accessibility.AccessibilityCaptureService;
import com.smartwallet.app.accessibility.AccessibilityRecoveryAccess;
import com.smartwallet.app.accessibility.RememberedPageStore;
import com.smartwallet.app.data.WalletRepository;
import com.smartwallet.app.screencapture.CaptureAnalysisClient;
import com.smartwallet.app.screencapture.CaptureProcessingEngine;
import com.smartwallet.app.screencapture.CaptureTaskCoordinator;
import com.smartwallet.app.screencapture.NotificationHelper;
import java.io.File;
import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ScreenCaptureBookkeeping",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class ScreenCaptureBookkeepingPlugin extends Plugin {

    private static final String TAG = "SmartWalletCapture";
    private static final AtomicReference<WeakReference<ScreenCaptureBookkeepingPlugin>> ACTIVE_INSTANCE = new AtomicReference<>();
    private static volatile String pendingDeepLink;
    private final CaptureAnalysisClient analysisClient = new CaptureAnalysisClient();
    private final ExecutorService retryExecutor = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        super.load();
        NotificationHelper.ensureChannels(getContext());
        AccessibilityCaptureService.syncReadyNotification(getContext());
        ACTIVE_INSTANCE.set(new WeakReference<>(this));
        if (pendingDeepLink != null) {
            emitDeepLink(pendingDeepLink);
        }
    }

    @Override
    protected void handleOnDestroy() {
        WeakReference<ScreenCaptureBookkeepingPlugin> current = ACTIVE_INSTANCE.get();
        if (current != null && current.get() == this) {
            ACTIVE_INSTANCE.set(null);
        }
        // 已接收的重试任务必须运行 finally 释放全局识别锁。
        retryExecutor.shutdown();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void getRecoveryStatus(PluginCall call) {
        try {
            call.resolve(AccessibilityRecoveryAccess.status(getContext()));
        } catch (RuntimeException error) {
            call.reject("授权状态检测失败", error);
        }
    }

    @PluginMethod
    public void copyRecoveryGrantCommand(PluginCall call) {
        try {
            AccessibilityRecoveryAccess.copyGrantCommand(getContext());
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("复制失败", error);
        }
    }

    @PluginMethod
    public void openRecoveryBackgroundSettings(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("destination", AccessibilityRecoveryAccess.openBackgroundSettings(getContext()));
            call.resolve(result);
        } catch (RuntimeException error) {
            call.reject("无法打开后台设置", error);
        }
    }

    @PluginMethod
    public void openRecoveryDeveloperSettings(PluginCall call) {
        try {
            AccessibilityRecoveryAccess.openDeveloperSettings(getContext());
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("无法打开开发者设置", error);
        }
    }

    @PluginMethod
    public void openRecoveryNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("无法打开通知设置", error);
        }
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void setPaymentAutoCapture(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        JSONObject updates = new JSONObject();
        safePut(updates, AccessibilityCaptureService.SETTING_PAYMENT_AUTO_CAPTURE, enabled);
        repository().saveAutoBookkeepingSettings(updates);
        AccessibilityCaptureService.setPaymentAutoCaptureEnabled(enabled);
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void removeRememberedPage(PluginCall call) {
        String key = call.getString("key", "");
        if (key != null && !key.isEmpty()) {
            RememberedPageStore.remove(getContext(), key);
        }
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void captureNow(PluginCall call) {
        AccessibilityCaptureService.requestCapture(getContext());
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void retryCaptureLog(PluginCall call) {
        String logId = call.getString("logId", "").trim();
        CaptureProcessingEngine processingEngine = new CaptureProcessingEngine(getContext());
        if (logId.isEmpty()) {
            processingEngine.recordFailure("retry_prepare", "未找到重试记录");
            call.resolve(buildStatus());
            return;
        }

        WalletRepository owner = repository();
        JSONObject captureLog = owner.getCaptureLogById(logId);
        if (captureLog.length() == 0) {
            processingEngine.recordFailure("retry_prepare", "未找到重试记录");
            call.resolve(buildStatus());
            return;
        }

        String imagePath = captureLog.optString("imagePath", "");
        if (!"failed".equals(captureLog.optString("status", ""))) {
            processingEngine.recordFailure(owner, "retry_prepare", "当前条目无法重试", imagePath,
                captureLog.optString("triggerRule", ""), captureLog.optJSONObject("pageInfo"), captureLog);
            call.resolve(buildStatus());
            return;
        }
        if (imagePath.trim().isEmpty()) {
            processingEngine.recordFailure(owner, "retry_prepare", "原图不可用", "",
                captureLog.optString("triggerRule", ""), captureLog.optJSONObject("pageInfo"), captureLog);
            call.resolve(buildStatus());
            return;
        }

        File imageFile = processingEngine.resolveCaptureImageFile(imagePath);
        if (imageFile == null || !imageFile.exists() || !imageFile.isFile()) {
            processingEngine.recordFailure(owner, "retry_prepare", "原图不可用", imagePath,
                captureLog.optString("triggerRule", ""), captureLog.optJSONObject("pageInfo"), captureLog);
            call.resolve(buildStatus());
            return;
        }

        CaptureTaskCoordinator coordinator = CaptureTaskCoordinator.getInstance();
        String retryId = captureLog.optString("id", "");
        if (!coordinator.tryAcquireRetry(retryId)) {
            NotificationHelper.showCaptureFailure(getContext(), "已有识别任务正在处理");
            call.resolve(buildStatus());
            return;
        }
        try {
            retryExecutor.execute(() -> {
                try {
                    processingEngine.retrySavedCapture(imagePath, imageFile, captureLog, owner);
                } finally {
                    coordinator.releaseRetry(retryId);
                }
            });
        } catch (RuntimeException exception) {
            coordinator.releaseRetry(retryId);
            processingEngine.recordFailure(owner, "retry_prepare", "重试任务无法启动", imagePath,
                captureLog.optString("triggerRule", ""), null, captureLog);
        }
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void testModelConfig(PluginCall call) {
        call.resolve(toJsObject(analysisClient.testConfig(repository().getLlmConfig(), repository().getCategories())));
    }

    @PluginMethod
    public void consumePendingDeepLink(PluginCall call) {
        String current = pendingDeepLink;
        pendingDeepLink = null;
        JSObject response = new JSObject();
        response.put("url", current);
        call.resolve(response);
    }

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        PowerManager powerManager = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        boolean ignoring = powerManager != null && powerManager.isIgnoringBatteryOptimizations(getContext().getPackageName());
        JSObject response = new JSObject();
        response.put("ignoring", ignoring);
        call.resolve(response);
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        PowerManager powerManager = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        boolean alreadyIgnoring = powerManager != null && powerManager.isIgnoringBatteryOptimizations(getContext().getPackageName());
        if (alreadyIgnoring) {
            JSObject response = new JSObject();
            response.put("ignoring", true);
            call.resolve(response);
            return;
        }

        Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
        intent.setData(Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    public static void handleIncomingIntent(@Nullable Intent intent) {
        if (intent == null || intent.getData() == null) {
            return;
        }

        Uri data = intent.getData();
        if (!"smartwallet".equalsIgnoreCase(data.getScheme())) {
            return;
        }

        pendingDeepLink = data.toString();
        emitDeepLink(pendingDeepLink);
    }

    public static void emitCaptureRecorded(JSONObject transaction) {
        ScreenCaptureBookkeepingPlugin plugin = getActivePlugin();
        if (plugin == null || plugin.getActivity() == null) {
            return;
        }

        plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("captureRecorded", plugin.toJsObject(transaction), true));
    }

    public static void emitStatusChanged(JSONObject status) {
        ScreenCaptureBookkeepingPlugin plugin = getActivePlugin();
        if (plugin == null || plugin.getActivity() == null) {
            return;
        }

        JSObject payload = new JSObject();
        try {
            payload.put("status", JSObject.fromJSONObject(status));
        } catch (JSONException ignored) {}
        plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("statusChanged", payload, true));
    }

    private JSObject buildStatus() {
        boolean notificationsGranted = NotificationHelper.isNotificationPermissionGranted(getContext());
        boolean accessibilityEnabled = AccessibilityCaptureService.isEnabledInSystem(getContext());
        JSONObject settings = repository().getAutoBookkeepingSettings();
        JSONObject updates = new JSONObject();
        boolean shouldPersist = false;

        if (settings.optBoolean("notificationPermissionGranted", false) != notificationsGranted) {
            safePut(updates, "notificationPermissionGranted", notificationsGranted);
            shouldPersist = true;
        }
        if (settings.optBoolean("accessibilityEnabled", false) != accessibilityEnabled) {
            safePut(updates, "accessibilityEnabled", accessibilityEnabled);
            shouldPersist = true;
        }

        AccessibilityCaptureService.syncReadyNotification(getContext());

        Log.i(
            TAG,
            "buildStatus accessibilityEnabled=" +
            accessibilityEnabled +
            ", notificationPermissionGranted=" +
            notificationsGranted +
            ", readyNotificationPresent=" +
            NotificationHelper.hasActiveReadyNotification(getContext())
        );

        if (shouldPersist) {
            repository().saveAutoBookkeepingSettings(updates);
            settings = repository().getAutoBookkeepingSettings();
        }

        return toJsObject(settings);
    }

    private WalletRepository repository() {
        return WalletRepository.getInstance(getContext());
    }

    private void safePut(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (JSONException ignored) {}
    }

    private JSObject toJsObject(JSONObject object) {
        try {
            return JSObject.fromJSONObject(object);
        } catch (JSONException exception) {
            return new JSObject();
        }
    }

    private static void emitDeepLink(String deepLink) {
        ScreenCaptureBookkeepingPlugin plugin = getActivePlugin();
        if (plugin == null || plugin.getActivity() == null) {
            return;
        }

        JSObject payload = new JSObject();
        payload.put("url", deepLink);
        plugin.getActivity().runOnUiThread(() -> plugin.notifyListeners("deepLinkReceived", payload, true));
    }

    private static ScreenCaptureBookkeepingPlugin getActivePlugin() {
        WeakReference<ScreenCaptureBookkeepingPlugin> reference = ACTIVE_INSTANCE.get();
        return reference == null ? null : reference.get();
    }
}
