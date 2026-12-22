package com.smartwallet.app;

import android.app.Application;
import com.smartwallet.app.accessibility.AccessibilityRecovery;
import com.smartwallet.app.data.MonthlyQuoteWorker;

public final class WalletApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        AccessibilityRecovery.initialize(this);
        MonthlyQuoteWorker.schedule(this);
    }
}
