package com.smartwallet.app.screencapture;

import java.util.Locale;
import org.json.JSONObject;

final class NotificationTextFormatter {

    private NotificationTextFormatter() {}

    static String buildProcessingTitle() {
        return "正在识别";
    }

    static String buildProcessingText() {
        return "正在识别";
    }

    static String buildSuccessTitle() {
        return "识别完成";
    }

    static String buildFailureTitle() {
        return "识别失败";
    }

    static String buildAssetResultTitle() {
        return "持仓已更新";
    }

    static String buildAssetResultText(String summary) {
        if (summary == null) {
            return "持仓已更新";
        }
        String trimmed = displaySummary(summary);
        return trimmed.isEmpty() ? "持仓已更新" : trimmed;
    }

    static String buildCaptureResultLine(JSONObject transaction) {
        String merchantLabel = displaySummary(transaction.optString("merchantName", ""));
        if (merchantLabel.isEmpty()) {
            merchantLabel = displaySummary(transaction.optString("note", ""));
        }
        if (merchantLabel.isEmpty()) {
            merchantLabel = "自动记录";
        }
        return merchantLabel + " " + formatAmount(transaction.optDouble("amount", 0d));
    }

    static String buildCaptureResultSummary(JSONObject transaction) {
        String summary = displaySummary(transaction.optString("captureSummary", ""));
        return summary.isEmpty() ? buildCaptureResultLine(transaction) : summary;
    }

    static String buildFailureText(String message) {
        if (message == null) {
            return "截图分析失败";
        }
        String trimmed = message.trim();
        return trimmed.isEmpty() ? "截图分析失败" : trimmed;
    }

    private static String displaySummary(String text) {
        return text.replaceAll("[ \t]*\u00b7[ \t\u00b7]*", " ").trim();
    }

    private static String formatAmount(double amount) {
        return String.format(Locale.US, "¥%.2f", amount);
    }
}
