package com.smartwallet.app.data;
import org.junit.Test;
import static org.junit.Assert.*;
import org.json.*;
import static com.smartwallet.app.data.SyncDocument.*;

public class SyncDocumentTest {
    private JSONObject tx(String id,int amount) throws Exception {
        return new JSONObject().put("id",id).put("amount",amount);
    }
    @Test public void captureLogsSyncAllowlistAndKeepDeviceImagePaths() throws Exception {
        JSONObject local = new JSONObject().put("captureLogs", new JSONArray().put(new JSONObject()
            .put("id","same").put("capturedAt","2026-12-20T10:00:00Z").put("triggerType","automatic")
            .put("triggerRule","payment-page").put("status","success").put("imagePath","/private/device-a.jpg").put("responseBodyRaw","private")));
        JSONObject cloud = cloudOnly(local);
        String serialized = cloud.toString();
        assertTrue(serialized.contains("triggerRule"));
        assertFalse(serialized.contains("imagePath"));
        assertFalse(serialized.contains("responseBodyRaw"));
        assertFalse(serialized.contains("summary"));
        assertFalse(serialized.contains("merchantName"));
        JSONObject remote = new JSONObject().put("captureLogs",new JSONArray()
            .put(new JSONObject().put("id","same").put("capturedAt","2026-12-20T10:00:00Z").put("triggerType","automatic").put("triggerRule","payment-page").put("status","success"))
            .put(new JSONObject().put("id","other").put("capturedAt","2026-12-20T11:00:00Z").put("triggerType","manual").put("status","failed")));
        mergeCaptureLogs(remote, local);
        assertEquals("private",records(remote,"captureLogs").get("same").getString("responseBodyRaw"));
        assertEquals("/private/device-a.jpg", records(remote,"captureLogs").get("same").getString("imagePath"));
        assertFalse(records(remote,"captureLogs").get("other").has("imagePath"));
    }
    @Test public void captureLogRetentionDoesNotCreateRemoteTombstones() throws Exception {
        JSONObject base = new JSONObject().put("captureLogs", new JSONArray().put(new JSONObject()
            .put("id","old").put("capturedAt","2026-12-19").put("triggerType","manual").put("status","success")));
        JSONObject next = new JSONObject().put("captureLogs", new JSONArray());
        JSONObject result=apply(base,localEdits(diff(base,next),false),true);
        assertEquals(0,records(result,"captureLogs").size());
        assertEquals(0,cloudDiff(base,result,true).length());
        assertEquals(0,cloudDiff(next,base,false).length());
        assertEquals(1,cloudDiff(next,base,true).length());
        JSONObject ledger = new JSONObject().put("transactions",new JSONArray().put(tx("delete",1)));
        assertEquals(1,cloudDiff(ledger,apply(ledger,localEdits(diff(ledger,next),true),true),false).length());
        assertEquals(0,localEdits(diff(ledger,next),false).length());
    }
    @Test public void missingCloudLogsStayOnDeviceDuringPull() throws Exception {
        JSONObject local=new JSONObject().put("captureLogs",new JSONArray()
            .put(new JSONObject().put("id","local-success").put("capturedAt","2026-12-20T10:00:00Z").put("status","success").put("triggerType","manual").put("imagePath","/device/private.jpg")));
        JSONObject cloud=new JSONObject().put("captureLogs",new JSONArray());
        mergeCaptureLogs(cloud,local);
        JSONObject restored=records(cloud,"captureLogs").get("local-success");
        assertNotNull(restored);
        assertEquals("/device/private.jpg",restored.getString("imagePath"));
    }
    @Test public void newestFiftySurvivePullAndLocalSave() throws Exception {
        JSONObject cloud=new JSONObject();JSONArray logs=new JSONArray();
        for(int i=0;i<51;i++) logs.put(new JSONObject().put("id","log"+i).put("status","failed")
            .put("capturedAt","2026-12-20T10:"+String.format(java.util.Locale.US,"%02d",i)+":00Z"));
        cloud.put("captureLogs",logs);
        JSONObject view=copy(cloud);
        mergeCaptureLogs(view,new JSONObject());
        assertEquals(50,records(view,"captureLogs").size());
        assertEquals("log50",view.getJSONArray("captureLogs").getJSONObject(0).getString("id"));
        assertEquals(0,cloudDiff(cloud,view,true).length());
        assertTrue(equal(view,applyLocalEdits(new JSONObject(),diff(new JSONObject(),cloud),false)));
    }
    @Test public void captureLogCloudDiffIgnoresLocalOnlyChanges() throws Exception {
        JSONObject before = new JSONObject().put("captureLogs", new JSONArray().put(new JSONObject()
            .put("id","one").put("capturedAt","2026-12-19").put("triggerType","manual").put("status","success").put("imagePath","/a")));
        JSONObject after = copy(before);
        records(after,"captureLogs").get("one").put("imagePath","/b");
        assertEquals(0, cloudDiff(before,after,true).length());
    }

    @Test public void stalePageDoesNotEraseBackgroundRecord() throws Exception {
        JSONObject base=new JSONObject().put("transactions",new JSONArray().put(tx("old",1)));
        JSONObject next=copy(base);next.getJSONArray("transactions").put(tx("manual",2));
        JSONObject live=copy(base);live.getJSONArray("transactions").put(tx("capture",3));
        JSONObject result=apply(live,diff(base,next),true);
        assertEquals(3,result.getJSONArray("transactions").length());
        assertTrue(records(result,"transactions").containsKey("capture"));
    }
    @Test public void deletedRecordIsRemovedAndKeysCompareWithoutOrder() throws Exception {
        assertTrue(equal(new JSONObject("{\"a\":1,\"b\":2}"),new JSONObject("{\"b\":2,\"a\":1.0}")));
        JSONObject base=new JSONObject().put("transactions",new JSONArray().put(tx("old",1)));
        JSONObject next=new JSONObject().put("transactions",new JSONArray());
        assertEquals(0,apply(base,diff(base,next),false).getJSONArray("transactions").length());
        assertEquals(0,withoutDeletions(diff(base,next)).length());
    }
    @Test public void duplicateIdsFailBeforePersistence() throws Exception {
        JSONObject bad=new JSONObject().put("transactions",new JSONArray().put(tx("same",1)).put(tx("same",2)));
        try{diff(new JSONObject(),bad);fail("应拒绝重复编号");}catch(IllegalArgumentException expected){}
    }
    @Test public void pendingPurchaseAddsToNewServerPosition() throws Exception {
        JSONObject before=new JSONObject("{\"assetHoldings\":[{\"id\":\"h\",\"shares\":10,\"costAmount\":100}],\"assetTradeRecords\":[]}");
        JSONObject after=new JSONObject("{\"assetHoldings\":[{\"id\":\"h\",\"shares\":12,\"costAmount\":120}],\"assetTradeRecords\":[{\"id\":\"t\",\"holdingId\":\"h\",\"shares\":2,\"amount\":20,\"tradeType\":\"buy\",\"status\":\"completed\"}]}");
        JSONObject cloud=new JSONObject("{\"assetHoldings\":[{\"id\":\"h\",\"shares\":20,\"costAmount\":200}],\"assetTradeRecords\":[]}");
        JSONObject op=new JSONObject().put("mode","mutate").put("changes",diff(before,after));
        JSONObject result=overlay(cloud,op);
        assertEquals(22,result.getJSONArray("assetHoldings").getJSONObject(0).getDouble("shares"),0.0001);
        assertEquals(220,result.getJSONArray("assetHoldings").getJSONObject(0).getDouble("costAmount"),0.0001);
        assertEquals(22,overlay(result,op).getJSONArray("assetHoldings").getJSONObject(0).getDouble("shares"),0.0001);
    }

    @Test public void cashCorrectionAndDeletionDoNotReplayCompletedTrade() throws Exception {
        JSONObject before = new JSONObject("{\"assetHoldings\":[{\"id\":\"h\",\"shares\":12,\"costAmount\":120}],\"assetTradeRecords\":[{\"id\":\"t\",\"holdingId\":\"h\",\"shares\":2,\"amount\":20,\"tradeType\":\"buy\",\"status\":\"completed\"}]}");
        JSONObject edited = copy(before);
        records(edited, "assetTradeRecords").get("t").put("cashAmount", 18);
        JSONObject corrected = overlay(before, new JSONObject().put("changes", diff(before, edited)));
        assertEquals(18, records(corrected, "assetTradeRecords").get("t").getInt("cashAmount"));
        JSONObject deleted = copy(corrected);
        records(deleted, "assetTradeRecords").get("t").put("cashVoided", true);
        JSONObject result = overlay(corrected, new JSONObject().put("changes", diff(corrected, deleted)));
        assertTrue(records(result, "assetTradeRecords").get("t").getBoolean("cashVoided"));
        assertEquals(12, records(result, "assetHoldings").get("h").getInt("shares"));
    }

    @Test public void initialHoldingAlreadyIncludesItsTrade() throws Exception {
        JSONObject empty = new JSONObject();
        JSONObject captured = new JSONObject("{\"assetHoldings\":[{\"id\":\"h\",\"shares\":2,\"costAmount\":20}],\"assetTradeRecords\":[{\"id\":\"t\",\"holdingId\":\"h\",\"shares\":2,\"amount\":20,\"tradeType\":\"buy\",\"status\":\"completed\"}]}");
        JSONObject operation = new JSONObject().put("changes", diff(empty, captured));
        JSONObject view = overlay(empty, operation);
        assertEquals(2, records(view, "assetHoldings").get("h").getInt("shares"));
        assertEquals(20, records(view, "assetHoldings").get("h").getInt("costAmount"));
        assertEquals(1, records(view, "assetTradeRecords").size());
        assertEquals(2, records(overlay(view, operation), "assetHoldings").get("h").getInt("shares"));
    }
}
