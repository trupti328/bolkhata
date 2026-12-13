package com.getcapacitor.community.speechrecognition;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = SpeechRecognition.SPEECH_RECOGNITION) }
)
public class SpeechRecognition extends Plugin implements Constants {

    public static final String TAG = "SpeechRecognition";
    private static final String LISTENING_EVENT = "listeningState";
    static final String SPEECH_RECOGNITION = "speechRecognition";

    private Receiver languageReceiver;
    private SpeechRecognizer speechRecognizer;
    private boolean recognizerOnDevice = false; // which kind speechRecognizer is

    private final ReentrantLock lock = new ReentrantLock();
    private boolean listening = false;

    private JSONArray previousPartialResults = new JSONArray();

    @Override
    public void load() {
        super.load();
        bridge
            .getWebView()
            .post(() -> {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(bridge.getActivity());
                SpeechRecognitionListener listener = new SpeechRecognitionListener();
                speechRecognizer.setRecognitionListener(listener);
                Logger.info(getLogTag(), "Instantiated SpeechRecognizer in load()");
            });
    }

    // BolKhata: the recognizer is kept between sentences, so let it go with the app.
    @Override
    protected void handleOnDestroy() {
        if (speechRecognizer != null) {
            speechRecognizer.destroy();
            speechRecognizer = null;
        }
    }

    @PluginMethod
    public void available(PluginCall call) {
        Logger.info(getLogTag(), "Called for available(): " + isSpeechRecognitionAvailable());
        boolean val = isSpeechRecognitionAvailable();
        JSObject result = new JSObject();
        result.put("available", val);
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!isSpeechRecognitionAvailable()) {
            call.unavailable(NOT_AVAILABLE);
            return;
        }

        if (getPermissionState(SPEECH_RECOGNITION) != PermissionState.GRANTED) {
            call.reject(MISSING_PERMISSION);
            return;
        }

        String language = call.getString("language", Locale.getDefault().toString());
        int maxResults = call.getInt("maxResults", MAX_RESULTS);
        String prompt = call.getString("prompt", null);
        boolean partialResults = call.getBoolean("partialResults", false);
        boolean popup = call.getBoolean("popup", false);
        beginListening(language, maxResults, prompt, partialResults, popup, call);
    }

    // BolKhata: the languages Android may detect and switch to while listening,
    // e.g. ["hi-IN", "mr-IN", "en-IN"]. Empty means: listen in `language` only.
    private ArrayList<String> stringList(PluginCall call, String key) {
        ArrayList<String> list = new ArrayList<>();
        JSArray array = call.getArray(key, null);
        if (array == null) return list;
        for (int i = 0; i < array.length(); i++) {
            String value = array.optString(i, "").trim();
            if (!value.isEmpty()) list.add(value);
        }
        return list;
    }

    // BolKhata: ask the phone's speech engine which languages it can hear,
    // online and on the phone itself (Android 13+). Nothing is downloaded.
    @PluginMethod
    public void checkSupport(PluginCall call) {
        boolean onDevice = call.getBoolean("onDevice", false);
        JSObject ret = new JSObject();
        ret.put("android", Build.VERSION.SDK_INT);
        ret.put("onDeviceAvailable", Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(bridge.getContext()));
        if (Build.VERSION.SDK_INT < 33 || (onDevice && !ret.getBool("onDeviceAvailable"))) {
            ret.put("checked", false);
            call.resolve(ret);
            return;
        }
        bridge
            .getWebView()
            .post(() -> {
                final SpeechRecognizer recognizer = onDevice
                    ? SpeechRecognizer.createOnDeviceSpeechRecognizer(bridge.getActivity())
                    : SpeechRecognizer.createSpeechRecognizer(bridge.getActivity());
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                String language = call.getString("language", null);
                if (language != null) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                recognizer.checkRecognitionSupport(
                    intent,
                    bridge.getContext().getMainExecutor(),
                    new RecognitionSupportCallback() {
                        @Override
                        public void onSupportResult(RecognitionSupport support) {
                            ret.put("checked", true);
                            ret.put("installed", new JSArray(support.getInstalledOnDeviceLanguages()));
                            ret.put("pending", new JSArray(support.getPendingOnDeviceLanguages()));
                            ret.put("supportedOnDevice", new JSArray(support.getSupportedOnDeviceLanguages()));
                            ret.put("online", new JSArray(support.getOnlineLanguages()));
                            call.resolve(ret);
                            recognizer.destroy();
                        }

                        @Override
                        public void onError(int error) {
                            ret.put("checked", false);
                            ret.put("error", getErrorText(error));
                            call.resolve(ret);
                            recognizer.destroy();
                        }
                    }
                );
            });
    }

    // BolKhata: is this language ready on the phone itself? Resolves { api, available,
    // installed, pending, supported, online }. The last four are null where Android
    // cannot say (before Android 13). Nothing is downloaded.
    @PluginMethod
    public void onDeviceStatus(PluginCall call) {
        final String language = call.getString("language", null);
        final int api = Build.VERSION.SDK_INT;
        final boolean available = api >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(bridge.getContext());
        final JSObject ret = new JSObject();
        ret.put("api", api);
        ret.put("available", available);
        if (api < 33) {
            putUnknown(ret);
            call.resolve(ret);
            return;
        }
        if (!available) {
            ret.put("installed", false);
            ret.put("pending", false);
            ret.put("supported", false);
            ret.put("online", false);
            call.resolve(ret);
            return;
        }
        bridge
            .getWebView()
            .post(() -> {
                SpeechRecognizer created = null;
                try {
                    final SpeechRecognizer temp = SpeechRecognizer.createOnDeviceSpeechRecognizer(bridge.getActivity());
                    created = temp;
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    if (language != null) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                    temp.checkRecognitionSupport(
                        intent,
                        bridge.getContext().getMainExecutor(),
                        new RecognitionSupportCallback() {
                            @Override
                            public void onSupportResult(RecognitionSupport support) {
                                ret.put("installed", hasLanguage(support.getInstalledOnDeviceLanguages(), language));
                                ret.put("pending", hasLanguage(support.getPendingOnDeviceLanguages(), language));
                                ret.put("supported", hasLanguage(support.getSupportedOnDeviceLanguages(), language));
                                ret.put("online", hasLanguage(support.getOnlineLanguages(), language));
                                call.resolve(ret);
                                temp.destroy();
                            }

                            @Override
                            public void onError(int error) {
                                putUnknown(ret);
                                ret.put("error", getErrorText(error));
                                call.resolve(ret);
                                temp.destroy();
                            }
                        }
                    );
                } catch (Exception ex) {
                    if (created != null) created.destroy();
                    putUnknown(ret);
                    ret.put("error", String.valueOf(ex.getMessage()));
                    call.resolve(ret);
                }
            });
    }

    // BolKhata: ask Android to download the phone's own model for a language
    // (Android 13+). Resolves { started: true } once asked; Android shows its own
    // download notice and finishes in the background.
    @PluginMethod
    public void downloadOnDevice(PluginCall call) {
        final String language = call.getString("language", null);
        if (Build.VERSION.SDK_INT < 33) {
            call.resolve(new JSObject().put("started", false).put("reason", "android_too_old"));
            return;
        }
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(bridge.getContext())) {
            call.resolve(new JSObject().put("started", false).put("reason", "on_device_unavailable"));
            return;
        }
        bridge
            .getWebView()
            .post(() -> {
                try {
                    final SpeechRecognizer temp = SpeechRecognizer.createOnDeviceSpeechRecognizer(bridge.getActivity());
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    if (language != null) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                    temp.triggerModelDownload(intent);
                    call.resolve(new JSObject().put("started", true));
                    // Let the request reach Android's speech service before letting go.
                    bridge.getWebView().postDelayed(() -> temp.destroy(), 3000);
                } catch (Exception ex) {
                    call.reject(String.valueOf(ex.getMessage()));
                }
            });
    }

    private static void putUnknown(JSObject ret) {
        ret.put("installed", JSONObject.NULL);
        ret.put("pending", JSONObject.NULL);
        ret.put("supported", JSONObject.NULL);
        ret.put("online", JSONObject.NULL);
    }

    // "hi-IN" matches "hi-IN" and a bare "hi" (and "hi_IN"): the region is optional.
    private static boolean hasLanguage(List<String> tags, String language) {
        if (tags == null || language == null) return false;
        String want = language.replace('_', '-').toLowerCase(Locale.ROOT);
        for (String tag : tags) {
            if (tag == null) continue;
            String have = tag.replace('_', '-').toLowerCase(Locale.ROOT);
            if (have.equals(want)) return true;
            boolean noRegion = !want.contains("-") || !have.contains("-");
            if (noRegion && have.split("-")[0].equals(want.split("-")[0])) return true;
        }
        return false;
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        try {
            stopListening();
        } catch (Exception ex) {
            call.reject(ex.getLocalizedMessage());
        }
    }

    @PluginMethod
    public void getSupportedLanguages(PluginCall call) {
        if (languageReceiver == null) {
            languageReceiver = new Receiver(call);
        }

        List<String> supportedLanguages = languageReceiver.getSupportedLanguages();
        if (supportedLanguages != null) {
            JSONArray languages = new JSONArray(supportedLanguages);
            call.resolve(new JSObject().put("languages", languages));
            return;
        }

        Intent detailsIntent = new Intent(RecognizerIntent.ACTION_GET_LANGUAGE_DETAILS);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            detailsIntent.setPackage("com.google.android.googlequicksearchbox");
        }
        bridge.getActivity().sendOrderedBroadcast(detailsIntent, null, languageReceiver, null, Activity.RESULT_OK, null, null);
    }

    @PluginMethod
    public void isListening(PluginCall call) {
        call.resolve(new JSObject().put("listening", SpeechRecognition.this.listening));
    }

    @ActivityCallback
    private void listeningResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }

        int resultCode = result.getResultCode();
        if (resultCode == Activity.RESULT_OK) {
            try {
                ArrayList<String> matchesList = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                JSObject resultObj = new JSObject();
                resultObj.put("matches", new JSArray(matchesList));
                call.resolve(resultObj);
            } catch (Exception ex) {
                call.reject(ex.getMessage());
            }
        } else {
            call.reject(Integer.toString(resultCode));
        }

        SpeechRecognition.this.lock.lock();
        SpeechRecognition.this.listening(false);
        SpeechRecognition.this.lock.unlock();
    }

    private boolean isSpeechRecognitionAvailable() {
        return SpeechRecognizer.isRecognitionAvailable(bridge.getContext());
    }

    private void listening(boolean value) {
        this.listening = value;
    }

    private void beginListening(
        String language,
        int maxResults,
        String prompt,
        final boolean partialResults,
        boolean showPopup,
        PluginCall call
    ) {
        Logger.info(getLogTag(), "Beginning to listen for audible speech");

        final Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, maxResults);
        intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, bridge.getActivity().getPackageName());
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, partialResults);
        intent.putExtra("android.speech.extra.DICTATION_MODE", partialResults);

        if (prompt != null) {
            intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        }

        // BolKhata: let Android itself tell which language is being spoken and
        // switch to it (Android 14+; older phones ignore these). Hindi, Marathi
        // and English then each come back in their own words and script.
        ArrayList<String> languages = stringList(call, "detectLanguages");
        if (!languages.isEmpty()) {
            intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true);
            intent.putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES, languages);
            intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, call.getString("languageSwitch", RecognizerIntent.LANGUAGE_SWITCH_BALANCED));
            intent.putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, languages);
        }

        // BolKhata: words this shop actually uses (its customers and items),
        // so the recognizer prefers "Sunita" over a sound-alike (Android 13+).
        ArrayList<String> biasing = stringList(call, "biasingStrings");
        if (!biasing.isEmpty()) {
            intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, biasing);
        }
        // BolKhata: onDevice means "no audio leaves the phone". If the phone's own
        // recognizer is not there, say so; never fall back to the online one.
        final boolean onDevice = call.getBoolean("onDevice", false);
        if (onDevice) {
            if (Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(bridge.getContext())) {
                call.reject("on_device_unavailable", "on_device_unavailable");
                return;
            }
            intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        }

        if (showPopup) {
            startActivityForResult(call, intent, "listeningResult");
        } else {
            bridge
                .getWebView()
                .post(() -> {
                    try {
                        SpeechRecognition.this.lock.lock();

                        // BolKhata: reuse one recognizer for every sentence. Destroying
                        // the last one and starting a new one at once made Android drop
                        // the new one too (error 11, server disconnected) every second
                        // time: the app's connection to the speech service is shared.
                        // Only a change between the online and the phone's own
                        // recognizer needs a new one.
                        if (speechRecognizer != null && recognizerOnDevice != onDevice) {
                            speechRecognizer.destroy();
                            speechRecognizer = null;
                        }
                        if (speechRecognizer == null) {
                            speechRecognizer = onDevice
                                ? SpeechRecognizer.createOnDeviceSpeechRecognizer(bridge.getActivity())
                                : SpeechRecognizer.createSpeechRecognizer(bridge.getActivity());
                            recognizerOnDevice = onDevice;
                        } else if (SpeechRecognition.this.listening) {
                            speechRecognizer.cancel(); // a sentence still being heard: drop it
                        }
                        SpeechRecognitionListener listener = new SpeechRecognitionListener();
                        listener.setCall(call);
                        listener.setOnDevice(onDevice);
                        listener.setPartialResults(partialResults);
                        speechRecognizer.setRecognitionListener(listener);
                        speechRecognizer.startListening(intent);
                        SpeechRecognition.this.listening(true);
                        if (partialResults) {
                            call.resolve();
                        }
                    } catch (Exception ex) {
                        call.reject(ex.getMessage());
                    } finally {
                        SpeechRecognition.this.lock.unlock();
                    }
                });
        }
    }

    private void stopListening() {
        bridge
            .getWebView()
            .post(() -> {
                try {
                    SpeechRecognition.this.lock.lock();
                    if (SpeechRecognition.this.listening) {
                        speechRecognizer.stopListening();
                        SpeechRecognition.this.listening(false);
                    }
                } catch (Exception ex) {
                    throw ex;
                } finally {
                    SpeechRecognition.this.lock.unlock();
                }
            });
    }

    private class SpeechRecognitionListener implements RecognitionListener {

        private PluginCall call;
        private boolean partialResults;
        private boolean onDevice;
        private boolean ready; // the microphone opened (onReadyForSpeech)
        // BolKhata: what Android said about the language while listening.
        private String detectedLanguage;
        private int languageConfidence;
        private int languageSwitch;

        public void setCall(PluginCall call) {
            this.call = call;
        }

        public void setOnDevice(boolean onDevice) {
            this.onDevice = onDevice;
        }

        @Override
        public void onLanguageDetection(Bundle results) {
            String language = results.getString(SpeechRecognizer.DETECTED_LANGUAGE);
            if (language != null) this.detectedLanguage = language;
            this.languageConfidence = results.getInt(SpeechRecognizer.LANGUAGE_DETECTION_CONFIDENCE_LEVEL, this.languageConfidence);
            this.languageSwitch = results.getInt(SpeechRecognizer.LANGUAGE_SWITCH_RESULT, this.languageSwitch);
        }

        // Adds the language facts to a result for the app (and for adb logcat).
        private JSObject withLanguage(JSObject result, Bundle results) {
            if (results != null && results.getString(SpeechRecognizer.DETECTED_LANGUAGE) != null) {
                onLanguageDetection(results);
            }
            result.put("onDevice", onDevice);
            if (detectedLanguage != null) result.put("detectedLanguage", detectedLanguage);
            result.put("languageConfidence", languageConfidence);
            result.put("languageSwitch", languageSwitch);
            return result;
        }

        public void setPartialResults(boolean partialResults) {
            this.partialResults = partialResults;
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            this.ready = true;
        }

        @Override
        public void onBeginningOfSpeech() {
            try {
                SpeechRecognition.this.lock.lock();
                // Notify listeners that recording has started
                JSObject ret = new JSObject();
                ret.put("status", "started");
                SpeechRecognition.this.notifyListeners(LISTENING_EVENT, ret);
            } finally {
                SpeechRecognition.this.lock.unlock();
            }
        }

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {
            bridge
                .getWebView()
                .post(() -> {
                    try {
                        SpeechRecognition.this.lock.lock();
                        SpeechRecognition.this.listening(false);

                        JSObject ret = new JSObject();
                        ret.put("status", "stopped");
                        SpeechRecognition.this.notifyListeners(LISTENING_EVENT, ret);
                    } finally {
                        SpeechRecognition.this.lock.unlock();
                    }
                });
        }

        @Override
        public void onError(int error) {
            Logger.info(getLogTag(), "onError " + error + " (ready for speech: " + ready + ")");
            // BolKhata: the session is already over. Calling stopListening() here
            // (as before) only caused a second error, and with a reused recognizer
            // it could stop the next sentence. Just note that it ended.
            SpeechRecognition.this.lock.lock();
            SpeechRecognition.this.listening(false);
            SpeechRecognition.this.lock.unlock();
            String errorMssg = getErrorText(error);

            if (this.call != null) {
                PluginCall settled = this.call;
                this.call = null; // answer each sentence once
                settled.reject(errorMssg);
            }
        }

        @Override
        public void onResults(Bundle results) {
            ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);

            try {
                JSArray jsArray = new JSArray(matches);

                if (this.call != null) {
                    if (!this.partialResults) {
                        PluginCall settled = this.call;
                        this.call = null; // answer each sentence once
                        SpeechRecognition.this.listening(false);
                        settled.resolve(withLanguage(new JSObject().put("status", "success").put("matches", jsArray), results));
                    } else {
                        JSObject ret = new JSObject();
                        ret.put("matches", jsArray);
                        notifyListeners("partialResults", ret);
                    }
                }
            } catch (Exception ex) {
                if (this.call != null) {
                    PluginCall settled = this.call;
                    this.call = null;
                    settled.resolve(new JSObject().put("status", "error").put("message", ex.getMessage()));
                }
            }
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            ArrayList<String> matches = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            JSArray matchesJSON = new JSArray(matches);

            try {
                if (matches != null && matches.size() > 0 && !previousPartialResults.equals(matchesJSON)) {
                    previousPartialResults = matchesJSON;
                    JSObject ret = new JSObject();
                    ret.put("matches", previousPartialResults);
                    notifyListeners("partialResults", ret);
                }
            } catch (Exception ex) {}
        }

        @Override
        public void onEvent(int eventType, Bundle params) {}
    }

    private String getErrorText(int errorCode) {
        String message;
        switch (errorCode) {
            case SpeechRecognizer.ERROR_AUDIO:
                message = "Audio recording error";
                break;
            case SpeechRecognizer.ERROR_CLIENT:
                message = "Client side error";
                break;
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                message = "Insufficient permissions";
                break;
            case SpeechRecognizer.ERROR_NETWORK:
                message = "Network error";
                break;
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                message = "Network timeout";
                break;
            case SpeechRecognizer.ERROR_NO_MATCH:
                message = "No match";
                break;
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                message = "RecognitionService busy";
                break;
            case SpeechRecognizer.ERROR_SERVER:
                message = "error from server";
                break;
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                message = "No speech input";
                break;
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                message = "Language not supported";
                break;
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                message = "Language unavailable";
                break;
            case SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT:
                message = "Cannot check support";
                break;
            default:
                message = "Didn't understand, please try again. (error " + errorCode + ")";
                break;
        }
        return message;
    }
}
