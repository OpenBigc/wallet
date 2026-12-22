package com.smartwallet.app.data;

import com.smartwallet.app.assets.AssetQuoteClient;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.TemporalAdjusters;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import static com.smartwallet.app.data.SyncDocument.*;

final class MonthlyQuotes {
    final String account, source, periodEnd;
    final JSONArray holdings;
    final boolean needsUsd;
    final Set<String> missing = new LinkedHashSet<>();
    private final Instant start, end;
    private final Map<String, JSONObject> cache = new LinkedHashMap<>();

    MonthlyQuotes(String account, JSONObject document, ZonedDateTime now) {
        this.account = account;
        LocalDate first = now.toLocalDate().withDayOfMonth(1);
        periodEnd = first.with(TemporalAdjusters.previous(DayOfWeek.FRIDAY)).toString();
        start = first.atStartOfDay(now.getZone()).toInstant();
        end = first.plusMonths(1).atStartOfDay(now.getZone()).toInstant();
        JSONObject settings = document.optJSONObject("appSettings");
        if (settings == null) settings = new JSONObject();
        source = settings.optString("fundQuoteSource", AssetQuoteClient.SOURCE_EASTMONEY);

        // 只读取周五持仓依据，结算和收益快照留给前台。
        Map<String, JSONObject> targets = new LinkedHashMap<>();
        if (!records(document, "assetPerformanceHistory").containsKey(periodEnd)) {
            JSONArray journal = document.optJSONArray("portfolioJournal");
            for (int i = journal == null ? -1 : journal.length() - 1; i >= 0; i--) {
                JSONObject point = journal.optJSONObject(i);
                if (point != null && point.optString("date").compareTo(periodEnd) <= 0) {
                    index(targets, point.optJSONArray("holdings"));
                    targets.values().removeIf(h -> !(h.optDouble("shares") > 0));
                    break;
                }
            }
        }
        index(targets, document.optJSONArray("assetHoldings"));
        holdings = new JSONArray(targets.values());
        needsUsd = targets.values().stream().anyMatch(MonthlyQuotes::isUsd) || hasUsdCash(document, settings);
        missing.addAll(targets.keySet());
        if (!targets.isEmpty()) missing.add("index:000001");
        if (needsUsd) missing.add("index:USDCNY");
        index(cache, document.optJSONArray("assetQuoteCache"));
        // 升级当月保留已有的更新行情，后台请求日期仍固定为月初前的周五。
        String latest = now.toLocalDate().with(TemporalAdjusters.previous(DayOfWeek.FRIDAY)).toString();
        missing.removeIf(key -> {
            JSONObject quote = cache.get(key);
            if (!fresh(quote)) return false;
            String date = quote.optString("periodEnd");
            return date.compareTo(periodEnd) >= 0 && date.compareTo(latest) <= 0;
        });
    }

    private static String key(JSONObject row) {
        return row.optString("assetType") + ":" + row.optString("code");
    }

    private static void index(Map<String, JSONObject> rows, JSONArray array) {
        if (array == null) return;
        for (int i = 0; i < array.length(); i++) {
            JSONObject row = array.optJSONObject(i);
            if (row != null && !row.optString("code").isEmpty()) rows.put(key(row), row);
        }
    }

    private static boolean isUsd(JSONObject row) {
        return "USD".equals(row.optString("currency")) || "us".equals(row.optString("market")) ||
            row.optString("code").matches(".*[A-Za-z].*");
    }

    private static Instant timestamp(String value) {
        try { return Instant.parse(value); }
        catch (DateTimeParseException ignored) { return null; }
    }

    // 与 cashBalance.ts 一致，普通账单只影响人民币余额。
    private static boolean hasUsdCash(JSONObject document, JSONObject settings) {
        JSONObject setting = settings.optJSONObject("cashBalanceSetting");
        if (setting == null || !Double.isFinite(setting.optDouble("amount"))) return false;
        Instant cutoff = timestamp(setting.optString("setAt"));
        if (cutoff == null) return false;
        double balance = 0;
        for (JSONObject trade : records(document, "assetTradeRecords").values()) {
            if (!isUsd(trade) || trade.optBoolean("cashVoided") || "pending".equals(trade.optString("status"))) continue;
            String settled = trade.optString("settledAt");
            Instant time = timestamp(settled.isEmpty() ? trade.optString("createdAt") : settled);
            if (time == null || !time.isAfter(cutoff)) continue;
            boolean explicit = !trade.isNull("cashAmount");
            double amount = trade.optDouble(explicit ? "cashAmount" : "amount");
            if (Double.isFinite(amount) && (explicit || amount > 0)) {
                balance += "sell".equals(trade.optString("tradeType")) ? amount : -amount;
            }
        }
        return balance != 0;
    }

    private boolean fresh(JSONObject quote) {
        if (quote == null || !quote.optString("error").isEmpty() || !(quote.optDouble("price") > 0)) return false;
        if ("fund".equals(quote.optString("assetType"))) {
            String provider = AssetQuoteClient.SOURCE_SINA.equals(source) ? "sina-fund" : "eastmoney-f10";
            if (!provider.equals(quote.optString("source"))) return false;
        }
        Instant synced = timestamp(quote.optString("syncedAt"));
        return synced != null && !synced.isBefore(start) && synced.isBefore(end);
    }

    // 在最新快照上合并，不能覆盖请求期间由前台修改或删除的报价。
    JSONArray merge(MonthlyQuotes request, JSONArray quotes) {
        if (!account.equals(request.account) || !source.equals(request.source) || !periodEnd.equals(request.periodEnd)) return null;
        boolean changed = false;
        for (int i = 0; i < quotes.length(); i++) {
            JSONObject quote = quotes.optJSONObject(i);
            if (!fresh(quote) || !periodEnd.equals(quote.optString("periodEnd"))) continue;
            String key = key(quote);
            if (!request.missing.contains(key) || !equal(cache.get(key), request.cache.get(key)) || !missing.remove(key)) continue;
            cache.put(key, quote);
            changed = true;
        }
        if (!changed) return null;
        for (JSONObject quote : cache.values()) {
            if (quote.optString("periodEnd").compareTo(periodEnd) < 0 && equal(quote, request.cache.get(key(quote)))) {
                put(quote, "changePercent", 0);
            }
        }
        return new JSONArray(cache.values());
    }
}
