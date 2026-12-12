package com.bolkhata.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Reads payment alerts ("₹120 received from Sunita") that other apps already
 * show on the shop's phone: UPI business apps, bank apps, bank SMS.
 *
 * Android runs this only after the shopkeeper turns on "notification access"
 * for BolKhata. Every notification is looked at here, on the phone, and only
 * ones that mention an amount of money are kept; everything else is dropped
 * at once and never stored. The app's JavaScript (pay/alerts.js) then decides
 * which kept ones are money coming in. Nothing leaves the phone.
 */
public class PaymentAlertService extends NotificationListenerService {

    static final String PREFS = "bolkhata_payment_alerts";
    static final String KEY = "alerts";
    static final String TEST_TAG = "bolkhata-test";
    static final int MAX_KEPT = 300;
    static final long KEEP_MS = 7L * 24 * 60 * 60 * 1000; // a week

    /** Set by PaymentAlertsPlugin while the app is open, to show an alert at once. */
    interface Listener {
        void onAlert(JSONObject alert);
    }

    static volatile Listener listener;
    private static final Object LOCK = new Object();

    // An amount of money, written as shops and banks write it: ₹120, Rs.120, Rs 1,250.00,
    // INR 120, रु 120, 120 rupees, 120 रुपये.
    private static final Pattern MONEY = Pattern.compile(
        "(₹|\\bRs\\.?|\\bINR|रु\\.?)\\s*[0-9]|[0-9]\\s*(rupees|rupaye|रुपये|रुपए)",
        Pattern.CASE_INSENSITIVE
    );

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            String pkg = sbn.getPackageName();
            // BolKhata's own notifications only count when they are its test alert.
            if (getPackageName().equals(pkg) && !TEST_TAG.equals(sbn.getTag())) return;

            Bundle x = n.extras;
            String title = text(x.getCharSequence(Notification.EXTRA_TITLE));
            CharSequence big = x.getCharSequence(Notification.EXTRA_BIG_TEXT);
            String body = text(big != null ? big : x.getCharSequence(Notification.EXTRA_TEXT));
            if (!MONEY.matcher(title + " " + body).find()) return; // not about money: dropped

            JSONObject alert = new JSONObject();
            alert.put("key", sbn.getKey());
            alert.put("package", pkg);
            alert.put("app", appName(this, pkg));
            alert.put("title", title);
            alert.put("text", body);
            alert.put("at", sbn.getPostTime());
            if (keep(this, alert)) {
                Listener l = listener;
                if (l != null) l.onAlert(alert);
            }
        } catch (Exception ignored) {
            // A strange notification must never stop the service.
        }
    }

    private static String text(CharSequence s) {
        return s == null ? "" : s.toString().trim();
    }

    private static String appName(Context ctx, String pkg) {
        try {
            PackageManager pm = ctx.getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            return pm.getApplicationLabel(info).toString();
        } catch (Exception e) {
            return pkg;
        }
    }

    /** Saves the alert unless it is already kept (apps re-post the same notification). */
    static boolean keep(Context ctx, JSONObject alert) {
        synchronized (LOCK) {
            try {
                JSONArray old = read(ctx);
                long now = System.currentTimeMillis();
                JSONArray next = new JSONArray();
                for (int i = 0; i < old.length(); i++) {
                    JSONObject a = old.getJSONObject(i);
                    if (now - a.optLong("at") > KEEP_MS) continue;
                    if (a.optString("key").equals(alert.optString("key")) && a.optString("text").equals(alert.optString("text"))) {
                        return false;
                    }
                    next.put(a);
                }
                next.put(alert);
                while (next.length() > MAX_KEPT) next.remove(0);
                prefs(ctx).edit().putString(KEY, next.toString()).apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }

    static JSONArray read(Context ctx) {
        synchronized (LOCK) {
            try {
                return new JSONArray(prefs(ctx).getString(KEY, "[]"));
            } catch (Exception e) {
                return new JSONArray();
            }
        }
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
