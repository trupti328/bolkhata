// native.js: loaded only inside the BolKhata Android app, never on the website.
//
// Android's built-in browser view has no Chrome speech recognition, so voice.js
// would find no recognizer and the mic would be dead. This file gives voice.js
// a stand-in with the same shape as Chrome's (lang, start, stop, abort,
// onresult, onerror, onend), built on the speech-recognition plugin.
//
// It must load before app.js: voice.js picks its recognizer once, when it loads.
// refresh-web.mjs adds it to index.html, after capacitor.js.
(function () {
  'use strict';
  var cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;

  var speech = cap.registerPlugin('SpeechRecognition');

  // The plugin reports Android's error texts. app.js understands Chrome's codes.
  function chromeCode(message) {
    var m = String(message || '').toLowerCase();
    // The phone's own recognizer is not there: the same error Chrome gives.
    if (m.indexOf('on_device_unavailable') >= 0) return 'language-not-supported';
    if (m.indexOf('permission') >= 0) return 'not-allowed';
    if (m.indexOf('network') >= 0 || m.indexOf('server') >= 0) return 'network';
    if (m.indexOf('no match') >= 0 || m.indexOf('no speech') >= 0 || m.indexOf('understand') >= 0) return 'no-speech';
    if (m.indexOf('audio') >= 0) return 'audio-capture';
    if (m.indexOf('language') >= 0) return 'language-not-supported';
    return 'aborted';
  }

  // ---------- Which language is being spoken ----------
  // A recognizer must be told a language before you speak. In Auto mode the app
  // doesn't know it yet, and the wrong one garbles the sentence: the Hindi
  // recognizer writes English in Hindi letters ("हाउ मच दोएस सुनीता"), which
  // nothing can read back. Two ways round it, best first:
  //  1. The phone's own recognizer (Android 14+) can detect the language and
  //     switch to it, when it has two or more of the app's languages installed.
  //  2. Otherwise, Google's online Indian-English recognizer. It writes Hindi and
  //     Marathi in English letters ("Sunita ka kitna baaki hai"), and the app's
  //     parser reads all three languages in English letters. (The online
  //     recognizer ignores the request to detect the language: tested on a Pixel.)
  // A locked हिं / मरा / EN mode listens in that language only.
  var APP_LANGUAGES = ['hi-IN', 'mr-IN', 'en-IN']; // the app's three languages, as in voice.js
  var AUTO_ONLINE = 'en-IN';

  // Languages the phone can hear without internet, from its own speech engine.
  // null until the check answers; [] if the phone can't say.
  var onPhone = null;
  var supportFailed = function (err) {
    onPhone = [];
    console.log('BolKhata speech support check failed: ' + ((err && err.message) || err));
  };
  try {
    speech.checkSupport({ onDevice: true })
      .then(function (s) {
        onPhone = (s && s.checked && s.installed) || [];
        console.log('BolKhata speech support (on the phone): ' + JSON.stringify(s));
      })
      .catch(supportFailed);
  } catch (err) {
    supportFailed(err); // the stock plugin has no checkSupport: listen online as before
  }

  // "en-IN" -> the phone's own tag for it: the same one, or the same language
  // in another region ("en-US") if that is what is installed. null if none.
  function onPhoneTag(tag) {
    if (!onPhone) return null;
    var norm = function (t) { return String(t).replace('_', '-').toLowerCase(); };
    var want = norm(tag);
    var exact = onPhone.filter(function (t) { return norm(t) === want; })[0];
    if (exact) return exact;
    var base = want.split('-')[0];
    return onPhone.filter(function (t) { return norm(t).split('-')[0] === base; })[0] || null;
  }

  function saved(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  // The shop's own words: its customers' names and its items, in every
  // spelling the khata has. Read fresh each time, so a new customer counts at once.
  function shopWords() {
    var words = [];
    try {
      var khata = JSON.parse(saved('bolkhata.v1') || 'null') || {};
      (khata.customers || []).forEach(function (c) { words.push(c.name, c.nameLocal); });
      (khata.items || []).forEach(function (i) {
        var names = i.names || {};
        Object.keys(names).forEach(function (k) { words.push(names[k]); });
      });
    } catch (e) { /* no khata yet: no words */ }
    // A note in brackets ("Oil (1 L)") is for the screen, not something people say.
    var seen = {};
    return words
      .map(function (w) { return typeof w === 'string' ? w.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() : ''; })
      .filter(function (w) {
        if (!w || seen[w]) return false;
        seen[w] = true;
        return true;
      });
  }

  // What to ask Android for, for one sentence.
  // processLocally: the caller wants no audio to leave the phone (Chrome's
  // on-device Web Speech API). Then only the phone's own recognizer is used.
  function listenOptions(lang, processLocally) {
    var auto = (saved('bolkhata.langMode') || 'auto') === 'auto';
    // The phone's own recognizer works offline and is the one that can switch
    // languages. Use it when it has the language installed; otherwise Google's
    // online one. ('bolkhata.recognizer' = 'online' or 'phone' forces one, for testing.)
    var forced = saved('bolkhata.recognizer');
    var phoneLang = onPhoneTag(lang);
    // In Auto, a phone recognizer that has only one of the app's languages would
    // hear every language as that one (Hindi as made-up English words). It needs
    // at least two to switch between; until then, use the online one.
    var phoneHas = APP_LANGUAGES.map(onPhoneTag).filter(Boolean);
    var phoneFits = Boolean(phoneLang) && (!auto || phoneHas.length > 1);
    var onDevice = Boolean(processLocally) || forced === 'phone' || (forced !== 'online' && phoneFits);
    var language = onDevice && phoneLang ? phoneLang : lang;
    var languages = [];
    if (auto && onDevice) languages = phoneHas; // way 1: the phone detects and switches
    else if (auto) language = AUTO_ONLINE; // way 2: everything in English letters
    return {
      language: language,
      onDevice: onDevice,
      detectLanguages: languages.length > 1 ? languages : [],
      biasingStrings: shopWords(),
    };
  }

  function NativeRecognition() {
    this.lang = 'hi-IN';
    this.interimResults = true;
    this.continuous = false;
    this.maxAlternatives = 3;
    this.processLocally = false; // true: on-device only, no audio leaves the phone
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
    this._stopped = false; // abort() was called: ignore whatever arrives later
    this._ended = false;
  }

  NativeRecognition.prototype._end = function () {
    if (this._ended) return;
    this._ended = true;
    if (this.onend) this.onend();
  };

  NativeRecognition.prototype._fail = function (code) {
    if (this._stopped) return;
    if (this.onerror) this.onerror({ error: code });
    this._end();
  };

  NativeRecognition.prototype.start = function () {
    var self = this;
    speech.checkPermissions()
      .then(function (p) {
        return p.speechRecognition === 'granted' ? p : speech.requestPermissions();
      })
      .then(function (p) {
        if (p.speechRecognition !== 'granted') throw new Error('Insufficient permissions');
        // partialResults stays off: with it on, the plugin can't tell the final
        // result from a partial one and drops errors. Off, start() simply resolves
        // with the guesses when the speaker pauses, or rejects with the error.
        var opts = listenOptions(self.lang, self.processLocally);
        opts.maxResults = self.maxAlternatives || 3;
        opts.partialResults = false;
        opts.popup = false;
        self._asked = opts.language + (opts.onDevice ? ' on phone' : ' online') +
          (opts.detectLanguages.length ? ', detect ' + opts.detectLanguages.join('/') : '') +
          ', ' + opts.biasingStrings.length + ' shop words';
        return speech.start(opts);
      })
      .then(function (res) {
        if (self._stopped) return;
        var heard = (res && res.matches) || [];
        if (!heard.length) { self._fail('no-speech'); return; }
        // For testing over USB (adb logcat): what was asked, what the phone heard,
        // and which language it says was spoken.
        if (localStorage.getItem('bolkhata.debug') === '1') console.log('BolKhata heard [' + self._asked + ']: ' + heard.join(' | ') +
          '  {detected: ' + (res.detectedLanguage || '-') + ', confidence: ' + res.languageConfidence +
          ', switch: ' + res.languageSwitch + '}');
        // The same shape as Chrome's event: results[i][j].transcript, results[i].isFinal.
        var result = heard.map(function (text) { return { transcript: text, confidence: 0 }; });
        result.isFinal = true;
        if (self.onresult) self.onresult({ resultIndex: 0, results: [result] });
        // Hands-free: listen again at once instead of ending the session after every pause.
        if (self.continuous && !self._stopped) setTimeout(function () { if (!self._stopped) self.start(); }, 250);
        else self._end();
      })
      .catch(function (err) {
        var message = err && (err.message || err);
        console.log('BolKhata listen failed [' + (self._asked || self.lang) + ']: ' + message);
        var code = chromeCode(message);
        if (self.continuous && !self._stopped && (code === 'no-speech' || code === 'aborted')) {
          setTimeout(function () { if (!self._stopped) self.start(); }, 400);
          return;
        }
        self._fail(code);
      });
  };

  // Stop listening; the guesses so far still arrive.
  NativeRecognition.prototype.stop = function () {
    speech.stop().catch(function () {});
  };

  // Stop listening and drop the result.
  NativeRecognition.prototype.abort = function () {
    this._stopped = true;
    speech.stop().catch(function () {});
    this._end();
  };

  // ---------- Chrome's on-device Web Speech API ----------
  // SpeechRecognition.available({ langs, processLocally }) and .install(...), so
  // voice.js has one code path on the web and in the app.
  var SEVERITY = { available: 0, downloading: 1, downloadable: 2, unavailable: 3 };

  // The plugin's onDeviceStatus -> Chrome's word for it.
  function availability(s) {
    if (!s || !s.available) return 'unavailable';
    if (s.installed === true) return 'available';
    if (s.pending) return 'downloading';
    if (s.supported) return 'downloadable';
    if (s.installed == null) return 'available'; // Android before 13 cannot say: assume it is there
    return 'unavailable';
  }

  function langList(opts) {
    var langs = opts && opts.langs;
    if (typeof langs === 'string') langs = [langs];
    return langs && langs.length ? langs : ['hi-IN'];
  }

  NativeRecognition.available = function (opts) {
    if (!(opts && opts.processLocally)) {
      return speech.available()
        .then(function (r) { return r && r.available ? 'available' : 'unavailable'; })
        .catch(function () { return 'unavailable'; });
    }
    return Promise.all(langList(opts).map(function (lang) {
      return Promise.resolve().then(function () { return speech.onDeviceStatus({ language: lang }); })
        .then(availability)
        .catch(function () { return 'unavailable'; });
    })).then(function (all) {
      // Several languages: as ready as the least ready one.
      return all.reduce(function (worst, a) { return SEVERITY[a] > SEVERITY[worst] ? a : worst; }, 'available');
    });
  };

  // true when Android took the request to download (it shows its own notice).
  NativeRecognition.install = function (opts) {
    if (!(opts && opts.processLocally)) return Promise.resolve(false);
    return Promise.all(langList(opts).map(function (lang) {
      return Promise.resolve().then(function () { return speech.downloadOnDevice({ language: lang }); })
        .then(function (r) { return Boolean(r && r.started); })
        .catch(function () { return false; });
    })).then(function (all) {
      return all.every(Boolean);
    });
  };

  window.SpeechRecognition = NativeRecognition;
  window.webkitSpeechRecognition = NativeRecognition;

  // ---------- Speaking aloud ----------
  // The app's browser view has no speechSynthesis either, so the read-back
  // ("Likh diya. Sunita ka 375 baaki hai.") would only show as text. This gives
  // voice.js the same speechSynthesis / SpeechSynthesisUtterance it uses in
  // Chrome, built on the text-to-speech plugin (the phone's own voices).
  if (!('speechSynthesis' in window)) {
    var tts = cap.registerPlugin('TextToSpeech');
    var voices = [];
    var onVoices = [];

    // The phone's speech engine starts a moment after the app, so ask again if
    // it isn't ready yet. voice.js only needs each voice's lang ("hi-IN").
    var loadVoices = function (triesLeft) {
      tts.getSupportedLanguages()
        .then(function (res) {
          voices = (res.languages || []).map(function (tag) {
            return { lang: tag, name: tag, voiceURI: tag, localService: true, default: false };
          });
          onVoices.forEach(function (fn) { try { fn(); } catch (e) { /* keep going */ } });
        })
        .catch(function () {
          if (triesLeft > 0) setTimeout(function () { loadVoices(triesLeft - 1); }, 500);
        });
    };
    loadVoices(10);

    window.SpeechSynthesisUtterance = function (text) {
      this.text = text;
      this.lang = '';
      this.voice = null;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.onend = null;
      this.onerror = null;
    };

    window.speechSynthesis = {
      getVoices: function () { return voices.slice(); },
      addEventListener: function (type, fn) { if (type === 'voiceschanged') onVoices.push(fn); },
      removeEventListener: function (type, fn) { onVoices = onVoices.filter(function (f) { return f !== fn; }); },
      // Resolves when the phone finishes speaking, so the app starts listening
      // only after it stops talking and doesn't hear itself.
      speak: function (u) {
        tts.speak({
          text: u.text,
          lang: (u.voice && u.voice.lang) || u.lang || 'hi-IN',
          rate: u.rate || 1,
          pitch: u.pitch || 1,
          volume: u.volume == null ? 1 : u.volume,
          queueStrategy: 0, // replace anything still being said
        })
          .then(function () { if (u.onend) u.onend({}); })
          .catch(function (err) { if (u.onerror) u.onerror({ error: String((err && err.message) || err) }); });
      },
      cancel: function () { tts.stop().catch(function () {}); },
    };
  }

  // ---------- Google Drive sign-in ----------
  // Google blocks its website sign-in popup inside the app, so drive.js asks here
  // instead: the phone's own account picker (GoogleDrivePlugin.java). Resolves
  // { accessToken, expiresIn }. Not interactive = only if the shopkeeper already said yes.
  var drive = cap.registerPlugin('GoogleDrive');
  window.BolKhataNative = window.BolKhataNative || {};
  window.BolKhataNative.getGoogleToken = function (opts) {
    return drive.getToken({ scope: opts && opts.scope, interactive: Boolean(opts && opts.interactive) });
  };

  // The website's offline copy (service worker) is not needed in the app:
  // a new version arrives as a new APK. Skip it so old cached files never show.
  if (navigator.serviceWorker) {
    navigator.serviceWorker.register = function () { return Promise.resolve(undefined); };
  }
})();
