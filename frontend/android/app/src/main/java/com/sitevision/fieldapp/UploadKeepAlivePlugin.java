package com.sitevision.fieldapp;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Starts / stops the upload keep-alive foreground service. Both calls are idempotent. */
@CapacitorPlugin(name = "UploadKeepAlive")
public class UploadKeepAlivePlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        try {
            // Android 13+: the notification needs a permission. The service runs without it, it is just not shown.
            if (Build.VERSION.SDK_INT >= 33 && getActivity() != null
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1002);
            }
            Intent i = new Intent(getContext(), UploadKeepAliveService.class);
            ContextCompat.startForegroundService(getContext(), i);
            call.resolve(new JSObject().put("running", true));
        } catch (Exception e) {
            // Never break uploading because the keep-alive could not start.
            call.resolve(new JSObject().put("running", false));
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), UploadKeepAliveService.class));
        } catch (Exception ignored) { }
        call.resolve(new JSObject().put("running", false));
    }
}
