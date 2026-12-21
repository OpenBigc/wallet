package com.smartwallet.app.screencapture;

import android.content.Context;
import android.util.Log;
import com.smartwallet.app.ScreenCaptureBookkeepingPlugin;
import com.smartwallet.app.assets.AssetScreenshotAnalysisClient;
import com.smartwallet.app.assets.AssetScreenshotApplier;
import com.smartwallet.app.data.WalletRepository;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONException;
import org.json.JSONObject;

public final class CaptureProcessingEngine {

    private static final String TAG = "SmartWalletCapture";

    private final Context appContext;
    private final CaptureAnalysisClient analysisClient = new CaptureAnalysisClient();
    private final AssetScreenshotAnalysisClient assetAnalysisClient = new AssetScreenshotAnalysisClient();
    private final CaptureImageStore captureImageStore;
    private final CaptureLogFactory captureLogFactory = new CaptureLogFactory();
    private final SimpleDateFormat dateFormatter = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    private final SimpleDateFormat timestampFormatter = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    private final ThreadLocal<WalletRepository> captureAccount = new ThreadLocal<>();

    public CaptureProcessingEngine(Context context) {
        this.appContext = context.getApplicationContext();
        this.captureImageStore = new CaptureImageStore(appContext.getFilesDir());
        timestampFormatter.setTimeZone(TimeZone.getTimeZone("UTC"));
    }

    /** @return 入账的交易，识别失败返回 null */
    public JSONObject processCapture(byte[] pngBytes, String triggerRule, JSONObject pageInfo) {
        return processCaptureBytes(pngBytes, saveCaptureImage(pngBytes), triggerRule, pageInfo, repository(), null);
    }

    public void retrySavedCapture(String imagePath, File imageFile, JSONObject originalLog, WalletRepository owner) {
        if (!owner.isActive()) return;
        String triggerRule = originalLog == null ? "" : originalLog.optString("triggerRule", "");
        JSONObject pageInfo = originalLog == null ? null : originalLog.optJSONObject("pageInfo");
        try {
            processCaptureBytes(readImageBytes(imageFile), imagePath, triggerRule, pageInfo, owner, originalLog);
        } catch (Exception exception) {
            Log.e(TAG, "Retry capture analysis failed before request", exception);
            JSONObject failure = captureLogFactory.createFailureLog("retry_prepare", "原图不可用", imagePath, triggerRule, pageInfo);
            if (originalLog != null) { safePut(failure, "id", originalLog.optString("id")); safePut(failure, "capturedAt", originalLog.optString("capturedAt")); }
            owner.upsertCaptureLog(failure);
            if (owner.isActive()) updateError("原图不可用");
        }
    }

    public File resolveCaptureImageFile(String imagePath) {
        return captureImageStore.resolveOwnedImageFile(imagePath);
    }

    public void recordFailure(String failureStage, String failureReason) {
        recordFailure(failureStage, failureReason, "");
    }

    public void recordFailure(String failureStage, String failureReason, String imagePath) {
        recordFailure(failureStage, failureReason, imagePath, "", null);
    }

    public void recordFailure(String failureStage, String failureReason, String imagePath, String triggerRule, JSONObject pageInfo) {
        recordFailure(repository(), failureStage, failureReason, imagePath, triggerRule, pageInfo, null);
    }

    public void recordFailure(WalletRepository owner, String failureStage, String failureReason, String imagePath, String triggerRule, JSONObject pageInfo, JSONObject originalLog) {
        JSONObject failure = captureLogFactory.createFailureLog(failureStage, failureReason, imagePath, triggerRule, pageInfo);
        if (originalLog != null && !originalLog.optString("id").isEmpty()) {
            safePut(failure, "id", originalLog.optString("id"));
            safePut(failure, "capturedAt", originalLog.optString("capturedAt"));
        }
        owner.upsertCaptureLog(failure);
        if (owner.isActive()) updateError(failureReason == null || failureReason.isEmpty() ? "截图失败" : failureReason);
    }

    private JSONObject processCaptureBytes(byte[] pngBytes, String imagePath, String triggerRule, JSONObject pageInfo, WalletRepository owner, JSONObject originalLog) {
        captureAccount.set(owner);
        JSONObject captureLog = null;
        try {
            captureLog = captureLogFactory.createPendingLog(imagePath, triggerRule, pageInfo);
            if (originalLog != null && !originalLog.optString("id").isEmpty()) {
                safePut(captureLog, "id", originalLog.optString("id"));
                safePut(captureLog, "capturedAt", originalLog.optString("capturedAt"));
            }
            repository().upsertCaptureLog(captureLog);
            emitStatus();
            NotificationHelper.showCaptureProcessing(appContext);

            CaptureAnalysisClient.CombinedCaptureResult combined =
                analysisClient.analyzeCombined(pngBytes, repository().getLlmConfig(), repository().getCategories());
            if (!combined.requestOk) {
                repository().upsertCaptureLog(buildAssetFailureLog(captureLog, combined));
                updateError(combined.failureReason.isEmpty() ? "截图分析失败" : combined.failureReason);
                return null;
            }

            if (combined.isAsset()) {
                processAssetCapture(combined, captureLog);
                return null;
            }

            CaptureAnalysisOutcome outcome = analysisClient.resolveBookkeepingOutcome(
                combined.content,
                combined.assistantReply,
                combined.responseBody,
                combined.httpStatus,
                repository().getCategories()
            );
            if (!outcome.isSupported()) {
                repository().upsertCaptureLog(captureLogFactory.createCompletedLog(captureLog, outcome, null));
                updateError(outcome.getFailureReason().isEmpty() ? "截图分析失败" : outcome.getFailureReason());
                return null;
            }

            CaptureAnalysisResult result = outcome.getResult();
            JSONObject transaction = repository().recordCapturedTransaction(buildTransaction(result, imagePath));
            repository().upsertCaptureLog(captureLogFactory.createCompletedLog(captureLog, outcome, transaction));
            deleteOwnedImage(imagePath);
            repository().saveAutoBookkeepingSettings(statusUpdate("", System.currentTimeMillis()));
            if (repository().isActive()) {
                NotificationHelper.showCaptureResult(appContext, transaction);
                ScreenCaptureBookkeepingPlugin.emitCaptureRecorded(transaction);
                emitStatus();
            }
            return transaction;
        } catch (Exception exception) {
            Log.e(TAG, "Capture analysis failed", exception);
            if (captureLog != null) {
                repository().upsertCaptureLog(captureLogFactory.createUnexpectedFailureLog(captureLog, resolveExceptionMessage(exception)));
            }
            updateError(resolveExceptionMessage(exception));
            return null;
        } finally {
            captureAccount.remove();
        }
    }

    private void processAssetCapture(CaptureAnalysisClient.CombinedCaptureResult combined, JSONObject captureLog) {
        org.json.JSONArray holdings = combined.content == null
            ? new org.json.JSONArray()
            : assetAnalysisClient.normalizeHoldings(combined.content.optJSONArray("holdings"));
        if (holdings.length() == 0) {
            repository().upsertCaptureLog(buildAssetFailureLog(captureLog, combined, "未识别到持仓"));
            updateError("未识别到持仓");
            return;
        }

        AssetScreenshotApplier.Result result = new AssetScreenshotApplier(repository()).apply(holdings);
        String summary = result.summary == null ? "" : result.summary;
        if (result.appliedCount == 0) {
            repository().upsertCaptureLog(buildAssetSuccessLog(captureLog, combined, "持仓无变化"));
            deleteOwnedImage(captureLog.optString("imagePath", ""));
            repository().saveAutoBookkeepingSettings(statusUpdate("", System.currentTimeMillis()));
            if (repository().isActive()) {
                NotificationHelper.showAssetResult(appContext, "持仓无变化");
                emitStatus();
            }
            return;
        }

        repository().upsertCaptureLog(buildAssetSuccessLog(captureLog, combined, summary));
        deleteOwnedImage(captureLog.optString("imagePath", ""));
        repository().saveAutoBookkeepingSettings(statusUpdate("", System.currentTimeMillis()));
        if (repository().isActive()) {
            NotificationHelper.showAssetResult(appContext, summary);
            // 资产入账不是交易，复用 captureRecorded 仅为触发前端刷新快照（监听器忽略 payload）。
            ScreenCaptureBookkeepingPlugin.emitCaptureRecorded(new JSONObject());
            emitStatus();
        }
    }

    private JSONObject buildAssetSuccessLog(JSONObject pendingLog, CaptureAnalysisClient.CombinedCaptureResult combined, String summary) {
        JSONObject log = cloneLog(pendingLog);
        safePut(log, "status", "success");
        safePut(log, "failureStage", "");
        safePut(log, "failureReason", "");
        safePut(log, "summary", summary);
        safePut(log, "assistantReplyRaw", combined.assistantReply);
        safePut(log, "responseBodyRaw", combined.responseBody);
        return log;
    }

    private JSONObject buildAssetFailureLog(JSONObject pendingLog, CaptureAnalysisClient.CombinedCaptureResult combined) {
        return buildAssetFailureLog(pendingLog, combined, combined.failureReason);
    }

    private JSONObject buildAssetFailureLog(JSONObject pendingLog, CaptureAnalysisClient.CombinedCaptureResult combined, String reason) {
        JSONObject log = cloneLog(pendingLog);
        safePut(log, "status", "failed");
        safePut(log, "failureStage", combined.failureStage.isEmpty() ? "validation" : combined.failureStage);
        safePut(log, "failureReason", reason);
        safePut(log, "summary", reason);
        safePut(log, "assistantReplyRaw", combined.assistantReply);
        safePut(log, "responseBodyRaw", combined.responseBody);
        return log;
    }

    private JSONObject cloneLog(JSONObject source) {
        if (source == null) {
            return new JSONObject();
        }
        try {
            return new JSONObject(source.toString());
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    private JSONObject buildTransaction(CaptureAnalysisResult result, String imagePath) {
        long now = System.currentTimeMillis();
        String transactionType = "income".equals(result.getTransactionType()) ? "income" : "expense";
        JSONObject transaction = new JSONObject();
        UUID id = imagePath == null || imagePath.isEmpty() ? UUID.randomUUID()
            : UUID.nameUUIDFromBytes(("capture:" + imagePath).getBytes(StandardCharsets.UTF_8));
        safePut(transaction, "id", id.toString());
        safePut(transaction, "amount", result.getAmount());
        safePut(transaction, "type", transactionType);
        safePut(
            transaction,
            "categoryId",
            result.getCategoryId().isEmpty() ? ("income".equals(transactionType) ? "other_inc" : "other_exp") : result.getCategoryId()
        );
        safePut(transaction, "date", resolveOccurredAt(result.getOccurredAt(), now));
        safePut(transaction, "note", result.getNote().isEmpty() ? result.getMerchantName() : result.getNote());
        safePut(transaction, "createdBy", "screenshot_capture");
        safePut(transaction, "merchantName", result.getMerchantName());
        safePut(transaction, "pickupCode", result.getPickupCode());
        safePut(transaction, "sourcePackage", "screen_capture");
        safePut(transaction, "needsReview", true);
        safePut(transaction, "captureSummary", resolveCaptureSummary(result));
        safePut(transaction, "createdAt", formatTimestamp(now));
        safePut(transaction, "updatedAt", formatTimestamp(now));
        return transaction;
    }

    private String resolveCaptureSummary(CaptureAnalysisResult result) {
        if (!result.getNote().isEmpty()) {
            return result.getNote();
        }
        if (!result.getSummary().isEmpty()) {
            return result.getSummary();
        }
        return result.getMerchantName();
    }


    private void updateError(String message) {
        repository().saveAutoBookkeepingSettings(statusUpdate(message, 0));
        if (repository().isActive()) {
            NotificationHelper.showCaptureFailure(appContext, message);
            emitStatus();
        }
    }

    private JSONObject statusUpdate(String lastError, long lastCaptureAt) {
        JSONObject object = new JSONObject();
        safePut(object, "notificationPermissionGranted", NotificationHelper.isNotificationPermissionGranted(appContext));
        safePut(object, "lastError", lastError == null || lastError.isEmpty() ? "" : lastError);
        if (lastCaptureAt > 0) {
            safePut(object, "lastCaptureAt", lastCaptureAt);
        }
        return object;
    }

    private void emitStatus() {
        ScreenCaptureBookkeepingPlugin.emitStatusChanged(repository().getAutoBookkeepingSettings());
    }

    private WalletRepository repository() {
        WalletRepository bound = captureAccount.get();
        return bound == null ? WalletRepository.getInstance(appContext) : bound;
    }

    private String saveCaptureImage(byte[] pngBytes) {
        File imageFile = captureImageStore.createImageFile();
        try (FileOutputStream outputStream = new FileOutputStream(imageFile, false)) {
            outputStream.write(pngBytes);
            outputStream.flush();
            return captureImageStore.toStoredImagePath(imageFile);
        } catch (Exception exception) {
            Log.w(TAG, "Failed to persist capture image", exception);
            return "";
        }
    }

    private void deleteOwnedImage(String imagePath) {
        captureImageStore.deleteOwnedImage(imagePath);
    }

    private byte[] readImageBytes(File imageFile) throws Exception {
        try (FileInputStream inputStream = new FileInputStream(imageFile); ByteArrayOutputStream outputStream = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int readLength;
            while ((readLength = inputStream.read(buffer)) != -1) {
                outputStream.write(buffer, 0, readLength);
            }
            return outputStream.toByteArray();
        }
    }

    private String resolveOccurredAt(String occurredAt, long fallbackTimestamp) {
        if (occurredAt != null && occurredAt.matches("\\d{4}-\\d{2}-\\d{2}")) {
            return occurredAt;
        }
        synchronized (dateFormatter) {
            dateFormatter.setTimeZone(TimeZone.getDefault());
            return dateFormatter.format(new Date(fallbackTimestamp));
        }
    }

    private String resolveExceptionMessage(Exception exception) {
        if (exception == null || exception.getMessage() == null || exception.getMessage().trim().isEmpty()) {
            return "截图分析失败";
        }
        return "截图分析失败: " + exception.getMessage().trim();
    }

    private String formatTimestamp(long timestamp) {
        synchronized (timestampFormatter) {
            return timestampFormatter.format(new Date(timestamp));
        }
    }

    private void safePut(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (JSONException ignored) {}
    }
}
