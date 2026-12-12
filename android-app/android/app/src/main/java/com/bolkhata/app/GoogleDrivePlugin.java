package com.bolkhata.app;

import android.app.Activity;
import android.app.PendingIntent;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Google Drive sign-in for the app. Google blocks its website sign-in popup inside an
 * app's web view, so drive.js asks this plugin for the token instead
 * (window.BolKhataNative.getGoogleToken, set up in native.js).
 *
 *   getToken({ scope, interactive }) -> { accessToken, expiresIn }
 *
 * It uses the phone's own Google account picker: no password is typed. Once the
 * shopkeeper has said yes, later tokens come back silently, without any screen.
 * Google checks the app's package name and signing fingerprint against the Android
 * client in the BolKhata Google Cloud project; no client ID is needed here.
 */
@CapacitorPlugin(name = "GoogleDrive")
public class GoogleDrivePlugin extends Plugin {

    private static final String DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata";
    // Google's tokens last an hour. Asking again sooner costs nothing: it comes back silently.
    private static final int EXPIRES_IN = 45 * 60;

    private ActivityResultLauncher<IntentSenderRequest> askLauncher;
    private PluginCall waiting; // the call whose "Allow" screen is open

    @Override
    public void load() {
        // Must be registered while the app starts (Capacitor calls load() then).
        askLauncher = getBridge().registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            this::onAnswer
        );
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        String scope = call.getString("scope", DRIVE_APPDATA);
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        Activity activity = getActivity();
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(scope)))
            .build();

        Identity.getAuthorizationClient(activity).authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    send(call, result);
                    return;
                }
                // Google needs the shopkeeper to pick an account or say yes.
                if (!interactive) {
                    call.reject("sign_in_needed"); // drive.js shows the "connect again" button
                    return;
                }
                PendingIntent ask = result.getPendingIntent();
                if (ask == null || waiting != null) {
                    call.reject("sign_in_failed");
                    return;
                }
                waiting = call;
                askLauncher.launch(new IntentSenderRequest.Builder(ask.getIntentSender()).build());
            })
            .addOnFailureListener(e -> call.reject("sign_in_failed: " + e.getMessage()));
    }

    private void onAnswer(ActivityResult answer) {
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        if (answer.getResultCode() != Activity.RESULT_OK) {
            call.reject("popup_closed"); // the shopkeeper backed out
            return;
        }
        try {
            AuthorizationResult result = Identity.getAuthorizationClient(getActivity())
                .getAuthorizationResultFromIntent(answer.getData());
            send(call, result);
        } catch (Exception e) {
            call.reject("sign_in_failed: " + e.getMessage());
        }
    }

    private void send(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || token.isEmpty()) {
            call.reject("sign_in_failed: no token");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("accessToken", token);
        ret.put("expiresIn", EXPIRES_IN);
        call.resolve(ret);
    }
}
