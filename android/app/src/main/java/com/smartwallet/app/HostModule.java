package com.smartwallet.app;

import android.app.Activity;
import android.content.Context;
import com.longbridge.nsh.NshHostReply;
import com.longbridge.nsh.NshView;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.concurrent.Executor;
import org.json.JSONObject;

/** 只向 APK 内置的 NSH 模块公开显式标记的方法。 */
abstract class HostModule {
    @Retention(RetentionPolicy.RUNTIME)
    @interface PluginMethod { boolean network() default false; }

    private Activity activity;
    private NshView view;

    final void attach(String name, Activity owner, NshView target, Executor worker) {
        attach(name, owner, target, worker, worker);
    }

    final void attach(String name, Activity owner, NshView target, Executor worker, Executor network) {
        activity = owner;
        view = target;
        for (Method method : getClass().getDeclaredMethods()) {
            PluginMethod exposed = method.getAnnotation(PluginMethod.class);
            if (exposed == null) continue;
            Executor queue = exposed.network() ? network : worker;
            target.handle(name + "." + method.getName(), (args, reply) -> queue.execute(() -> {
                try {
                    JSONObject data = args instanceof Map ? new JSONObject((Map<?, ?>) args) : new JSONObject();
                    method.invoke(this, new PluginCall(data, reply));
                } catch (Exception error) {
                    Throwable cause = error instanceof InvocationTargetException ? error.getCause() : error;
                    reply.reject(cause == null || cause.getMessage() == null ? "操作失败" : cause.getMessage());
                }
            }));
        }
        load();
    }

    protected final Activity getActivity() { return activity; }
    protected final Context getContext() { return activity.getApplicationContext(); }
    protected final void notifyListeners(String event, JSONObject payload) { view.send(event, payload); }
    protected void load() {}
    protected void handleOnResume() {}
    protected void handleOnDestroy() {}

    static final class PluginCall {
        final JSONObject data;
        private final NshHostReply reply;
        PluginCall(JSONObject data, NshHostReply reply) { this.data = data; this.reply = reply; }
        String getString(String key, String fallback) { return data.optString(key, fallback); }
        boolean getBoolean(String key, boolean fallback) { return data.optBoolean(key, fallback); }
        JSONObject getObject(String key) { return data.optJSONObject(key); }
        void resolve(Object value) { reply.resolve(value); }
        void resolve() { resolve(null); }
        void reject(String message) { reply.reject(message); }
        void reject(String message, Throwable error) { reply.reject(message); }
    }
}
