package com.smartwallet.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.widget.ImageView;
import android.widget.Toast;
import com.longbridge.nsh.NshHostReply;
import com.longbridge.nsh.NshView;
import com.smartwallet.app.screencapture.CaptureImageStore;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newFixedThreadPool(3);
    private final AppUpdatePlugin updates = new AppUpdatePlugin();
    private final CloudSyncPlugin cloud = new CloudSyncPlugin();
    private final ScreenCaptureBookkeepingPlugin capture = new ScreenCaptureBookkeepingPlugin();
    private NshView view;
    private static final int EXPORT = 701, IMPORT = 702, IMAGE = 703;
    private NshHostReply picker;
    private String exportText;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setDecorFitsSystemWindows(false);
        view = new NshView(this);
        setContentView(view);
        view.setErrorListener(error -> {
            if (!isFinishing() && !isDestroyed()) new AlertDialog.Builder(this).setMessage("界面加载失败")
                .setPositiveButton("重试", (d, i) -> recreate()).setNegativeButton("退出", (d, i) -> finish()).show();
        });
        new WalletDataPlugin().attach("WalletData", this, view, io, network);
        capture.attach("ScreenCaptureBookkeeping", this, view, io, network);
        cloud.attach("CloudSync", this, view, Runnable::run);
        updates.attach("AppUpdate", this, view, Runnable::run);
        view.handle("Android.confirm", (text, reply) -> new AlertDialog.Builder(this).setMessage(String.valueOf(text))
            .setPositiveButton("确定", (d, i) -> reply.resolve(true)).setNegativeButton("取消", (d, i) -> reply.resolve(false))
            .setOnCancelListener(d -> reply.resolve(false)).show());
        view.handle("Android.date", (value, reply) -> {
            try {
                LocalDate date = LocalDate.parse(String.valueOf(value));
                DatePickerDialog dialog = new DatePickerDialog(this, (v, y, m, day) -> reply.resolve(LocalDate.of(y, m + 1, day).toString()),
                    date.getYear(), date.getMonthValue() - 1, date.getDayOfMonth());
                dialog.setOnCancelListener(d -> reply.resolve(null));
                dialog.show();
            } catch (Exception e) { reply.reject("日期无效"); }
        });
        view.handle("Android.toast", (text, reply) -> { Toast.makeText(this, String.valueOf(text), Toast.LENGTH_SHORT).show(); reply.resolve(null); });
        view.handle("Android.export", (text, reply) -> pick(EXPORT, reply, String.valueOf(text)));
        view.handle("Android.import", (args, reply) -> pick(IMPORT, reply, null));
        view.handle("Android.image", (args, reply) -> pick(IMAGE, reply, null));
        view.handle("Android.preview", (path, reply) -> {
            File file = new CaptureImageStore(getFilesDir()).resolveOwnedImageFile(String.valueOf(path));
            if (file == null || !file.isFile()) { reply.reject("截图已失效"); return; }
            ImageView image = new ImageView(this);
            image.setAdjustViewBounds(true);
            image.setImageURI(Uri.fromFile(file));
            new AlertDialog.Builder(this).setView(image).setPositiveButton("关闭", null).show();
            reply.resolve(null);
        });
        view.loadAssetBundle("nsh");
        if (state == null) ScreenCaptureBookkeepingPlugin.handleIncomingIntent(getIntent());
    }

    private void pick(int code, NshHostReply reply, String text) {
        if (picker != null) { reply.reject("文件选择中"); return; }
        Intent intent = new Intent(code == EXPORT ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType(code == IMAGE ? "image/*" : code == IMPORT ? "*/*" : "application/json");
        if (code == EXPORT) intent.putExtra(Intent.EXTRA_TITLE, "记账-" + LocalDate.now() + ".json");
        try {
            startActivityForResult(intent, code);
            picker = reply;
            exportText = text;
        } catch (Exception e) { reply.reject("无法打开文件选择器"); }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (picker == null || code < EXPORT || code > IMAGE) return;
        NshHostReply reply = picker;
        String text = exportText;
        picker = null;
        exportText = null;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || uri == null) { reply.resolve(null); return; }
        if (!"content".equals(uri.getScheme())) { reply.reject("文件不可用"); return; }
        io.execute(() -> {
            try {
                if (code == EXPORT) {
                    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        out.write(text.getBytes(StandardCharsets.UTF_8));
                    }
                    reply.resolve(true);
                } else try (InputStream in = getContentResolver().openInputStream(uri)) {
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    for (int n; (n = in.read(buf)) != -1;) {
                        if (bytes.size() + n > 16 * 1024 * 1024) { reply.reject("文件超过 16 MB"); return; }
                        bytes.write(buf, 0, n);
                    }
                    reply.resolve(code == IMAGE ? Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP) : bytes.toString("UTF-8"));
                }
            } catch (Exception e) { reply.reject("文件读写失败"); }
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        ScreenCaptureBookkeepingPlugin.handleIncomingIntent(intent);
    }
    @Override protected void onResume() {
        super.onResume();
        updates.handleOnResume();
        view.send("visible", true);
    }
    @Override protected void onPause() {
        view.send("visible", false);
        super.onPause();
    }
    @Override protected void onDestroy() {
        capture.handleOnDestroy();
        cloud.handleOnDestroy();
        updates.handleOnDestroy();
        io.shutdown();
        network.shutdown();
        view.destroy();
        super.onDestroy();
    }
}
