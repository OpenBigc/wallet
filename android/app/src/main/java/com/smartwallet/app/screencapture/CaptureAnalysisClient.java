package com.smartwallet.app.screencapture;

import android.util.Base64;
import com.smartwallet.app.assets.AssetScreenshotAnalysisClient;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.text.SimpleDateFormat;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

public class CaptureAnalysisClient {

    private static final int DEFAULT_REQUEST_TIMEOUT_MS = 20000;
    private static final int MAX_REQUEST_TIMEOUT_MS = 120000;
    static final int MAX_RESPONSE_CHARS = 2 * 1024 * 1024;
    private static final int MAX_ERROR_CHARS = 4096;
    private static final String DEFAULT_CAPTURE_PROMPT =
        "你正在分析一张付款、收款或退款结果截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "你只能识别两种交易类型：expense 或 income。\n" +
        "付款成功、消费支出、扣款成功等记为 expense。\n" +
        "收款到账、退款到账、报销到账等记为 income。\n" +
        "note 是唯一摘要，完整保留商户或交易对方、商品、用途、备注及其他交易信息，不要再额外输出 summary。\n" +
        "如果截图里出现取餐号、取餐码、餐号、柜号、口令等用于取餐的号码或短码，写入 pickupCode；没有就写空字符串。\n" +
        "如果截图显示“先用后付”“0元下单”“本次支付0元”等延后扣款场景，即使当前支付金额为0，只要能从订单应付金额、待扣金额、合计金额或商品成交价中确认后续实际需要扣款的金额，就将该金额作为 amount 并记为 expense；不要将 amount 设为0，也不要判定为无法确认金额。\n" +
        "如果截图无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，note 写明原因。\n" +
        "如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。\n" +
        "如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。\n" +
        "如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。";
    private static final String LEGACY_BOOKKEEPING_FORMAT =
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"transactionType\":\"expense|income\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"pickupCode\":\"...\"}。";
    private static final String CONNECTIVITY_TEST_SYSTEM_PROMPT =
        "你是模型连通性测试助手。当前请求仅用于测试接口是否能正常返回内容。请直接回复一句简短中文，不要输出 JSON、Markdown 或解释。";
    private static final String CONNECTIVITY_TEST_USER_PROMPT =
        "这是一条模型连通性测试请求。请直接回复“连接成功”，或任意一句简短的确认文本。";

    /**
     * 一次识别同时完成记账/持仓分类与字段提取。配置缺失返回 config 失败。
     */
    public CombinedCaptureResult analyzeCombined(byte[] pngBytes, JSONObject llmConfig, JSONArray categories) {
        if (
            llmConfig == null ||
            llmConfig.optString("apiKey", "").trim().isEmpty() ||
            llmConfig.optString("baseUrl", "").trim().isEmpty() ||
            llmConfig.optString("modelName", "").trim().isEmpty()
        ) {
            return CombinedCaptureResult.failure("config", "未配置支持图片输入的截图模型", 0, "");
        }

        HttpURLConnection connection = null;
        try {
            String endpoint = normalizeEndpoint(llmConfig.optString("baseUrl", ""));
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(resolveRequestTimeoutMs(llmConfig));
            connection.setReadTimeout(resolveRequestTimeoutMs(llmConfig));
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + llmConfig.optString("apiKey"));
            connection.setDoOutput(true);

            String encodedImage = Base64.encodeToString(pngBytes, Base64.NO_WRAP);
            JSONObject body = new JSONObject();
            body.put("model", llmConfig.optString("modelName"));
            body.put("temperature", 0.1d);
            body.put(
                "messages",
                new JSONArray()
                    .put(new JSONObject().put("role", "system").put("content", "你是截图自动处理助手。先判断截图是记账还是持仓，再按要求返回原始 JSON，不要输出 Markdown、解释或额外文本。"))
                    .put(
                        new JSONObject()
                            .put("role", "user")
                            .put(
                                "content",
                                new JSONArray()
                                    .put(new JSONObject().put("type", "text").put("text", buildCombinedPrompt(categories, llmConfig)))
                                    .put(
                                        new JSONObject()
                                            .put("type", "image_url")
                                            .put("image_url", new JSONObject().put("url", "data:image/png;base64," + encodedImage))
                                    )
                            )
                    )
            );

            try (OutputStream outputStream = connection.getOutputStream()) {
                outputStream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }

            int httpStatus = connection.getResponseCode();
            String responseBody = readResponseBody(connection, httpStatus);
            if (httpStatus < 200 || httpStatus >= 300) {
                return CombinedCaptureResult.failure("http", "截图模型请求失败", httpStatus, responseBody);
            }
            String assistantReply = CaptureAnalysisParser.extractAssistantReply(responseBody);
            JSONObject content = parseContentJson(assistantReply);
            String kind = content == null ? "" : content.optString("kind", "").trim().toLowerCase(Locale.ROOT);
            return CombinedCaptureResult.success(kind, httpStatus, responseBody, assistantReply, content);
        } catch (ResponseTooLargeException exception) {
            return CombinedCaptureResult.failure("response", exception.getMessage(), exception.httpStatus, "");
        } catch (Exception exception) {
            String failureReason = exception.getMessage() == null || exception.getMessage().trim().isEmpty()
                ? "截图分析失败"
                : "截图分析失败: " + exception.getMessage().trim();
            return CombinedCaptureResult.failure("network", failureReason, 0, "");
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    /**
     * 将已解析的记账内容构造为交易结果并映射分类，复用已有解析结果，不再解析或发起网络请求。
     */
    public CaptureAnalysisOutcome resolveBookkeepingOutcome(
        JSONObject content,
        String assistantReply,
        String responseBody,
        int httpStatus,
        JSONArray categories
    ) {
        CaptureAnalysisOutcome outcome = CaptureAnalysisParser.parseBookkeepingContent(content, assistantReply, responseBody)
            .withHttpStatus(httpStatus)
            .withResponseBodyRaw(responseBody);

        if (!outcome.isSupported()) {
            return outcome;
        }

        String resolvedCategoryId = resolveCategoryId(
            outcome.getResult().getCategoryId(),
            outcome.getResult().getTransactionType(),
            categories
        );
        if (resolvedCategoryId.isEmpty()) {
            return new CaptureAnalysisOutcome(
                CaptureAnalysisResult.unsupported("分类无法映射到当前账本"),
                outcome.getHttpStatus(),
                outcome.getResponseBodyRaw(),
                outcome.getAssistantReplyRaw(),
                outcome.getAssistantReplyParsed(),
                "validation",
                "分类无法映射到当前账本"
            );
        }

        return outcome.withResolvedCategory(resolvedCategoryId);
    }

    private JSONObject parseContentJson(String assistantReply) {
        String cleaned = assistantReply == null ? "" : assistantReply.replaceAll("```json\\s*|```", "").trim();
        if (cleaned.isEmpty()) {
            return null;
        }
        try {
            return new JSONObject(cleaned);
        } catch (Exception ignored) {
            return null;
        }
    }

    /** 单次识别返回的原始结果：分类结果 + 原始响应供下游按 kind 解析。 */
    public static final class CombinedCaptureResult {
        public final boolean requestOk;
        public final String failureStage;
        public final String failureReason;
        public final int httpStatus;
        public final String responseBody;
        public final String assistantReply;
        public final JSONObject content;
        public final String kind;

        private CombinedCaptureResult(
            boolean requestOk,
            String failureStage,
            String failureReason,
            int httpStatus,
            String responseBody,
            String assistantReply,
            JSONObject content,
            String kind
        ) {
            this.requestOk = requestOk;
            this.failureStage = failureStage == null ? "" : failureStage;
            this.failureReason = failureReason == null ? "" : failureReason;
            this.httpStatus = httpStatus;
            this.responseBody = responseBody == null ? "" : responseBody;
            this.assistantReply = assistantReply == null ? "" : assistantReply;
            this.content = content;
            this.kind = kind == null ? "" : kind;
        }

        static CombinedCaptureResult success(String kind, int httpStatus, String responseBody, String assistantReply, JSONObject content) {
            return new CombinedCaptureResult(true, "", "", httpStatus, responseBody, assistantReply, content, kind);
        }

        static CombinedCaptureResult failure(String failureStage, String failureReason, int httpStatus, String responseBody) {
            return new CombinedCaptureResult(false, failureStage, failureReason, httpStatus, responseBody, "", null, "");
        }

        public boolean isAsset() {
            return "asset".equals(kind);
        }
    }

    public JSONObject testConfig(JSONObject llmConfig, JSONArray categories) {
        long startedAt = System.currentTimeMillis();
        JSONObject result = new JSONObject();
        safePut(result, "ok", false);
        safePut(result, "message", "模型测试失败");
        safePut(result, "elapsedMs", 0);
        safePut(result, "httpStatus", 0);
        safePut(result, "endpoint", normalizeEndpoint(llmConfig == null ? "" : llmConfig.optString("baseUrl", "")));
        safePut(result, "modelName", llmConfig == null ? "" : llmConfig.optString("modelName", ""));
        safePut(result, "assistantReplyRaw", "");
        safePut(result, "responseBodyRaw", "");
        safePut(result, "failureStage", "");

        if (
            llmConfig == null ||
            llmConfig.optString("apiKey", "").trim().isEmpty() ||
            llmConfig.optString("baseUrl", "").trim().isEmpty() ||
            llmConfig.optString("modelName", "").trim().isEmpty()
        ) {
            safePut(result, "message", "请先填写完整的模型配置");
            safePut(result, "failureStage", "config");
            safePut(result, "elapsedMs", System.currentTimeMillis() - startedAt);
            return result;
        }

        HttpURLConnection connection = null;
        try {
            String endpoint = normalizeEndpoint(llmConfig.optString("baseUrl", ""));
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(resolveRequestTimeoutMs(llmConfig));
            connection.setReadTimeout(resolveRequestTimeoutMs(llmConfig));
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + llmConfig.optString("apiKey"));
            connection.setDoOutput(true);

            JSONObject body = new JSONObject();
            body.put("model", llmConfig.optString("modelName"));
            body.put("temperature", 0d);
            body.put(
                "messages",
                new JSONArray()
                    .put(new JSONObject().put("role", "system").put("content", CONNECTIVITY_TEST_SYSTEM_PROMPT))
                    .put(
                        new JSONObject()
                            .put("role", "user")
                            .put("content", CONNECTIVITY_TEST_USER_PROMPT)
                    )
            );

            try (OutputStream outputStream = connection.getOutputStream()) {
                outputStream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }

            int httpStatus = connection.getResponseCode();
            safePut(result, "httpStatus", httpStatus);
            String responseBody = readResponseBody(connection, httpStatus);
            safePut(result, "responseBodyRaw", responseBody);

            if (httpStatus < 200 || httpStatus >= 300) {
                safePut(result, "message", "模型接口返回 HTTP " + httpStatus);
                safePut(result, "failureStage", "http");
                return result;
            }

            String assistantReply = CaptureAnalysisParser.extractAssistantReply(responseBody);
            safePut(result, "assistantReplyRaw", assistantReply);
            String trimmedAssistantReply = assistantReply == null ? "" : assistantReply.trim();
            String trimmedResponseBody = responseBody == null ? "" : responseBody.trim();
            if (!trimmedAssistantReply.isEmpty() || !trimmedResponseBody.isEmpty()) {
                safePut(result, "ok", true);
                safePut(result, "message", "模型测试成功：已收到模型响应");
                safePut(result, "failureStage", "");
                return result;
            }

            safePut(result, "message", "模型接口已返回成功状态，但响应为空");
            safePut(result, "failureStage", "empty_reply");
            return result;
        } catch (ResponseTooLargeException exception) {
            safePut(result, "failureStage", "response");
            safePut(result, "message", exception.getMessage());
            return result;
        } catch (Exception exception) {
            String failureMessage = exception.getMessage() == null || exception.getMessage().trim().isEmpty()
                ? "模型测试失败"
                : "模型测试失败: " + exception.getMessage().trim();
            safePut(result, "message", failureMessage);
            safePut(result, "failureStage", "network");
            return result;
        } finally {
            safePut(result, "elapsedMs", System.currentTimeMillis() - startedAt);
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private String normalizeEndpoint(String baseUrl) {
        String normalized = baseUrl.replaceAll("/+$", "");
        if (normalized.endsWith("/chat/completions")) {
            return normalized;
        }
        return normalized + "/chat/completions";
    }

    String buildCombinedPrompt(JSONArray categories, JSONObject llmConfig) {
        String bookkeepingPrompt = buildPrompt(categories, llmConfig);
        return "只返回一个 JSON 对象，必须保留顶层 kind。各分支的示例规定返回格式，字段值从截图中提取。\n" +
            "先判断这张截图是支付/收款/订单类记账截图，还是股票/基金持仓截图。\n" +
            "记账只记录外部收支。股票、基金和理财的买卖、赎回、分红和浮动盈亏属于资产记录。有持仓明细时按资产处理。\n" +
            "如果截图只有资产交易回执或收益，且没有持仓明细，跳过下列分支，直接返回 {\"kind\":\"bookkeeping\",\"amount\":0,\"categoryId\":\"\",\"note\":\"资产交易\"}。\n" +
            "无法确定时默认按记账处理，kind 写 bookkeeping。\n\n" +
            "【记账】\n" +
            "返回示例：{\"kind\":\"bookkeeping\",\"transactionType\":\"expense\",\"amount\":32.5,\"occurredAt\":\"2026-01-01\",\"categoryId\":\"分类ID\",\"note\":\"示例商家 · 午餐\",\"pickupCode\":\"\"}\n" +
            "以下记账规则仅用于字段提取，返回格式以本分支的示例为准。商户、摘要和备注完整合并到 note。\n" + bookkeepingPrompt + "\n\n" +
            "【持仓】\n" +
            "返回示例：{\"kind\":\"asset\",\"holdings\":[{\"assetType\":\"stock\",\"code\":\"AAPL\",\"market\":\"us\",\"currency\":\"USD\",\"name\":\"示例持仓\",\"shares\":2,\"totalCost\":200,\"unitCost\":100,\"marketValue\":210,\"holdingProfit\":10,\"profitRate\":5}]}\n" +
            AssetScreenshotAnalysisClient.EXTRACTION_RULES + "\n\n" +
            "只包含对应分支的字段，不要输出 Markdown、解释或额外文本。";
    }

    private String buildPrompt(JSONArray categories, JSONObject llmConfig) {
        List<String> expenseOptions = new ArrayList<>();
        List<String> incomeOptions = new ArrayList<>();
        for (int index = 0; index < categories.length(); index++) {
            JSONObject category = categories.optJSONObject(index);
            if (category == null) {
                continue;
            }
            String option = category.optString("id") + ":" + category.optString("name");
            if ("expense".equals(category.optString("type"))) {
                expenseOptions.add(option);
            } else if ("income".equals(category.optString("type"))) {
                incomeOptions.add(option);
            }
        }

        String joinedExpenseOptions = joinOptions(expenseOptions);
        String joinedIncomeOptions = joinOptions(incomeOptions);
        String configuredPrompt = llmConfig == null ? "" : llmConfig.optString("capturePrompt", "");
        String prompt = configuredPrompt.replace(LEGACY_BOOKKEEPING_FORMAT, "")
            .replace(LEGACY_BOOKKEEPING_FORMAT.replace("\"merchantName\":\"...\",", ""), "").trim();
        if (prompt.isEmpty()) {
            prompt = DEFAULT_CAPTURE_PROMPT;
        }
        String todayDate = currentLocalDate();

        if (prompt.contains("{{expense_categories}}")) {
            prompt = prompt.replace("{{expense_categories}}", joinedExpenseOptions);
        }

        if (prompt.contains("{{income_categories}}")) {
            prompt = prompt.replace("{{income_categories}}", joinedIncomeOptions);
        }

        if (prompt.contains("{{today_date}}")) {
            prompt = prompt.replace("{{today_date}}", todayDate);
        }

        if (!joinedExpenseOptions.isEmpty() && !prompt.contains(joinedExpenseOptions)) {
            prompt = prompt + "\n可选支出分类：" + joinedExpenseOptions;
        }

        if (!joinedIncomeOptions.isEmpty() && !prompt.contains(joinedIncomeOptions)) {
            prompt = prompt + "\n可选收入分类：" + joinedIncomeOptions;
        }

        if (!prompt.contains(todayDate)) {
            prompt = prompt + "\n今天的本地日期是 " + todayDate + "。";
        }

        return prompt;
    }

    private String joinOptions(List<String> options) {
        StringBuilder builder = new StringBuilder();
        for (int index = 0; index < options.size(); index++) {
            if (index > 0) {
                builder.append(", ");
            }
            builder.append(options.get(index));
        }
        return builder.toString();
    }

    private String resolveCategoryId(String candidate, String transactionType, JSONArray categories) {
        String normalizedCandidate = normalize(candidate);
        if (normalizedCandidate.isEmpty()) {
            return "";
        }

        for (int index = 0; index < categories.length(); index++) {
            JSONObject category = categories.optJSONObject(index);
            if (category == null || !transactionType.equals(category.optString("type"))) {
                continue;
            }

            String categoryId = category.optString("id");
            String categoryName = category.optString("name");
            if (
                normalizedCandidate.equals(normalize(categoryId)) ||
                normalizedCandidate.equals(normalize(categoryName))
            ) {
                return categoryId;
            }
        }

        return "";
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private int resolveRequestTimeoutMs(JSONObject llmConfig) {
        int configuredTimeout = llmConfig == null ? DEFAULT_REQUEST_TIMEOUT_MS : llmConfig.optInt("timeoutMs", DEFAULT_REQUEST_TIMEOUT_MS);
        if (configuredTimeout < 1000) {
            return DEFAULT_REQUEST_TIMEOUT_MS;
        }
        return Math.min(configuredTimeout, MAX_REQUEST_TIMEOUT_MS);
    }

    private String currentLocalDate() {
        SimpleDateFormat formatter = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        formatter.setTimeZone(TimeZone.getDefault());
        return formatter.format(new Date());
    }

    static final class ResponseTooLargeException extends IOException {
        final int httpStatus;

        ResponseTooLargeException(int httpStatus) {
            super("模型响应过大，超过 2 Mi 字符限制");
            this.httpStatus = httpStatus;
        }
    }

    static String readResponseBody(HttpURLConnection connection, int httpStatus) throws IOException {
        boolean success = httpStatus >= 200 && httpStatus < 300;
        InputStream stream = success ? connection.getInputStream() : connection.getErrorStream();
        if (stream == null) return "";

        StringBuilder body = new StringBuilder();
        int total = 0;
        try (InputStreamReader reader = new InputStreamReader(stream, StandardCharsets.UTF_8)) {
            char[] buffer = new char[4096];
            int count;
            while ((count = reader.read(buffer)) != -1) {
                total += count;
                if (total > MAX_RESPONSE_CHARS) throw new ResponseTooLargeException(httpStatus);
                if (success || total <= MAX_ERROR_CHARS) body.append(buffer, 0, count);
            }
        }
        // 错误正文只保留完整的小响应，不能把截断内容当成模型回复。
        return !success && total > MAX_ERROR_CHARS ? "" : body.toString();
    }

    private void safePut(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (Exception ignored) {}
    }
}
