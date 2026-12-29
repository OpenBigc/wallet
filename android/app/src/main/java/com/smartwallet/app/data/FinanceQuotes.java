package com.smartwallet.app.data;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import static com.smartwallet.app.data.SyncDocument.*;

final class FinanceQuotes {
    static JSONArray select(JSONObject document) {
        Set<String> symbols = new HashSet<>();
        for (JSONObject h : records(document, "assetHoldings").values()) {
            symbols.add(h.optString("assetType") + ":" + h.optString("code"));
        }
        symbols.add("index:USDCNY");
        JSONArray cache = document.optJSONArray("assetQuoteCache");
        JSONArray result = new JSONArray();
        for (int i = 0; cache != null && i < cache.length(); i++) {
            JSONObject q = cache.optJSONObject(i);
            if (q == null || !q.optString("error").isEmpty()) continue;
            String type = q.optString("assetType"), code = q.optString("code");
            if (!symbols.contains(type + ":" + code)) continue;
            double price = q.optDouble("price");
            if (!Double.isFinite(price) || price <= 0) continue;
            try {
                LocalDate period = LocalDate.parse(q.optString("periodEnd"));
                LocalDate date = LocalDate.parse(q.optString("quoteTime"));
                if (date.isAfter(period)) continue;
                Instant synced = Instant.parse(q.optString("syncedAt"));
                JSONObject row = new JSONObject();
                put(row, "assetType", type);
                put(row, "code", code);
                put(row, "price", price);
                put(row, "quoteDate", date.toString());
                put(row, "periodEnd", period.toString());
                put(row, "syncedAt", synced.toString());
                result.put(row);
            } catch (DateTimeParseException ignored) {
                // 旧版无周期或时间不完整的行情不参与估值。
            }
        }
        return result;
    }
}
