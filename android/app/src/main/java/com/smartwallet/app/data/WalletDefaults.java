package com.smartwallet.app.data;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class WalletDefaults {

    private static final String LEGACY_CAPTURE_PROMPT =
        "你正在分析一张支付结果页截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "只支持“支出类支付成功页”。如果截图不是支付成功结果页，或者是收入、退款、转账等非支出场景，请返回 supported=false。\n" +
        "必须且只能从这些支出分类中选择一个 categoryId：{{expense_categories}}。\n" +
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"supported\":true|false,\"transactionType\":\"expense|income|refund|unknown\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"confidence\":0-1,\"summary\":\"...\"}。";
    private static final String PREVIOUS_DEFAULT_CAPTURE_PROMPT =
        "你正在分析一张付款、收款或退款结果截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "你只能识别两种交易类型：expense 或 income。\n" +
        "付款成功、消费支出、扣款成功等记为 expense。\n" +
        "收款到账、退款到账、报销到账等记为 income。\n" +
        "如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，summary 写明原因。\n" +
        "如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。\n" +
        "如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。\n" +
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"transactionType\":\"expense|income\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"summary\":\"...\"}。";
    private static final String SUMMARY_CAPTURE_PROMPT =
        "你正在分析一张付款、收款或退款结果截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "你只能识别两种交易类型：expense 或 income。\n" +
        "付款成功、消费支出、扣款成功等记为 expense。\n" +
        "收款到账、退款到账、报销到账等记为 income。\n" +
        "如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，summary 写明原因。\n" +
        "如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。\n" +
        "如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。\n" +
        "如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。\n" +
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"transactionType\":\"expense|income\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"summary\":\"...\"}。";
    private static final String PICKUP_CODE_CAPTURE_PROMPT =
        "你正在分析一张付款、收款或退款结果截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "你只能识别两种交易类型：expense 或 income。\n" +
        "付款成功、消费支出、扣款成功等记为 expense。\n" +
        "收款到账、退款到账、报销到账等记为 income。\n" +
        "note 只写一条简短备注，包含原来需要放在摘要里的关键信息，不要再额外输出 summary。\n" +
        "如果截图里出现取餐号、取餐码、餐号、柜号、口令等用于取餐的号码或短码，写入 pickupCode；没有就写空字符串。\n" +
        "如果截图不足以确认是一笔有效入账记录，或者无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，note 写明原因。\n" +
        "如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。\n" +
        "如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。\n" +
        "如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。\n" +
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"transactionType\":\"expense|income\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"pickupCode\":\"...\"}。";
    private static final String SEPARATE_MERCHANT_PROMPT =
        "你正在分析一张付款、收款或退款结果截图。\n" +
        "今天的本地日期是 {{today_date}}。在推断 occurredAt 时优先使用这个日期；只有截图里明确出现其他日期时，才使用截图中的日期。\n" +
        "你只能识别两种交易类型：expense 或 income。\n" +
        "付款成功、消费支出、扣款成功等记为 expense。\n" +
        "收款到账、退款到账、报销到账等记为 income。\n" +
        "note 只写一条简短备注，包含原来需要放在摘要里的关键信息，不要再额外输出 summary。\n" +
        "如果截图里出现取餐号、取餐码、餐号、柜号、口令等用于取餐的号码或短码，写入 pickupCode；没有就写空字符串。\n" +
        "如果截图显示“先用后付”“0元下单”“本次支付0元”等延后扣款场景，即使当前支付金额为0，只要能从订单应付金额、待扣金额、合计金额或商品成交价中确认后续实际需要扣款的金额，就将该金额作为 amount 并记为 expense；不要将 amount 设为0，也不要判定为无法确认金额。\n" +
        "如果截图无法确认金额，就仍然只返回 JSON，并将 amount 设为 0，categoryId 设为空字符串，note 写明原因。\n" +
        "如果截图里同时出现多笔支出记录，优先记录最新的一条，不要同时输出两条或多条记录。\n" +
        "如果 transactionType=expense，categoryId 必须且只能从这些支出分类中选择：{{expense_categories}}。\n" +
        "如果 transactionType=income，categoryId 必须且只能从这些收入分类中选择：{{income_categories}}。\n" +
        "只返回 JSON，不要输出 Markdown、解释或额外文本。返回格式固定为 {\"transactionType\":\"expense|income\",\"amount\":number,\"merchantName\":\"...\",\"occurredAt\":\"YYYY-MM-DD\",\"categoryId\":\"...\",\"note\":\"...\",\"pickupCode\":\"...\"}。";

    private WalletDefaults() {}

    public static JSONObject defaultStore() {
        JSONObject object = new JSONObject();
        safePut(object, "storeVersion", 1);
        safePut(object, "migratedFromWebStorage", false);
        safePut(object, "transactions", new JSONArray());
        safePut(object, "captureLogs", new JSONArray());
        safePut(object, "categories", defaultCategories());
        safePut(object, "recurringProfiles", new JSONArray());
        safePut(object, "assetHoldings", new JSONArray());
        safePut(object, "assetQuoteCache", new JSONArray());
        safePut(object, "assetRecurringPlans", new JSONArray());
        safePut(object, "assetPerformanceHistory", new JSONArray());
        safePut(object, "assetTradeRecords", new JSONArray());
        safePut(object, "llmConfig", defaultLlmConfig());
        safePut(object, "appSettings", defaultAppSettings());
        safePut(object, "autoBookkeepingSettings", defaultAutoBookkeepingSettings());
        return object;
    }

    public static JSONObject defaultLlmConfig() {
        JSONObject object = new JSONObject();
        safePut(object, "apiKey", "");
        safePut(object, "baseUrl", "");
        safePut(object, "modelName", "");
        safePut(object, "timeoutMs", 20000);
        safePut(object, "capturePrompt", DEFAULT_CAPTURE_PROMPT);
        return object;
    }

    public static JSONObject defaultAutoBookkeepingSettings() {
        JSONObject object = new JSONObject();
        safePut(object, "accessibilityEnabled", false);
        safePut(object, "notificationPermissionGranted", false);
        safePut(object, "lastCaptureAt", 0);
        safePut(object, "lastError", "");
        safePut(object, "paymentAutoCapture", true);
        safePut(object, "rememberedPages", new JSONArray());
        return object;
    }

    public static JSONObject defaultAppSettings() {
        JSONObject object = new JSONObject();
        safePut(object, "expenseAverageMonths", 1);
        safePut(object, "fundQuoteSource", "eastmoney");
        return object;
    }

    public static JSONObject ensureDefaults(JSONObject candidate) {
        JSONObject merged = cloneObject(defaultStore());
        if (candidate == null) {
            return merged;
        }

        safePut(merged, "storeVersion", candidate.optInt("storeVersion", 1));
        safePut(merged, "migratedFromWebStorage", candidate.optBoolean("migratedFromWebStorage", false));
        safePut(merged, "transactions", cloneArray(candidate.optJSONArray("transactions")));
        safePut(merged, "captureLogs", cloneArray(candidate.optJSONArray("captureLogs")));
        safePut(merged, "recurringProfiles", cloneArray(candidate.optJSONArray("recurringProfiles")));
        safePut(merged, "assetHoldings", cloneArray(candidate.optJSONArray("assetHoldings")));
        safePut(merged, "assetQuoteCache", cloneArray(candidate.optJSONArray("assetQuoteCache")));
        if (candidate.has("portfolioJournal")) safePut(merged, "portfolioJournal", cloneArray(candidate.optJSONArray("portfolioJournal")));
        safePut(merged, "assetRecurringPlans", cloneArray(candidate.optJSONArray("assetRecurringPlans")));
        safePut(merged, "assetPerformanceHistory", cloneArray(candidate.optJSONArray("assetPerformanceHistory")));
        safePut(merged, "assetTradeRecords", cloneArray(candidate.optJSONArray("assetTradeRecords")));

        JSONArray categories = candidate.optJSONArray("categories");
        safePut(merged, "categories", mergeCategories(categories));

        JSONObject llmConfig = cloneObject(defaultLlmConfig());
        mergeInto(llmConfig, candidate.optJSONObject("llmConfig"));
        llmConfig.remove("enabled");
        safePut(llmConfig, "capturePrompt", normalizeCapturePrompt(llmConfig.optString("capturePrompt", "")));
        safePut(merged, "llmConfig", llmConfig);

        JSONObject appSettings = cloneObject(defaultAppSettings());
        mergeInto(appSettings, candidate.optJSONObject("appSettings"));
        int expenseAverageMonths = appSettings.optInt("expenseAverageMonths", 1);
        safePut(appSettings, "expenseAverageMonths", Math.max(1, Math.min(12, expenseAverageMonths)));
        String fundQuoteSource = appSettings.optString("fundQuoteSource", "eastmoney");
        if (
            !"eastmoney".equals(fundQuoteSource) &&
            !"sina".equals(fundQuoteSource) &&
            !"tencent".equals(fundQuoteSource) &&
            !"legacy".equals(fundQuoteSource)
        ) {
            fundQuoteSource = "eastmoney";
        }
        safePut(appSettings, "fundQuoteSource", fundQuoteSource);
        safePut(merged, "appSettings", appSettings);

        JSONObject bookkeepingSettings = cloneObject(defaultAutoBookkeepingSettings());
        mergeInto(bookkeepingSettings, candidate.optJSONObject("autoBookkeepingSettings"));
        bookkeepingSettings.remove("sessionActive");
        safePut(merged, "autoBookkeepingSettings", bookkeepingSettings);

        return merged;
    }

    private static JSONArray defaultCategories() {
        JSONArray categories = new JSONArray();
        categories.put(category("food", "餐饮", "Utensils", "#171717", "expense"));
        categories.put(category("transport", "交通", "Bus", "#52525b", "expense"));
        categories.put(category("shopping", "购物", "ShoppingBag", "#ea580c", "expense"));
        categories.put(category("housing", "居住", "Home", "#059669", "expense"));
        categories.put(category("entertainment", "娱乐", "Clapperboard", "#0891b2", "expense"));
        categories.put(category("health", "医疗", "HeartPulse", "#be123c", "expense"));
        categories.put(category("education", "教育", "GraduationCap", "#7c3aed", "expense"));
        categories.put(category("daily_use", "日用", "Coffee", "#d97706", "expense"));
        categories.put(category("sports", "运动", "Dumbbell", "#2563eb", "expense"));
        categories.put(category("telecom", "通讯", "Smartphone", "#0e7490", "expense"));
        categories.put(category("pets", "宠物", "PawPrint", "#a16207", "expense"));
        categories.put(category("insurance", "保险", "ShieldCheck", "#0f766e", "expense"));
        categories.put(category("gifts_given", "人情", "Gift", "#db2777", "expense"));
        categories.put(category("travel", "旅行", "Luggage", "#4f46e5", "expense"));
        categories.put(category("other_exp", "其他支出", "MoreHorizontal", "#71717a", "expense"));
        categories.put(category("salary", "工资", "Briefcase", "#000000", "income"));
        categories.put(category("bonus", "奖金", "DollarSign", "#b45309", "income"));
        categories.put(category("side_job", "兼职", "BadgeDollarSign", "#15803d", "income"));
        categories.put(category("reimbursement", "报销", "ReceiptText", "#0369a1", "income"));
        categories.put(category("gifts_received", "礼金", "HandCoins", "#be185d", "income"));
        categories.put(category("subsidy", "补贴", "Landmark", "#6d28d9", "income"));
        categories.put(category("other_inc", "其他收入", "MoreHorizontal", "#52525b", "income"));
        return categories;
    }

    private static JSONArray mergeCategories(JSONArray categories) {
        JSONArray defaults = defaultCategories();
        if (categories == null || categories.length() == 0) {
            return defaults;
        }

        JSONArray merged = cloneArray(categories);
        for (int index = 0; index < defaults.length(); index++) {
            JSONObject defaultCategory = defaults.optJSONObject(index);
            if (defaultCategory == null) {
                continue;
            }

            String defaultId = defaultCategory.optString("id", "");
            JSONObject existingCategory = findCategory(merged, defaultId);
            if (existingCategory == null) {
                merged.put(defaultCategory);
            } else if ("sports".equals(defaultId) && "Star".equals(existingCategory.optString("icon"))) {
                safePut(existingCategory, "icon", defaultCategory.optString("icon"));
            }
        }

        return merged;
    }

    private static JSONObject findCategory(JSONArray categories, String id) {
        for (int index = 0; index < categories.length(); index++) {
            JSONObject category = categories.optJSONObject(index);
            if (category != null && id.equals(category.optString("id", ""))) {
                return category;
            }
        }
        return null;
    }

    private static JSONObject category(String id, String name, String icon, String color, String type) {
        JSONObject object = new JSONObject();
        safePut(object, "id", id);
        safePut(object, "name", name);
        safePut(object, "icon", icon);
        safePut(object, "color", color);
        safePut(object, "type", type);
        return object;
    }

    private static final String DEFAULT_CAPTURE_PROMPT = SEPARATE_MERCHANT_PROMPT
        .replace("note 只写一条简短备注，包含原来需要放在摘要里的关键信息，不要再额外输出 summary。",
            "note 是唯一摘要，完整保留商户或交易对方、商品、用途、备注及其他交易信息，不要再额外输出 summary。")
        .replace("\"merchantName\":\"...\",", "");

    private static String normalizeCapturePrompt(String capturePrompt) {
        String normalized = capturePrompt == null ? "" : capturePrompt.trim();
        if (
            normalized.isEmpty() ||
            LEGACY_CAPTURE_PROMPT.equals(normalized) ||
            PREVIOUS_DEFAULT_CAPTURE_PROMPT.equals(normalized) ||
            SUMMARY_CAPTURE_PROMPT.equals(normalized) ||
            PICKUP_CODE_CAPTURE_PROMPT.equals(normalized) ||
            SEPARATE_MERCHANT_PROMPT.equals(normalized)
        ) {
            return DEFAULT_CAPTURE_PROMPT;
        }
        return capturePrompt;
    }

    private static void mergeInto(JSONObject target, JSONObject source) {
        if (source == null) {
            return;
        }
        JSONArray names = source.names();
        if (names == null) {
            return;
        }
        for (int index = 0; index < names.length(); index++) {
            String key = names.optString(index, null);
            if (key == null) {
                continue;
            }
            safePut(target, key, source.opt(key));
        }
    }

    private static JSONObject cloneObject(JSONObject source) {
        if (source == null) {
            return new JSONObject();
        }
        try {
            return new JSONObject(source.toString());
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    private static JSONArray cloneArray(JSONArray source) {
        if (source == null) {
            return new JSONArray();
        }
        try {
            return new JSONArray(source.toString());
        } catch (JSONException ignored) {
            return new JSONArray();
        }
    }

    private static void safePut(JSONObject object, String key, Object value) {
        try {
            object.put(key, value);
        } catch (JSONException ignored) {}
    }
}
