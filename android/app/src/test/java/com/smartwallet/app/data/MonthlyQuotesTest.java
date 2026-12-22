package com.smartwallet.app.data;

import java.time.ZonedDateTime;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;
import static com.smartwallet.app.data.SyncDocument.*;

public class MonthlyQuotesTest {
    private static final ZonedDateTime FIRST = ZonedDateTime.parse("2026-05-01T00:00:00+08:00");

    private JSONObject row(String type, String code) throws Exception {
        return new JSONObject().put("assetType", type).put("code", code);
    }

    private JSONObject quote(String type, String code) throws Exception {
        return row(type, code).put("periodEnd", "2026-04-24").put("price", 10)
            .put("source", "eastmoney-f10").put("syncedAt", "2026-04-30T16:00:00Z");
    }

    private JSONObject document() throws Exception {
        return new JSONObject().put("assetHoldings", new JSONArray().put(row("fund", "000123")))
            .put("assetQuoteCache", new JSONArray()).put("appSettings", new JSONObject());
    }

    private MonthlyQuotes plan(JSONObject document) {
        return new MonthlyQuotes("a", document, FIRST.plusDays(23));
    }

    @Test public void fridayFirstIsExcludedAndLateRunKeepsSameTarget() throws Exception {
        assertEquals("2026-04-24", new MonthlyQuotes("a", document(), FIRST).periodEnd);
        assertEquals("2026-04-24", plan(document()).periodEnd);
        assertEquals("2026-05-29", new MonthlyQuotes("a", document(), FIRST.plusMonths(1)).periodEnd);
        assertEquals("2025-12-26", new MonthlyQuotes("a", document(), FIRST.minusMonths(4)).periodEnd);
    }

    @Test public void localMonthBoundaryAndCompleteCacheSuppressFurtherRequests() throws Exception {
        JSONObject doc = document();
        JSONObject fund = quote("fund", "000123");
        doc.getJSONArray("assetQuoteCache").put(fund).put(quote("index", "000001"));
        assertTrue(plan(doc).missing.isEmpty());
        for (String stale : new String[]{"2026-04-30T15:59:59.999Z", "bad", "", "2026-06-01T00:00:00+08:00"}) {
            fund.put("syncedAt", stale);
            assertEquals(Set.of("fund:000123"), plan(doc).missing);
        }
        fund.put("syncedAt", "2026-05-01T00:00:00+08:00").put("periodEnd", "2026-04-17");
        assertFalse(plan(doc).missing.isEmpty());
    }

    @Test public void upgradeKeepsNewerCacheWithoutMovingRequestDate() throws Exception {
        JSONObject doc = document();
        JSONObject fund = quote("fund", "000123").put("periodEnd", "2026-05-08").put("syncedAt", "2026-05-09T12:00:00Z");
        doc.getJSONArray("assetQuoteCache").put(fund);
        MonthlyQuotes request = plan(doc);
        assertEquals("2026-04-24", request.periodEnd);
        assertEquals(Set.of("index:000001"), request.missing);
        JSONArray merged = plan(doc).merge(request, new JSONArray().put(quote("index", "000001")).put(quote("fund", "000123")));
        assertTrue(equal(fund, merged.getJSONObject(0)));
    }

    @Test public void onlyMissingQuotesRetriedAndFailuresDoNotClearCache() throws Exception {
        JSONObject doc = document();
        doc.getJSONArray("assetQuoteCache").put(quote("fund", "000123").put("periodEnd", "2026-03-27").put("changePercent", 9));
        MonthlyQuotes request = plan(doc);
        assertNull(plan(doc).merge(request, new JSONArray()));
        JSONArray partial = plan(doc).merge(request, new JSONArray().put(quote("index", "000001"))
            .put(quote("fund", "000123").put("error", "失败")).put(quote("fund", "000123").put("price", 0)));
        assertEquals(0, partial.getJSONObject(0).getInt("changePercent"));
        assertEquals("2026-03-27", partial.getJSONObject(0).getString("periodEnd"));
        doc.put("assetQuoteCache", partial);
        MonthlyQuotes retry = plan(doc);
        assertEquals(Set.of("fund:000123"), retry.missing);
        doc.put("assetQuoteCache", plan(doc).merge(retry, new JSONArray().put(quote("fund", "000123"))));
        assertTrue(plan(doc).missing.isEmpty());
    }

    @Test public void accountSourceAndMonthChangesRejectStaleResponses() throws Exception {
        JSONObject doc = document();
        MonthlyQuotes request = plan(doc);
        JSONArray result = new JSONArray().put(quote("fund", "000123")).put(quote("index", "000001"));
        assertNull(new MonthlyQuotes("b", doc, FIRST).merge(request, result));
        assertNull(new MonthlyQuotes("a", doc, FIRST.plusMonths(1)).merge(request, result));
        doc.getJSONObject("appSettings").put("fundQuoteSource", "sina");
        assertNull(plan(doc).merge(request, result));
        doc.put("assetQuoteCache", result);
        assertEquals(Set.of("fund:000123"), plan(doc).missing);
        result.getJSONObject(0).put("source", "sina-fund");
        assertTrue(plan(doc).missing.isEmpty());
    }

    @Test public void concurrentChangesAndRemovedHoldingsSurviveResponse() throws Exception {
        JSONObject doc = document();
        MonthlyQuotes request = plan(doc);
        doc.put("transactions", new JSONArray().put(new JSONObject().put("id", "new")));
        doc.getJSONArray("assetQuoteCache").put(quote("fund", "000123").put("price", 42));
        JSONObject before = copy(doc);
        JSONArray result = new JSONArray().put(quote("fund", "000123")).put(quote("index", "000001"));
        JSONArray merged = plan(doc).merge(request, result);
        assertEquals(42, merged.getJSONObject(0).getInt("price"));
        assertTrue(equal(before, doc));
        doc.put("assetHoldings", new JSONArray());
        assertNull(plan(doc).merge(request, result));
    }

    @Test public void journalBasisOnlyNeededBeforeForegroundSnapshot() throws Exception {
        JSONObject doc = document();
        doc.put("portfolioJournal", new JSONArray().put(new JSONObject().put("date", "2026-04-24")
            .put("holdings", new JSONArray().put(row("stock", "AAPL").put("shares", 1)))));
        assertEquals(Set.of("fund:000123", "stock:AAPL", "index:000001", "index:USDCNY"), plan(doc).missing);
        doc.put("assetPerformanceHistory", new JSONArray().put(new JSONObject().put("date", "2026-04-24")));
        assertEquals(Set.of("fund:000123", "index:000001"), plan(doc).missing);
    }

    @Test public void cashOnlyNeedsRateForNonzeroSettledUsdAfterCutoff() throws Exception {
        JSONObject doc = document().put("assetHoldings", new JSONArray());
        assertTrue(plan(doc).missing.isEmpty());
        doc.getJSONObject("appSettings").put("cashBalanceSetting", new JSONObject().put("amount", 0).put("setAt", "2026-04-01T00:00:00Z"));
        JSONObject sell = row("stock", "AAPL").put("id", "s").put("tradeType", "sell").put("cashAmount", 12)
            .put("createdAt", "2026-03-20T00:00:00Z").put("settledAt", "2026-04-02T00:00:00Z");
        doc.put("assetTradeRecords", new JSONArray().put(sell));
        assertEquals(Set.of("index:USDCNY"), plan(doc).missing);
        sell.put("cashVoided", true);
        assertTrue(plan(doc).missing.isEmpty());
        sell.put("cashVoided", false);
        doc.getJSONArray("assetTradeRecords").put(copy(sell).put("id", "b").put("tradeType", "buy"));
        assertTrue(plan(doc).missing.isEmpty());
    }
}
