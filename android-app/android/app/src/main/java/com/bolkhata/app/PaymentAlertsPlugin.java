package com.bolkhata.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * The app's side of payment alerts (PaymentAlertService):
 *   status()       is notification access on?
 *   openSettings() the phone's page where the shopkeeper turns it on
 *   list()         the payment alerts kept on the phone (last 7 days)
 *   testAlert()    shows a pretend payment alert, to try the whole path
 *   "alert" event  a new alert, while the app is open
 */
@CapacitorPlugin(
    name = "PaymentAlerts",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class PaymentAlertsPlugin extends Plugin {

    private static final String TEST_CHANNEL = "bolkhata_test";

    @Override
    public void load() {
        PaymentAlertService.listener = (alert) -> {
            try {
                notifyListeners("alert", new JSObject(alert.toString()));
            } catch (Exception ignored) {
                // the app reads it from list() next time instead
            }
        };
    }

    @Override
    protected void handleOnDestroy() {
        PaymentAlertService.listener = null;
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        boolean enabled = NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.getPackageName());
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent;
        if (Build.VERSION.SDK_INT >= 30) {
            // Straight to BolKhata's own switch.
            intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            intent.putExtra(
                Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                new ComponentName(ctx, PaymentAlertService.class).flattenToString()
            );
        } else {
            intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
        } catch (Exception e) {
            // Some phones have no detail page: open the list of apps instead.
            Intent list = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(list);
        }
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("alerts", PaymentAlertService.read(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void testAlert(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "testAlertAllowed");
            return;
        }
        postTest(call);
    }

    @PermissionCallback
    private void testAlertAllowed(PluginCall call) {
        if (getPermissionState("notifications") == PermissionState.GRANTED) postTest(call);
        else call.reject("notifications-not-allowed");
    }

    private void postTest(PluginCall call) {
        Context ctx = getContext();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(TEST_CHANNEL, "BolKhata test alerts", NotificationManager.IMPORTANCE_DEFAULT));
        }
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, TEST_CHANNEL) : new Notification.Builder(ctx);
        Notification n = b
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(call.getString("title", "BolKhata test"))
            .setContentText(call.getString("text", ""))
            .setAutoCancel(true)
            .build();
        nm.notify(PaymentAlertService.TEST_TAG, (int) (System.currentTimeMillis() % 100000), n);
        call.resolve();
    }
}
