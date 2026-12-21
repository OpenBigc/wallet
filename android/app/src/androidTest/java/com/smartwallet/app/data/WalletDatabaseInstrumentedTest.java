package com.smartwallet.app.data;
import android.content.Context;
import android.database.Cursor;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.*;
import org.junit.runner.RunWith;
import org.json.*;
import java.nio.file.Files;
import java.io.File;
import java.util.UUID;
import static org.junit.Assert.*;
import static com.smartwallet.app.data.SyncDocument.*;

@RunWith(AndroidJUnit4.class)
public class WalletDatabaseInstrumentedTest {
    private WalletDatabase data;private String account;private String previous;
    @Before public void setup(){
        data=WalletDatabase.get(ApplicationProvider.getApplicationContext());previous=data.activeAccount();
        account="instrument-"+UUID.randomUUID();data.ensure(account);
    }
    @After public void cleanup(){
        data.activate(previous);
        androidx.work.WorkManager.getInstance(ApplicationProvider.getApplicationContext()).cancelUniqueWork("wallet-sync-"+account);
        androidx.work.WorkManager.getInstance(ApplicationProvider.getApplicationContext()).cancelUniqueWork("wallet-periodic-"+account);
        for(String table:new String[]{"accounts","outbox","snapshots","recovery","requests"})data.getWritableDatabase().delete(table,"account=?",new String[]{account});
    }
    private JSONObject tx(String id) throws Exception{
        return new JSONObject().put("id",id).put("amount",8).put("type","expense").put("categoryId","food").put("date","2026-09-04").put("note","");
    }
    @Test public void writeAndOutboxAreAtomicAndSurviveRead() throws Exception{
        JSONObject base=data.load(account),next=copy(base);
        next.getJSONArray("transactions").put(tx("a"));
        data.save(account,next,"mutate");
        assertEquals(1,data.pendingCount(account));assertEquals(1,data.load(account).getJSONArray("transactions").length());
        JSONObject bad=data.load(account);bad.getJSONArray("transactions").put(tx("a"));
        try{data.save(account,bad,"mutate");fail();}catch(IllegalArgumentException expected){}
        assertEquals(1,data.pendingCount(account));assertEquals(1,data.load(account).getJSONArray("transactions").length());
        JSONObject older=copy(base);older.getJSONArray("transactions").put(tx("b"));
        data.save(account,older,"mutate");
        assertEquals(2,data.pendingCount(account));assertEquals(2,data.load(account).getJSONArray("transactions").length());
    }
    @Test public void offlineRetryAndRepeatedReceiveKeepQueuedChangesAndTradeEffectsOnce() throws Exception {
        JSONObject base=data.load(account);
        base.getJSONArray("assetHoldings").put(new JSONObject().put("id","holding").put("shares",10).put("costAmount",100));
        data.save(account,base,"mutate");
        JSONObject edited=data.load(account);
        edited.getJSONArray("assetHoldings").getJSONObject(0).put("shares",12).put("costAmount",120);
        edited.getJSONArray("assetTradeRecords").put(new JSONObject().put("id","trade").put("holdingId","holding")
            .put("shares",2).put("amount",20).put("tradeType","buy").put("status","completed"));
        data.save(account,edited,"mutate");
        int queued=data.pendingCount(account);
        JSONObject cloud=cloudOnly(WalletDefaults.defaultStore());
        cloud.getJSONArray("assetHoldings").put(new JSONObject().put("id","holding").put("shares",10).put("costAmount",100));

        // 模拟断网期间同步未获确认：未确认操作留在 outbox，可在重试时再次发送。
        assertTrue(queued>0);
        data.receive(account,cloud,1,1);
        assertEquals(queued,data.pendingCount(account));
        JSONObject once=data.load(account);
        assertEquals(12,records(once,"assetHoldings").get("holding").getDouble("shares"),0.0001);
        data.receive(account,cloud,1,1);
        JSONObject twice=data.load(account);
        assertEquals(queued,data.pendingCount(account));
        assertEquals(12,records(twice,"assetHoldings").get("holding").getDouble("shares"),0.0001);
        assertEquals(1,records(twice,"assetTradeRecords").size());
    }

    @Test public void syncDocumentPerformanceBenchmarkReportsTimings() throws Exception {
        for (int size : new int[]{100, 1000, 5000}) {
            JSONObject before=new JSONObject(),after=new JSONObject();
            JSONArray oldRows=new JSONArray(),newRows=new JSONArray();
            for(int i=0;i<size;i++) {
                JSONObject row=tx("bench-"+i);
                oldRows.put(row);newRows.put(copy(row));
            }
            newRows.getJSONObject(size-1).put("amount",99);
            before.put("transactions",oldRows);after.put("transactions",newRows);
            long start=System.nanoTime();JSONArray changes=diff(before,after);long diffNanos=System.nanoTime()-start;
            JSONObject applied;
            start=System.nanoTime();applied=apply(before,changes,true);long applyNanos=System.nanoTime()-start;
            JSONObject operation=new JSONObject().put("mode","mutate").put("changes",changes);
            start=System.nanoTime();JSONObject overlaid=overlay(before,operation);long overlayNanos=System.nanoTime()-start;
            assertTrue(equal(after,applied));assertTrue(equal(after,overlaid));
            android.util.Log.i("WalletSyncBenchmark", "records="+size+" diffNs="+diffNanos+" applyNs="+applyNanos+" overlayNs="+overlayNanos);
        }
    }

    @Test public void incomingDataRetainsPendingAndEncryptsModelKey() throws Exception{
        JSONObject local=data.load(account);local.getJSONArray("transactions").put(tx("offline"));
        local.getJSONObject("llmConfig").put("apiKey","instrument-secret");
        data.save(account,local,"mutate");
        JSONObject cloud=cloudOnly(WalletDefaults.defaultStore());cloud.getJSONArray("transactions").put(tx("remote"));
        data.receive(account,cloud,1,15);
        assertEquals(2,data.load(account).getJSONArray("transactions").length());
        assertEquals("instrument-secret",data.load(account).getJSONObject("llmConfig").getString("apiKey"));
        try(Cursor c=data.getReadableDatabase().rawQuery("SELECT document FROM accounts WHERE account=?",new String[]{account})){
            c.moveToFirst();assertFalse(c.getString(0).contains("instrument-secret"));
        }
        data.staleEpoch(account);assertEquals(1,data.number(account,"suspended"));
        assertEquals(2,data.recovery(account).getJSONArray("transactions").length());
    }
    @Test public void existingJsonCollectionsArePreserved() throws Exception{
        Context context=ApplicationProvider.getApplicationContext();
        File old=new File(context.getFilesDir(),"wallet-store.json");
        if(!old.exists())return;
        JSONObject source=new JSONObject(new String(Files.readAllBytes(old.toPath()),java.nio.charset.StandardCharsets.UTF_8));
        JSONObject migrated=data.load(WalletDatabase.LOCAL_ACCOUNT);
        if(!equal(source.opt("transactions"),migrated.opt("transactions"))) {
            try{migrated=data.recovery(WalletDatabase.LOCAL_ACCOUNT);}catch(IllegalStateException ignored){}
        }
        for(String kind:KINDS)assertTrue("迁移字段 "+kind,equal(source.opt(kind),migrated.opt(kind)));
        for(String kind:new String[]{"captureLogs","assetQuoteCache"})
            assertTrue("迁移字段 "+kind,equal(source.opt(kind),migrated.opt(kind)));
    }
    @Test public void pageSnapshotCannotDeleteCloudRecordWithoutExplicitDelete() throws Exception{
        JSONObject withRecord=data.load(account);withRecord.getJSONArray("transactions").put(tx("kept"));
        data.save(account,withRecord,"mutate");
        JSONObject stale=data.load(account);stale.put("transactions",new JSONArray());
        data.save(account,stale,"mutate");
        assertTrue(records(data.load(account),"transactions").containsKey("kept"));
        data.save(account,stale,"mutate",true);
        assertFalse(records(data.load(account),"transactions").containsKey("kept"));
    }
    @Test public void editingBillPreservesItsOriginalBookingTime() throws Exception {
        Context context = ApplicationProvider.getApplicationContext();
        WalletRepository repository = WalletRepository.forAccount(context, account);
        JSONObject base = data.load(account);
        base.getJSONArray("transactions").put(tx("legacy"));
        base.getJSONArray("transactions").put(tx("dated").put("createdAt", "2026-09-04T01:00:00Z"));
        data.save(account, base, "mutate");

        JSONObject legacy = repository.upsertTransaction(tx("legacy").put("amount", 20));
        assertFalse(records(legacy, "transactions").get("legacy").has("createdAt"));

        JSONObject edited = repository.upsertTransaction(tx("dated").put("createdAt", "2026-09-04T02:00:00Z"));
        assertEquals("2026-09-04T01:00:00Z", records(edited, "transactions").get("dated").getString("createdAt"));

        JSONObject created = repository.upsertTransaction(tx("new"));
        assertTrue(records(created, "transactions").get("new").has("createdAt"));
    }

    @Test public void bindMigratesOnlyMissingLogsOnce() throws Exception {
        Context app=ApplicationProvider.getApplicationContext();
        String name=account+".db";
        Context isolated=new android.content.ContextWrapper(app) {
            @Override public Context getApplicationContext() { return this; }
            @Override public android.content.SharedPreferences getSharedPreferences(String key,int mode) {
                return app.getSharedPreferences(account+key,mode);
            }
        };
        isolated.getSharedPreferences("cloud-state",0).edit().putBoolean("legacyMigrated",true).commit();
        try(WalletDatabase db=new WalletDatabase(isolated,name)) {
            db.ensure(WalletDatabase.LOCAL_ACCOUNT);
            JSONObject local=db.load(WalletDatabase.LOCAL_ACCOUNT);
            JSONObject log=new JSONObject().put("id","only-local").put("capturedAt","2026-12-20T10:00:00Z")
                .put("triggerType","automatic").put("triggerRule","remembered-page").put("status","failed")
                .put("imagePath","/private/device.jpg");
            local.getJSONArray("captureLogs").put(log).put(copy(log).put("id","shared"));
            db.save(WalletDatabase.LOCAL_ACCOUNT,local,"mutate");
            assertTrue(db.hasLocalData());
            JSONObject cloud=cloudOnly(WalletDefaults.defaultStore()).put("supportsCaptureLogs",true);
            cloud.getJSONArray("captureLogs").put(copy(log).put("id","shared").put("status","success").put("imagePath",(Object)null));
            JSONObject session=new JSONObject().put("user",new JSONObject().put("id",account).put("username","test"));
            db.bind(session,cloud,1,1,true);
            db.receive(account,cloud,1,2);
            JSONObject shared=records(db.load(account),"captureLogs").get("shared");
            assertEquals("success",shared.getString("status"));
            assertEquals("/private/device.jpg",shared.getString("imagePath"));
            assertTrue(records(db.load(account),"captureLogs").containsKey("only-local"));
            JSONArray pending=db.pending(account);
            assertFalse(pending.toString().contains("imagePath"));
            int uploads=0;
            for(int i=0;i<pending.length();i++) {
                JSONArray changes=pending.getJSONObject(i).getJSONArray("changes");
                for(int j=0;j<changes.length();j++) {
                    JSONObject change=changes.getJSONObject(j);
                    if(!"captureLogs".equals(change.getString("kind"))) continue;
                    assertEquals("only-local",change.getString("id"));
                    uploads++;
                }
            }
            assertEquals(1,uploads);
        } finally {
            app.deleteDatabase(name);
            app.deleteSharedPreferences(account+"cloud-state");
            app.deleteSharedPreferences(account+"cloud-secrets");
        }
    }

    @Test public void firstCloudSupportMigratesCaptureLogsWithoutDevicePaths() throws Exception {
        JSONObject local=data.load(account);
        JSONObject log=new JSONObject().put("id","legacy-capture").put("capturedAt","2026-12-20T10:00:00Z")
            .put("status","success").put("triggerType","automatic").put("triggerRule","payment-page")
            .put("imagePath","/private/device/image.jpg");
        local.getJSONArray("captureLogs").put(log);
        data.save(account,local,"mutate");
        JSONObject cloud=cloudOnly(WalletDefaults.defaultStore());cloud.put("supportsCaptureLogs",true);
        data.receive(account,cloud,1,1);
        assertTrue(records(data.load(account),"captureLogs").containsKey("legacy-capture"));
        boolean found=false;
        for(int i=0;i<data.pending(account).length();i++) {
            String serialized=data.pending(account).getJSONObject(i).toString();
            if(serialized.contains("legacy-capture")) { found=true; assertFalse(serialized.contains("private/device/image.jpg")); }
        }
        assertTrue("首次云端能力协商应排队补传识别记录",found);
    }

    @Test public void capturedRepositoryRemainsBoundAcrossAccountSwitch() throws Exception{
        Context context=ApplicationProvider.getApplicationContext();
        data.activate(account);WalletRepository captured=WalletRepository.getInstance(context);
        data.activate(previous);captured.upsertTransaction(tx("capture-bound"));
        assertTrue(records(data.load(account),"transactions").containsKey("capture-bound"));
        assertFalse(records(data.load(previous),"transactions").containsKey("capture-bound"));
    }
}
