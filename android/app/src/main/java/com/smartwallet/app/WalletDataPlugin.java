package com.smartwallet.app;

import com.smartwallet.app.assets.AssetQuoteClient;
import com.smartwallet.app.assets.AssetScreenshotAnalysisClient;
import com.smartwallet.app.data.WalletDatabase;
import com.smartwallet.app.data.WalletRepository;
import org.json.JSONObject;

final class WalletDataPlugin extends HostModule {
    private WalletRepository repository(PluginCall call) {
        String active = WalletDatabase.get(getContext()).activeAccount();
        if (!active.equals(call.getString("accountId", active))) throw new IllegalStateException("账户已切换");
        return WalletRepository.forAccount(getContext(), active);
    }

    @PluginMethod public void loadSnapshot(PluginCall call) { call.resolve(repository(call).loadSnapshot()); }
    @PluginMethod public void saveSnapshot(PluginCall call) throws Exception {
        String mode = call.getString("mode", "mutate");
        if (!mode.equals("mutate") && !mode.equals("append")) throw new IllegalArgumentException("操作无效");
        call.resolve(repository(call).saveSnapshot(call.data.getJSONObject("snapshot"), mode));
    }
    @PluginMethod public void upsertTransaction(PluginCall call) throws Exception {
        call.resolve(repository(call).upsertTransaction(call.data.getJSONObject("transaction")));
    }
    @PluginMethod public void deleteTransaction(PluginCall call) throws Exception {
        call.resolve(repository(call).deleteTransaction(call.data.getString("id")));
    }
    @PluginMethod public void upsertCategory(PluginCall call) throws Exception {
        call.resolve(repository(call).upsertCategory(call.data.getJSONObject("category")));
    }
    @PluginMethod public void saveLlmConfig(PluginCall call) throws Exception {
        call.resolve(repository(call).saveLlmConfig(call.data.getJSONObject("llmConfig")));
    }
    @PluginMethod public void upsertAssetHolding(PluginCall call) throws Exception {
        call.resolve(repository(call).upsertAssetHolding(call.data.getJSONObject("assetHolding")));
    }
    @PluginMethod public void deleteAssetHolding(PluginCall call) throws Exception {
        call.resolve(repository(call).deleteAssetHolding(call.data.getString("id")));
    }
    @PluginMethod public void updateAssetTradeCash(PluginCall call) throws Exception {
        Object amount = call.data.get("cashAmount");
        if (!(amount instanceof Number) && amount != JSONObject.NULL) throw new IllegalArgumentException("金额无效");
        call.resolve(repository(call).updateAssetTradeCash(call.data.getString("id"),
            amount == JSONObject.NULL ? null : ((Number) amount).doubleValue()));
    }
    @PluginMethod public void upsertAssetRecurringPlan(PluginCall call) throws Exception {
        call.resolve(repository(call).upsertAssetRecurringPlan(call.data.getJSONObject("assetRecurringPlan")));
    }
    @PluginMethod public void deleteAssetRecurringPlan(PluginCall call) throws Exception {
        call.resolve(repository(call).deleteAssetRecurringPlan(call.data.getString("id")));
    }
    private String source(PluginCall call) { return call.getString("fundQuoteSource", AssetQuoteClient.SOURCE_EASTMONEY); }
    @PluginMethod(network = true) public void syncAssetQuotes(PluginCall call) throws Exception {
        call.resolve(new JSONObject().put("quotes", new AssetQuoteClient().sync(call.data.getJSONArray("assetHoldings"), source(call))));
    }
    @PluginMethod(network = true) public void syncFundQuoteForTradeDate(PluginCall call) throws Exception {
        JSONObject holding = call.data.getJSONObject("holding");
        JSONObject quote = new AssetQuoteClient().fetchFundQuoteForTradeDate(holding.getString("code"),
            holding.optString("name"), source(call), call.data.getString("tradeDate"));
        call.resolve(new JSONObject().put("quote", quote == null ? JSONObject.NULL : quote));
    }
    @PluginMethod(network = true) public void syncWeeklyAssetQuotes(PluginCall call) throws Exception {
        call.resolve(new JSONObject().put("quotes", new AssetQuoteClient().syncWeekly(call.data.getJSONArray("assetHoldings"),
            source(call), call.data.getString("weekEnd"), call.getBoolean("needsUsdCashRate", false))));
    }
    @PluginMethod(network = true) public void testFundQuoteSource(PluginCall call) throws Exception {
        call.resolve(new AssetQuoteClient().testFundQuoteSource(call.data.getString("source"),
            call.getString("code", "004388"), call.getString("name", "")));
    }
    @PluginMethod(network = true) public void analyzeAssetScreenshot(PluginCall call) throws Exception {
        call.resolve(new AssetScreenshotAnalysisClient().analyze(call.data.getString("imageBase64"), repository(call).getLlmConfig()));
    }
}
