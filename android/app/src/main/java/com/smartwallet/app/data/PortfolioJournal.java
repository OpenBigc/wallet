package com.smartwallet.app.data;

import org.json.JSONArray;
import org.json.JSONObject;
import static com.smartwallet.app.data.SyncDocument.*;

/** 与持仓同一事务保存日末基准，避免应用退出、离线或清仓时丢失依据。 */
final class PortfolioJournal {
    static void record(JSONObject document, String today) {
        JSONArray holdings=document.optJSONArray("assetHoldings");
        if(holdings==null)return;
        JSONArray journal=document.optJSONArray("portfolioJournal");
        if(journal==null)journal=new JSONArray();
        JSONObject last=journal.optJSONObject(journal.length()-1);
        if(last==null && holdings.length()==0)return;
        if(last!=null) {
            int order=last.optString("date").compareTo(today);
            if(order>0 || equal(last.optJSONArray("holdings"),holdings))return;
            if(order==0)journal.remove(journal.length()-1);
        }
        JSONObject point=new JSONObject();
        put(point,"date",today);
        put(point,"holdings",holdings);
        journal.put(point);
        while(journal.length()>90)journal.remove(0);
        put(document,"portfolioJournal",journal);
    }
}
