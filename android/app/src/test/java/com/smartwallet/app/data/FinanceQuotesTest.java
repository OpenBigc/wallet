package com.smartwallet.app.data;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class FinanceQuotesTest {
    @Test public void onlyValidHeldQuotesAndExchangeRate() throws Exception {
        JSONObject document = new JSONObject().put("assetHoldings",
            new JSONArray().put(new JSONObject().put("id","h").put("assetType","stock").put("code","ABC")));
        JSONObject q = new JSONObject().put("assetType","stock").put("code","ABC")
            .put("price",10).put("quoteTime","2026-01-02").put("periodEnd","2026-01-02")
            .put("syncedAt","2026-01-03T00:00:00Z").put("name","private");
        document.put("assetQuoteCache", new JSONArray().put(q)
            .put(SyncDocument.copy(q).put("code","OTHER"))
            .put(SyncDocument.copy(q).put("error","failed"))
            .put(SyncDocument.copy(q).put("quoteTime",""))
            .put(SyncDocument.copy(q).put("price",0))
            .put(SyncDocument.copy(q).put("assetType","index").put("code","USDCNY")));
        JSONArray result = FinanceQuotes.select(document);
        assertEquals(2, result.length());
        assertEquals("ABC",result.getJSONObject(0).getString("code"));
        assertEquals(6,result.getJSONObject(0).length());
        assertFalse(result.toString().contains("private"));
        assertEquals("USDCNY",result.getJSONObject(1).getString("code"));
    }
}
