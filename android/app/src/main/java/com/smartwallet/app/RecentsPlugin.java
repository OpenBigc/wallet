package com.smartwallet.app;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Recents")
public class RecentsPlugin extends Plugin {
    private static final String HIDDEN = "hiddenFromRecents";

    private ActivityManager.AppTask currentTask() {
        int taskId = getActivity().getTaskId();
        ActivityManager manager = getActivity().getSystemService(ActivityManager.class);
        for (ActivityManager.AppTask task : manager.getAppTasks()) {
            if (task.getTaskInfo().taskId == taskId) return task;
        }
        throw new IllegalStateException("未找到当前任务");
    }

    private static boolean isHidden(ActivityManager.AppTask task) {
        return (task.getTaskInfo().baseIntent.getFlags() & Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS) != 0;
    }

    @Override
    protected void handleOnResume() {
        // 从桌面或通知重新打开时，系统可能已新建任务或替换了根 Intent。
        if (!getActivity().getPreferences(Context.MODE_PRIVATE).getBoolean(HIDDEN, false)) return;
        try {
            ActivityManager.AppTask task = currentTask();
            if (!isHidden(task)) task.setExcludeFromRecents(true);
        } catch (RuntimeException error) {
            Log.w("Recents", "恢复最近任务设置失败", error);
        }
    }

    @PluginMethod
    public void getHidden(PluginCall call) {
        try {
            call.resolve(new JSObject().put("hidden", isHidden(currentTask())));
        } catch (RuntimeException error) {
            call.reject("读取最近任务设置失败", error);
        }
    }

    @PluginMethod
    public void setHidden(PluginCall call) {
        Boolean hidden = call.getBoolean("hidden");
        if (hidden == null) {
            call.reject("缺少隐藏状态");
            return;
        }
        try {
            ActivityManager.AppTask task = currentTask();
            task.setExcludeFromRecents(hidden);
            if (isHidden(task) != hidden) {
                call.reject("最近任务设置未生效");
                return;
            }
            getActivity().getPreferences(Context.MODE_PRIVATE).edit().putBoolean(HIDDEN, hidden).apply();
            call.resolve(new JSObject().put("hidden", hidden));
        } catch (RuntimeException error) {
            call.reject("修改最近任务设置失败", error);
        }
    }
}
