package com.smartwallet.app.data;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.*;
import com.smartwallet.app.assets.AssetQuoteClient;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;

public final class MonthlyQuoteWorker extends Worker {
    public MonthlyQuoteWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    public static void schedule(Context context) {
        // 定期检查自然月，不用固定天数推算下个月的 1 日。
        PeriodicWorkRequest work = new PeriodicWorkRequest.Builder(MonthlyQuoteWorker.class, 12, TimeUnit.HOURS)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork("wallet-monthly-quotes", ExistingPeriodicWorkPolicy.KEEP, work);
    }

    @NonNull @Override public Result doWork() {
        try {
            WalletDatabase database = WalletDatabase.get(getApplicationContext());
            MonthlyQuotes request = database.monthlyQuoteRequest();
            if (request == null || request.missing.isEmpty()) return Result.success();
            JSONArray quotes = new AssetQuoteClient().syncWeekly(request.holdings, request.source,
                request.periodEnd, request.needsUsd, request.missing);
            if (isStopped()) return Result.retry();
            return database.mergeMonthlyQuotes(request, quotes) ? Result.success() : Result.retry();
        } catch (Exception e) {
            return Result.retry();
        }
    }
}
