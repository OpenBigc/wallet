package com.smartwallet.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WalletDataPlugin.class);
        registerPlugin(CloudSyncPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(RecentsPlugin.class);
        registerPlugin(ScreenCaptureBookkeepingPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (getBridge().getWebView().canGoBack()) {
                    getBridge().getWebView().goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
        ScreenCaptureBookkeepingPlugin.handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        ScreenCaptureBookkeepingPlugin.handleIncomingIntent(intent);
    }
}
