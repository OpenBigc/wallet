package com.smartwallet.app.data;

import java.util.*;
import org.json.*;

/** 协议与展示快照的转换，旧格式仅在数据库首次迁移时读取。 */
public final class SyncDocument {
    public static final String[] KINDS = {"transactions","categories","recurringProfiles","assetHoldings",
        "assetRecurringPlans","assetPerformanceHistory","assetTradeRecords","captureLogs","appSettings","llmConfig"};
    public static final String[] LOCAL = {"assetQuoteCache","autoBookkeepingSettings","portfolioJournal"};
    public static JSONObject copy(JSONObject value) {
        try { return new JSONObject(value.toString()); } catch(Exception e) { throw new IllegalArgumentException(e); }
    }
    public static void put(JSONObject value, String key, Object child) {
        try { value.put(key, child == null ? JSONObject.NULL : child); } catch(JSONException e) { throw new IllegalArgumentException(e); }
    }
    public static String id(String kind, JSONObject value) {
        return kind.equals("assetPerformanceHistory") ? value.optString("date") : value.optString("id");
    }
    public static boolean singleton(String kind) { return kind.equals("appSettings") || kind.equals("llmConfig"); }
    private static final List<String> CAPTURE_CLOUD_FIELDS = Arrays.asList(
        "id", "capturedAt", "triggerType", "triggerRule", "status", "failureStage", "amount", "transactionId");
    private static JSONObject captureCloudValue(JSONObject value) {
        JSONObject safe = new JSONObject();
        for (String field : CAPTURE_CLOUD_FIELDS) if (!value.isNull(field)) put(safe, field, value.opt(field));
        String rule = safe.optString("triggerRule");
        if ("payment-page".equals(rule) || "remembered-page".equals(rule)) put(safe, "triggerType", "automatic");
        else safe.remove("triggerRule");
        if (safe.optString("triggerType").isEmpty()) safe.remove("triggerType");
        return safe;
    }
    private static void storeRecentLogs(JSONObject target, List<JSONObject> logs) {
        logs.sort((a,b) -> b.optString("capturedAt").compareTo(a.optString("capturedAt")));
        put(target, "captureLogs", new JSONArray(logs.subList(0, Math.min(logs.size(), WalletRepository.MAX_CAPTURE_LOGS))));
    }
    public static void mergeCaptureLogs(JSONObject merged, JSONObject local) {
        Map<String, JSONObject> previous = records(local, "captureLogs");
        List<JSONObject> logs = new ArrayList<>();
        for (JSONObject remote : records(merged, "captureLogs").values()) {
            JSONObject old = previous.remove(remote.optString("id"));
            JSONObject log = old == null ? new JSONObject() : copy(old);
            JSONObject safe = captureCloudValue(remote);
            for (String field : CAPTURE_CLOUD_FIELDS) {
                if (safe.has(field)) put(log, field, safe.opt(field));
                else log.remove(field);
            }
            logs.add(log);
        }
        // 云端当前无此记录时保留本机副本，避免首次关联、远端剪枝或格式升级造成丢失。
        logs.addAll(previous.values());
        storeRecentLogs(merged, logs);
    }
    public static Map<String,JSONObject> records(JSONObject snapshot,String kind) {
        Map<String,JSONObject> result=new LinkedHashMap<>();
        if(singleton(kind)) {
            if(snapshot.optJSONObject(kind)!=null) result.put("singleton",snapshot.optJSONObject(kind));
        } else {
            JSONArray values=snapshot.optJSONArray(kind);
            if(values!=null) for(int i=0;i<values.length();i++) {
                JSONObject value=values.optJSONObject(i);
                if(value==null || id(kind,value).isEmpty()) throw new IllegalArgumentException("记录编号缺失");
                if(result.put(id(kind,value),value)!=null) throw new IllegalArgumentException("记录编号重复");
            }
        }
        return result;
    }
    public static boolean equal(Object a,Object b) {
        if(a==b) return true;
        if(a==null || b==null) return false;
        if(a instanceof JSONObject && b instanceof JSONObject) {
            JSONObject x=(JSONObject)a,y=(JSONObject)b;
            if(x.length()!=y.length()) return false;
            Iterator<String> keys=x.keys();
            while(keys.hasNext()) { String k=keys.next(); if(!y.has(k)||!equal(x.opt(k),y.opt(k)))return false; }
            return true;
        }
        if(a instanceof JSONArray && b instanceof JSONArray) {
            JSONArray x=(JSONArray)a,y=(JSONArray)b;
            if(x.length()!=y.length())return false;
            for(int i=0;i<x.length();i++)if(!equal(x.opt(i),y.opt(i)))return false;
            return true;
        }
        if(a instanceof Number && b instanceof Number) return Double.compare(((Number)a).doubleValue(),((Number)b).doubleValue())==0;
        return a.equals(b);
    }
    public static JSONArray diff(JSONObject base,JSONObject next) {
        JSONArray changes=new JSONArray();
        for(String kind:KINDS) {
            Map<String,JSONObject> before=records(base,kind),after=records(next,kind);
            Set<String> ids=new LinkedHashSet<>(before.keySet());ids.addAll(after.keySet());
            for(String id:ids) {
                JSONObject old=before.get(id),value=after.get(id);
                if(equal(old,value))continue;
                JSONObject change=new JSONObject();
                put(change,"kind",kind);put(change,"id",id);put(change,"value",value);
                JSONArray fields=new JSONArray();
                Set<String> keys=new LinkedHashSet<>();
                if(old!=null)old.keys().forEachRemaining(keys::add);
                if(value!=null)value.keys().forEachRemaining(keys::add);
                for(String k:keys)if(!equal(old==null?null:old.opt(k),value==null?null:value.opt(k)))fields.put(k);
                put(change,"fields",fields);changes.put(change);
            }
        }
        return changes;
    }
    public static JSONObject applyLocalEdits(JSONObject current, JSONArray changes, boolean allowDeletes) {
        JSONObject merged=apply(current, localEdits(changes,allowDeletes),true);
        if (merged.has("captureLogs")) storeRecentLogs(merged,new ArrayList<>(records(merged,"captureLogs").values()));
        return merged;
    }
    public static JSONArray localEdits(JSONArray changes, boolean allowDeletes) {
        JSONArray result=new JSONArray();
        for(int i=0;i<changes.length();i++) {
            JSONObject change=changes.optJSONObject(i);
            if(change!=null&&(allowDeletes||change.optJSONObject("value")!=null||change.optString("kind").equals("captureLogs")))result.put(change);
        }
        return result;
    }
    public static JSONArray withoutDeletions(JSONArray changes) {
        JSONArray result=new JSONArray();
        for(int i=0;i<changes.length();i++) {
            JSONObject change=changes.optJSONObject(i);
            if(change!=null&&change.optJSONObject("value")!=null)result.put(change);
        }
        return result;
    }
    public static JSONObject apply(JSONObject source,JSONArray changes,boolean fieldMerge) {
        JSONObject result=copy(source);
        for(int i=0;i<changes.length();i++) {
            JSONObject c=changes.optJSONObject(i);String kind=c.optString("kind"),id=c.optString("id");
            JSONObject value=c.optJSONObject("value");
            Map<String,JSONObject> values=records(result,kind);
            if(value!=null && fieldMerge && values.containsKey(id) && c.optJSONArray("fields")!=null) {
                JSONObject merged=copy(values.get(id));JSONArray fields=c.optJSONArray("fields");
                for(int f=0;f<fields.length();f++) {
                    String key=fields.optString(f);
                    if(value.has(key))put(merged,key,value.opt(key));else merged.remove(key);
                }
                value=merged;
            }
            if(value==null)values.remove(id);else values.put(id,copy(value));
            if(singleton(kind)) put(result,kind,value==null?new JSONObject():value);
            else {
                JSONArray array=new JSONArray();
                for(JSONObject item:values.values())array.put(item);
                put(result,kind,array);
            }
        }
        return result;
    }
    // 识别记录仅做本地留存裁剪，绝不把淘汰记录当作云端删除。
    public static JSONArray cloudDiff(JSONObject base, JSONObject next, boolean supportsLogs) {
        JSONArray changes = diff(cloudOnly(base), cloudOnly(next)), result = new JSONArray();
        for (int i = 0; i < changes.length(); i++) {
            JSONObject change = changes.optJSONObject(i);
            if ("captureLogs".equals(change.optString("kind")) && (!supportsLogs || change.isNull("value"))) continue;
            result.put(change);
        }
        return result;
    }
    private static boolean canSyncLog(JSONObject log) {
        String rule=log.optString("triggerRule"), type=log.optString("triggerType");
        return log.optString("id").length() <= 200 && log.optString("capturedAt").matches("\\d{4}-\\d{2}-\\d{2}(T.*)?")
            && log.optString("status").matches("processing|success|failed")
            && type.matches("manual|automatic|")
            && (rule.isEmpty() || ((rule.equals("payment-page") || rule.equals("remembered-page")) && type.equals("automatic")));
    }
    public static JSONObject cloudOnly(JSONObject snapshot) {
        JSONObject out=new JSONObject();
        for(String kind:KINDS)if(snapshot.has(kind)) {
            if (kind.equals("captureLogs")) {
                JSONArray logs = new JSONArray();
                for (JSONObject log : records(snapshot, kind).values()) {
                    // 不为旧版缺失字段伪造时间、状态或触发来源。
                    if (!canSyncLog(log)) continue;
                    logs.put(captureCloudValue(log));
                }
                put(out, kind, logs);
            } else put(out,kind,snapshot.opt(kind));
        }
        return out;
    }
    public static JSONObject overlay(JSONObject source, JSONObject operation) {
        JSONArray changes=operation.optJSONArray("changes");
        if(changes==null)return source;
        if(!operation.optString("mode","mutate").equals("mutate")) {
            JSONArray missing=new JSONArray();
            for(int i=0;i<changes.length();i++) {
                JSONObject c=changes.optJSONObject(i);
                if(!records(source,c.optString("kind")).containsKey(c.optString("id")))missing.put(c);
            }
            return apply(source,missing,false);
        }
        JSONObject result=copy(source);
        Set<String> traded=new HashSet<>();
        for(int i=0;i<changes.length();i++) {
            JSONObject c=changes.optJSONObject(i),value=c.optJSONObject("value");
            if(c.optString("kind").equals("assetTradeRecords")&&value!=null)traded.add(value.optString("holdingId"));
        }
        JSONArray baseChanges=new JSONArray(),tradeChanges=new JSONArray();
        Set<String> newHoldings=new HashSet<>();
        for(int i=0;i<changes.length();i++) {
            JSONObject c=copy(changes.optJSONObject(i)),value=c.optJSONObject("value");
            if(c.optString("kind").equals("assetTradeRecords")) {tradeChanges.put(c);continue;}
            if(c.optString("kind").equals("assetHoldings")&&traded.contains(c.optString("id"))&&value!=null) {
                JSONObject old=records(source,"assetHoldings").get(c.optString("id"));
                if(old!=null){put(value,"shares",old.optDouble("shares"));put(value,"costAmount",old.optDouble("costAmount"));}
                else newHoldings.add(c.optString("id"));
            }
            baseChanges.put(c);
        }
        result=apply(result,baseChanges,true);
        for(int i=0;i<tradeChanges.length();i++) {
            JSONObject c=tradeChanges.optJSONObject(i),t=c.optJSONObject("value");
            JSONObject old=records(result,"assetTradeRecords").get(c.optString("id"));
            if(old!=null && t!=null && onlyCashFields(c.optJSONArray("fields"))) {
                result=apply(result,new JSONArray().put(c),true);
                continue;
            }
            if(old!=null&&(old.optBoolean("cashVoided")||!old.optString("status","completed").equals("pending")))continue;
            if(t!=null&&!t.optString("status","completed").equals("pending")&&!newHoldings.contains(t.optString("holdingId"))) {
                JSONObject h=records(result,"assetHoldings").get(t.optString("holdingId"));
                if(h!=null) {
                    h=copy(h);double shares=h.optDouble("shares"),cost=h.optDouble("costAmount"),quantity=t.optDouble("shares");
                    if(t.optString("tradeType").equals("sell")) {
                        put(h,"shares",Math.max(0,shares-quantity));
                        put(h,"costAmount",Math.max(0,cost-(shares>0?quantity*cost/shares:0)));
                    }else{put(h,"shares",shares+quantity);put(h,"costAmount",cost+t.optDouble("amount"));}
                    JSONObject hc=new JSONObject();put(hc,"kind","assetHoldings");put(hc,"id",h.optString("id"));put(hc,"value",h);
                    result=apply(result,new JSONArray().put(hc),false);
                }
            }
            result=apply(result,new JSONArray().put(c),false);
        }
        return result;
    }

    private static boolean onlyCashFields(JSONArray fields) {
        if (fields == null || fields.length() == 0) return false;
        for (int i = 0; i < fields.length(); i++) {
            String field = fields.optString(i);
            if (!field.equals("cashAmount") && !field.equals("cashVoided")) return false;
        }
        return true;
    }
}
