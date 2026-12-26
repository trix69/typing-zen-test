(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const ROUND = { warm: 5, words: 10, spell: 10, sentences: 10, fixit: 10, tricky: 10 };
  const TITLES = { // the game names with their emoji, by key in copy.js
    warm: "tz.play.title.warm.text",
    words: "tz.play.title.words.text",
    spell: "tz.play.title.spell.text",
    sentences: "tz.play.title.sentences.text",
    fixit: "tz.play.title.fixit.text",
    tricky: "tz.play.title.tricky.text",
    practise: "tz.play.title.practise.text",
  };
  // Practice (user's request, 2026-10-27): the words of one day that weren't right first try in Spelling Bee.
  // Each word is shown and typed until it has been typed PRACTISE_REPS times with no wrong key.
  const PRACTISE_REPS = 5;
  let practiceDay = ""; // the day being practised, as Date.toDateString()
  // Timed games: Spelling Bee is a 20-minute session with as many words as Luke can manage.
  // Words come in batches of ROUND.spell, and none repeats within a session.
  // Spelling Bee lengths (user's request, 2026-10-28): one card, then a choice of 10 or 20 minutes.
  const LENGTHS = { quick: 5, short: 10, long: 20 }; // test build only (live: { short: 10, long: 20 })
  // The time bar flashes red for the last 2.5% of a session: 30 s of 20 minutes, 7.5 s of 5 (the test build).
  const ENDING = 0.025;
  // When time runs out mid-word, Luke gets up to 10 s more to finish that word (user's request, 2026-10-26).
  const GRACE = 10000;
  const PRAISE = ["tz.play.praise1.text", "tz.play.praise2.text", "tz.play.praise3.text", "tz.play.praise4.text", "tz.play.praise5.text", "tz.play.praise6.text"]; // keys in copy.js

  // ---------- Saved progress (per browser) ----------
  // Several people can use Typing Zen in one browser. typingZen.v2 holds { current, users: { id: profile } };
  // `profile` is the current user's record. 1.0 kept one profile in typingZen.v1: on the first visit with
  // this version it becomes the first user (v1 itself is left as it was).
  const KEY = "typingZen.v2-test";
  const OLD_KEY = "typingZen.v1-test";
  const DEFAULTS = () => ({ name: "", year: "", bucket: "Y1", bestWpm: 0, stars: 0, rounds: 0, tricky: {}, seen: {}, sessions: [], mute: false, keySound: "red", voice: "au-female", practised: {}, practiseOrder: "order", learned: {}, streak: {}, lang: "en", byLang: {}, setAt: {} });
  // Names start with a capital letter. A blank name stays blank: the welcome form asks for one.
  const tidyName = (n) => { n = (n || "").trim(); return n ? n[0].toUpperCase() + n.slice(1) : ""; };
  const newId = () => "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const store = (() => {
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.users) return s; } catch { /* start fresh */ }
    const s = { current: null, users: {} };
    try {
      const old = JSON.parse(localStorage.getItem(OLD_KEY));
      if (old && typeof old === "object") {
        const id = newId();
        s.users[id] = { ...DEFAULTS(), ...old, name: tidyName(old.name) || "Luke", id };
        s.current = id;
      }
    } catch { /* nothing to bring over */ }
    return s;
  })();
  for (const u of Object.values(store.users)) {
    for (const [k, v] of Object.entries(DEFAULTS())) if (!(k in u)) u[k] = v;
    // A 1.0 profile has no school year: take its level as the year (it can be changed in Settings).
    if (!/^Y[1-6]$/.test(u.year)) u.year = /^Y[1-6]$/.test(u.bucket) ? u.bucket : "Y1";
    // The first key sounds were replaced by five switches (2026-10-27): keep each user's nearest one.
    u.keySound = { soft: "red", cushioned: "red", thock: "black", tactile: "brown", clicky: "blue" }[u.keySound] || u.keySound;
  }
  let profile = store.users[store.current] || DEFAULTS(); // replaced by useProfile() once someone is chosen
  const saveLocal = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage unavailable */ } };
  // A change to the current user's progress or settings: saved here, and for a Google user also sent to the
  // cloud a few seconds later (onSave is set in the Google section).
  let onSave = null;
  const save = () => { saveLocal(); if (onSave) onSave(); };
  // When each setting was last changed by hand (user's bug report, 2026-11-04: Practice order went back to In order
  // after another device's sync). A sync keeps, setting by setting, the value changed last (mergeProfile).
  const stamp = (...keys) => { profile.setAt = profile.setAt || {}; const now = new Date().toISOString(); for (const k of keys) profile.setAt[k] = now; };
  // A user's scores and history, as they are after Clear history or for a language not used yet.
  const FRESH = () => ({ bestWpm: 0, stars: 0, rounds: 0, tricky: {}, seen: {}, sessions: [], practised: {}, learned: {}, streak: {}, beeToday: null });
  // Each language keeps its own history and voice (user's request, 2026-11-04): the profile holds the current
  // language's, and profile.byLang[lang] the others', put away by stashLang() and brought back by restoreLang().
  // Sessions carry their language, so a sync puts another device's sessions under the right one.
  const LANG_KEYS = [...Object.keys(FRESH()), "voice"];
  // A session with no language (saved before 2026-11-04) is English (user's request): untagged() files it there.
  // A session whose words are Chinese characters is Chinese, whatever it says (1.18 could save a Chinese round as
  // English when a sync switched the language mid-round: user's bug report, 2026-11-04).
  const HAN = /\p{Script=Han}/u;
  const isChinese = (x) => [...(x.firstTryWords || []), ...(x.struggledWords || [])].some((w) => HAN.test(w));
  function untagged(p) {
    // Mis-filed Chinese sessions go back under Chinese first.
    let moved = false;
    p.byLang = p.byLang || {};
    const lists = [[p.lang || "en", p, "sessions"], ...Object.entries(p.byLang).map(([L, b]) => [L, b, "sessions"])];
    for (const [L, holder] of lists) {
      if (L === "zh" || !holder.sessions) continue;
      const wrong = holder.sessions.filter(isChinese);
      if (!wrong.length) continue;
      holder.sessions = holder.sessions.filter((x) => !isChinese(x));
      for (const x of wrong) x.lang = "zh";
      const zh = (p.lang || "en") === "zh" ? p : (p.byLang.zh || (p.byLang.zh = { ...FRESH(), voice: "zh-female" }));
      zh.sessions = [...zh.sessions, ...wrong].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-500);
      moved = true;
    }
    const old = p.sessions.filter((x) => !x.lang);
    if (!old.length) return moved;
    for (const x of old) x.lang = "en";
    if ((p.lang || "en") === "en") return true;
    p.byLang = p.byLang || {};
    const en = p.byLang.en || (p.byLang.en = { ...FRESH(), voice: "au-female" });
    en.sessions = [...(en.sessions || []), ...old].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-500);
    p.sessions = p.sessions.filter((x) => x.lang !== "en");
    return true;
  }
  function stashLang(p) {
    untagged(p);
    const L = p.lang || "en";
    p.byLang = p.byLang || {};
    p.byLang[L] = Object.fromEntries(LANG_KEYS.map((k) => [k, p[k]]));
  }
  function restoreLang(p, L) {
    p.byLang = p.byLang || {};
    const kept = p.byLang[L];
    delete p.byLang[L];
    Object.assign(p, FRESH(), { voice: DEFAULT_VOICE[L] }, kept || {}, { lang: L });
  }
  // Profiles saved before sessions had a language: filed once, and saved (only if something moved).
  if (Object.values(store.users).map(untagged).some(Boolean)) saveLocal();

  // ---------- Language ----------
  // English or Danish, chosen per user in Settings (user's request, 2026-10-29). It sets the words
  // (words.js or words-da.js), the keyboard layout, the voices and the page's text. The interface copy is keyed
  // (copy.js, 2026-12-12): the code asks t("tz.<area>.<slug>.<part>"), index.html carries data-tz keys that
  // translatePage() fills; tx(en, da) is left only for pairs that are data or built from several runtime values.
  // The language on screen: the user's, except that a link ending #dk (or #da, #en) opens the start screens
  // in that language before anyone is chosen, and a new user made there starts in it (user's request: #dk).
  // The start screens use store.lang: the language picked in Settings there, or else the last chosen user's
  // (Hermes R39.1). It is kept in step in useProfile() and switchLang().
  // Chinese (user's request, 2026-11-04): words-zh.js's words, shown in characters and typed as pinyin without
  // tones on the English keyboard, with a Mandarin voice. The page's own text stays English (tx() gives English
  // for "zh"); only the words, the voices and the typing change.
  const HASH_LANG = { "#dk": "da", "#da": "da", "#en": "en", "#zh": "zh", "#cn": "zh" }[location.hash.toLowerCase()] || null;
  let shownLang = HASH_LANG || store.lang || (store.users[store.current] ? profile.lang : "en");
  const DA = () => shownLang === "da";
  const ZH = () => shownLang === "zh";
  // The language whose words, voices and layout are used: "en", "da" or "zh".
  const wordLang = () => (shownLang === "da" || shownLang === "zh" ? shownLang : "en");
  const tx = (en, da) => (DA() ? da : en);
  // The copy for a key in the language on screen (English for Chinese, as tx()), with {name} filled from vars
  // (values only: the braces are never parsed further). A key copy.js lacks throws in the test build
  // (deploy_test.py sets COPY_STRICT) and is logged once in a plain build, which shows the English or the key.
  const COPY_STRICT = true; // test build only // the test build: true (deploy_test.py)
  const copyMissed = new Set();
  function t(key, vars) {
    let s = COPY[DA() ? "da" : "en"][key];
    if (s === undefined) {
      if (COPY_STRICT) throw new Error("copy: missing " + key);
      if (!copyMissed.has(key)) { copyMissed.add(key); console.warn("copy: missing " + key); }
      s = COPY.en[key] !== undefined ? COPY.en[key] : key;
    }
    if (!vars) return s;
    return s.replace(/\{([a-z0-9]+)\}/g, (m, k) => {
      if (k in vars) return String(vars[k]);
      if (!copyMissed.has(key + m)) { copyMissed.add(key + m); console.warn(`copy: missing value ${m} for ${key}`); }
      return m;
    });
  }

  // ---------- Keyboard model ----------
  // A full-size keyboard laid out like TypingClub's: every row is 15 key-widths wide,
  // so the rows stagger the way a real keyboard does. [label, id, width]; a bare string is a 1-wide key.
  // Danish is the Danish layout (user's request, 2026-10-29): å, æ and ø where a Danish keyboard has them,
  // the < key beside the left Shift, and Enter over two rows (the lower half is "enter-2", typing Enter too).
  // Enter and Shift show ↵ and ⇧, as on Danish keyboards (the narrow keys can't fit the words on a phone).
  const LAYOUTS = {
    en: {
      rows: [
        ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", ["backspace", "backspace", 2]],
        [["tab", "tab", 1.5], "q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]", ["\\", "\\", 1.5]],
        [["caps lock", "caps", 1.75], "a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'", ["enter", "enter", 2.25]],
        [["shift", "shift-l", 2.25], "z", "x", "c", "v", "b", "n", "m", ",", ".", "/", ["shift", "shift-r", 2.75]],
        [["ctrl", "ctrl-l", 2.25], ["alt", "alt-l", 1.5], ["", " ", 6.25], ["alt", "alt-r", 1.5], ["ctrl", "ctrl-r", 3.5]],
      ],
      fingers: {
        "left pinky": "`1qaz", "left ring": "2wsx", "left middle": "3edc", "left index": "45rtfgvb",
        "right index": "67yuhjnm", "right middle": "8ik,", "right ring": "9ol.", "right pinky": "0-=p[];'/\\",
      },
      shifted: { "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
        "_": "-", "+": "=", "{": "[", "}": "]", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/", "~": "`", "|": "\\" },
    },
    da: {
      rows: [
        ["½", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "+", "´", ["backspace", "backspace", 2]],
        [["tab", "tab", 1.5], "q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "å", "¨", ["↵", "enter", 1.5]],
        [["caps lock", "caps", 1.75], "a", "s", "d", "f", "g", "h", "j", "k", "l", "æ", "ø", "'", ["", "enter-2", 1.25]],
        [["⇧", "shift-l", 1.25], "<", "z", "x", "c", "v", "b", "n", "m", ",", ".", "-", ["⇧", "shift-r", 2.75]],
        [["ctrl", "ctrl-l", 2.25], ["alt", "alt-l", 1.5], ["", " ", 6.25], ["alt gr", "alt-r", 1.5], ["ctrl", "ctrl-r", 3.5]],
      ],
      fingers: {
        "left pinky": "½1qaz<", "left ring": "2wsx", "left middle": "3edc", "left index": "45rtfgvb",
        "right index": "67yuhjnm", "right middle": "8ik,", "right ring": "9ol.", "right pinky": "0+´på¨æø'-",
      },
      shifted: { "§": "½", "!": "1", '"': "2", "#": "3", "¤": "4", "%": "5", "&": "6", "/": "7", "(": "8", ")": "9",
        "=": "0", "?": "+", "`": "´", "^": "¨", "*": "'", ">": "<", ";": ",", ":": ".", "_": "-" },
    },
  };
  // The current user's layout, set by setLayout(): its rows, which finger types each key, Shift's symbols,
  // and each key's row (for its sound).
  let ROWS, SHIFTED, SHIFT_LABEL;
  const fingerOf = {}, rowOf = {};
  function setLayout() {
    const L = LAYOUTS[DA() ? "da" : "en"];
    ROWS = L.rows;
    SHIFTED = L.shifted;
    SHIFT_LABEL = Object.fromEntries(Object.entries(SHIFTED).map(([sym, key]) => [key, sym]));
    for (const o of [fingerOf, rowOf]) for (const k of Object.keys(o)) delete o[k];
    for (const [f, keys] of Object.entries(L.fingers)) for (const k of keys) fingerOf[k] = f;
    Object.assign(fingerOf, { " ": "thumb", tab: "left pinky", caps: "left pinky", "shift-l": "left pinky",
      backspace: "right pinky", enter: "right pinky", "enter-2": "right pinky", "shift-r": "right pinky" });
    rowOf.escape = 0;
    ROWS.forEach((row, r) => row.forEach((spec) => { rowOf[Array.isArray(spec) ? spec[1] : spec] = r; }));
  }
  setLayout();

  let capsOn = false; // Caps Lock, as last reported by the real keyboard
  let shiftHeld = false;

  // Which on-screen key types ch, and whether Shift is needed (letters flip when Caps Lock is on).
  function baseKey(ch) {
    if (SHIFTED[ch]) return { key: SHIFTED[ch], shift: true };
    const lower = ch.toLowerCase();
    if (lower !== ch.toUpperCase()) return { key: lower, shift: (ch !== lower) !== capsOn };
    return { key: ch, shift: false };
  }

  function buildKeyboard() {
    const kbd = $("#kbd");
    kbd.textContent = "";
    for (const row of ROWS) {
      const el = document.createElement("div");
      el.className = "row";
      for (const spec of row) {
        const [label, id, width] = Array.isArray(spec) ? spec : [spec, spec, 1];
        const k = document.createElement("div");
        k.className = "key " + (id === "enter-2" ? "mod" : (fingerOf[id] || "mod").split(" ").pop());
        if (id.length > 1) k.classList.add("named");
        if (id === "f" || id === "j") k.classList.add("bump");
        k.style.setProperty("--w", width);
        k.dataset.key = id;
        k.textContent = label;
        if (id === "backspace") k.dataset.short = "⌫"; // phones show the symbol: the word doesn't fit (user, 2026-11-01)
        el.append(k);
      }
      kbd.append(el);
    }
  }
  const keyEl = (id) => document.querySelector(`.kbd [data-key="${CSS.escape(id)}"]`);

  // The on-screen keys show what they would type right now: Caps Lock makes letters capital,
  // Shift makes symbols and flips letters (so Shift with Caps Lock on gives lower case).
  function refreshKeyboard() {
    for (const k of document.querySelectorAll(".kbd .key")) {
      const id = k.dataset.key;
      if (id.length !== 1 || id === " ") continue;
      const isLetter = id !== id.toUpperCase();
      k.textContent = isLetter ? (shiftHeld !== capsOn ? id.toUpperCase() : id) : shiftHeld ? SHIFT_LABEL[id] || id : id;
    }
    keyEl("shift-l").classList.toggle("held", shiftHeld);
    keyEl("shift-r").classList.toggle("held", shiftHeld);
    keyEl("caps").classList.toggle("locked", capsOn);
  }
  function readModifiers(e) {
    if (e.fromScreen) return; // a tap on the on-screen keyboard: Shift and Caps Lock are set by tapKey()
    const caps = e.getModifierState ? e.getModifierState("CapsLock") : capsOn;
    if (caps === capsOn && e.shiftKey === shiftHeld) return;
    const capsChanged = caps !== capsOn;
    capsOn = caps;
    shiftHeld = e.shiftKey;
    refreshKeyboard();
    if (capsChanged && game && !$("#play").hidden) showNextKey(); // Shift may now be needed or not
  }
  document.addEventListener("keydown", readModifiers);
  document.addEventListener("keyup", readModifiers);
  window.addEventListener("blur", () => { shiftHeld = false; refreshKeyboard(); });

  // ---------- Tapping or clicking the on-screen keyboard ----------
  // Each key types what it shows (user's request, 2026-10-27, for touch screens and the mouse): the tap is
  // sent through the same keydown handler as a real key. The on-screen Shift works for the next key only,
  // and Caps Lock toggles. Tab, backspace, ctrl and alt type nothing, as on the real keyboard in the games.
  let screenShift = false;
  function tapKey(id) {
    if (id === "shift-l" || id === "shift-r" || id === "caps") pressSound(id);
    if (id === "shift-l" || id === "shift-r") {
      screenShift = shiftHeld = !screenShift;
      return refreshKeyboard();
    }
    if (id === "caps") {
      capsOn = !capsOn;
      refreshKeyboard();
      if (game && !$("#play").hidden) showNextKey(); // Shift may now be needed or not
      return;
    }
    let key = null;
    if (id === "enter" || id === "enter-2") key = "Enter";
    else if (id === " ") key = " ";
    else if (id.length === 1) {
      const isLetter = id !== id.toUpperCase();
      key = isLetter ? (shiftHeld !== capsOn ? id.toUpperCase() : id) : shiftHeld ? SHIFT_LABEL[id] || id : id;
    }
    if (!key) { if (game && !$("#play").hidden) pressSound(id); return; } // tab, backspace, ctrl, alt: a sound only
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    ev.fromScreen = true;
    document.dispatchEvent(ev);
    if (screenShift) {
      screenShift = shiftHeld = false;
      refreshKeyboard();
    }
  }
  $("#kbd").addEventListener("pointerdown", (e) => {
    const k = e.target.closest(".key");
    if (!k) return;
    e.preventDefault(); // no text selection, no focus change, no double-tap zoom
    tapKey(k.dataset.key);
  });
  // Lifting the finger (or the mouse button) plays the release sound.
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
    $("#kbd").addEventListener(ev, (e) => { const k = e.target.closest(".key"); if (k) releaseSound(k.dataset.key); });
  }

  // ---------- Sound ----------
  // iPhones and iPads on silent (the ring/silent switch) mute a web page's sound; Settings > Voice says so.
  // 1.05 asked iOS to play like a music app (navigator.audioSession.type = "playback") so the switch didn't mute
  // it. Reverted (user's request, 2026-10-31): on an iPad with an external keyboard, keys then went missing,
  // with only about one press every 6 seconds reaching the page after each key sound.
  let audio;
  function tone(freq, dur = 0.08, type = "sine", vol = 0.05) {
    if (muted()) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state !== "running") audio.resume(); // see keySound()
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
      o.connect(g).connect(audio.destination);
      o.start(); o.stop(audio.currentTime + dur);
    } catch { /* no audio */ }
  }
  // Key sounds, chosen in Settings: five mechanical keyboard switches (user's choice, 2026-10-27).
  // Recordings from kbsim by Thomas Lai (MIT licence, see sounds/SOURCE.md): one press sound per keyboard
  // row (GENERIC_R0..R4, so Esc, Tab, Caps Lock and Shift sound like their rows), Space, Enter and Backspace's
  // own press and release where the switch has them, and a release sound when the key comes up. A switch's
  // files are fetched and decoded the first time it is used; the artifact copy carries them in
  // window.TZ_SOUNDS (tools/bundle.py).
  const SWITCHES = { red: true, black: true, yellow: true, brown: true, blue: false }; // true: has Space/Enter/Backspace files
  const SPECIAL = { " ": "SPACE", enter: "ENTER", backspace: "BACKSPACE" };
  const loaded = {}; // switch -> Promise, with .bufs { "press/GENERIC_R1": AudioBuffer, ... }
  const sounding = new Set(); // keys whose press played, so their release plays when they come up
  const currentSwitch = () => (profile.keySound === "off" ? null : SWITCHES[profile.keySound] !== undefined ? profile.keySound : "red");
  function loadSwitch(sw) {
    if (!sw) return Promise.resolve();
    if (loaded[sw]) return loaded[sw];
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); } catch { return Promise.resolve(); }
    const names = ["release/GENERIC"];
    for (let r = 0; r < 5; r++) names.push(`press/GENERIC_R${r}`);
    if (SWITCHES[sw]) for (const n of Object.values(SPECIAL)) names.push(`press/${n}`, `release/${n}`);
    const bufs = {};
    loaded[sw] = Promise.all(names.map((n) => {
      const path = `sounds/${sw}/${n}.mp3`;
      return fetch((window.TZ_SOUNDS && window.TZ_SOUNDS[path]) || path)
        .then((r) => r.arrayBuffer())
        .then((a) => new Promise((ok, no) => audio.decodeAudioData(a, ok, no)))
        .then((b) => { bufs[n] = b; })
        .catch(() => { /* a missing file stays silent */ });
    }));
    loaded[sw].bufs = bufs;
    return loaded[sw];
  }
  // Plays the press (or release) recording for an on-screen key id ("a", " ", "shift-l", "escape"…).
  function keySound(id, phase = "press") {
    const sw = currentSwitch();
    if (muted() || !sw) return;
    loadSwitch(sw);
    const bufs = loaded[sw] && loaded[sw].bufs;
    const name = SPECIAL[id] && SWITCHES[sw] ? `${phase}/${SPECIAL[id]}`
      : phase === "press" ? `press/GENERIC_R${rowOf[id] ?? 1}` : "release/GENERIC";
    const buf = bufs && bufs[name];
    if (!buf) return; // still loading
    try {
      // Safari also has "interrupted" (another sound, such as the spoken word, took over on iPhone/iPad):
      // resume from anything but running, or every key stays silent after the first word is read.
      if (audio.state !== "running") audio.resume();
      const src = audio.createBufferSource(), g = audio.createGain();
      src.buffer = buf;
      g.gain.value = 0.8;
      src.connect(g).connect(audio.destination);
      src.start();
    } catch { /* no audio */ }
  }
  const pressSound = (id) => { keySound(id); sounding.add(id); };
  const releaseSound = (id) => { if (sounding.delete(id)) keySound(id, "release"); };
  // Keys that type nothing still make their sound during a game, like a real keyboard.
  const SOUND_ID = { CapsLock: "caps", Escape: "escape", Backspace: "backspace", Tab: "tab", Enter: "enter" };
  function soundId(e) {
    if (e.key === "Shift") return e.code === "ShiftRight" ? "shift-r" : "shift-l";
    if (e.key === "Control") return e.code === "ControlRight" ? "ctrl-r" : "ctrl-l";
    if (e.key === "Alt") return e.code === "AltRight" ? "alt-r" : "alt-l";
    return SOUND_ID[e.key];
  }
  document.addEventListener("keydown", (e) => {
    if (e.repeat || !game || $("#play").hidden) return;
    const id = soundId(e);
    if (id) pressSound(id);
  });
  document.addEventListener("keyup", (e) => {
    if (!game || $("#play").hidden) return sounding.clear(); // left the round with a key still down: no stray release
    const id = soundId(e) || (e.key && e.key.length === 1 ? baseKey(e.key).key : null);
    if (id) releaseSound(id);
  });
  const sfx = {
    miss: () => tone(150, 0.15, "triangle", 0.06),
    chime: () => { tone(784, 0.25); setTimeout(() => tone(1047, 0.35), 110); },
  };
  // A triumph sound when a Spelling Bee ends, bigger with more stars (user's picks, 2026-11-02, from six made for
  // them: 1A "Little lift", 2A "Bright arpeggio", 3B "Rocket sparkle"). Made here like the other sounds, so it
  // needs no file and works offline. Spelling Bee is never muted, so neither is this.
  function triumph(stars) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state !== "running") audio.resume();
    } catch { return; }
    const a = audio, at = a.currentTime + 0.05;
    const C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5, E6 = 1318.51, G6 = 1567.98, C7 = 2093;
    // One note: brass-like (triangle and a quieter octave) or a bell (sine partials), quick attack, gentle fade.
    const note = (at, f, dur, vol = 0.12, bell = false) => {
      const g = a.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
      g.gain.setValueAtTime(vol, at + Math.max(0.03, dur * 0.6));
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      g.connect(a.destination);
      for (const [type, mult, level] of bell ? [["sine", 1, 1], ["sine", 2, 0.35], ["sine", 3, 0.12]] : [["triangle", 1, 1], ["sine", 2, 0.25]]) {
        const o = a.createOscillator(), og = a.createGain();
        o.type = type; o.frequency.value = f * mult; og.gain.value = level;
        o.connect(og).connect(g); o.start(at); o.stop(at + dur + 0.05);
      }
    };
    if (stars === 1) { note(at, C5, 0.18, 0.1); note(at + 0.15, E5, 0.18, 0.1); note(at + 0.3, G5, 0.45, 0.1); }
    else if (stars === 2) {
      [C5, E5, G5, C6].forEach((f, i) => note(at + i * 0.09, f, 0.18, 0.1));
      [C5, E5, G5, C6].forEach((f) => note(at + 0.4, f, 0.9, 0.07));
    } else if (stars >= 3) {
      [C5, E5, G5, C6, E6, G6].forEach((f, i) => note(at + i * 0.07, f, 0.2, 0.09));
      [C5, G5, C6, E6].forEach((f) => note(at + 0.5, f, 1.4, 0.08));
      for (let i = 0; i < 9; i++) note(at + 0.55 + i * 0.06, [C7, G6, E6][i % 3] * (1 + i * 0.002), 0.25, 0.035, true);
    }
  }

  // Speaks each text in turn with a one-second pause between them.
  // Any new call (or leaving the game) stops a sequence that is still playing.
  // The voice for words and sentences: three choices (user's request, 2026-10-27: Daniel, Samantha and Karen,
  // Karen by default; no Automatic, Female or Male). Those are Apple voices, so on other devices each choice
  // uses the nearest voice there, shown under its real name: a British man, an American woman, an Australian
  // woman. Names are matched from the start ("Microsoft Zira - English (United States)"); the first match wins.
  // Danish (user's request, 2026-10-29): Apple's Sara and Magnus, Windows' Helle, Edge's Christel and Jeppe.
  const VOICES = { en: [
    { id: "gb-male", accent: "British", kind: "male", lang: "en-GB",
      names: ["daniel", "google uk english male", "microsoft ryan", "microsoft george", "microsoft thomas", "arthur", "oliver"] },
    { id: "us-female", accent: "American", kind: "female", lang: "en-US",
      names: ["samantha", "google us english", "microsoft jenny", "microsoft aria", "microsoft zira", "ava", "allison", "susan"] },
    { id: "au-female", accent: "Australian", kind: "female", lang: "en-AU",
      names: ["karen", "microsoft natasha", "microsoft catherine", "catherine"] },
  ], da: [
    { id: "da-female", accent: "Danish", kind: "female", lang: "da-DK",
      names: ["sara", "microsoft christel", "microsoft helle", "helle"] },
    { id: "da-male", accent: "Danish", kind: "male", lang: "da-DK",
      names: ["magnus", "microsoft jeppe", "jeppe"] },
  ],
  // Mandarin (Putonghua): Apple's Tingting / Lili, Google's 普通话, Microsoft's Xiaoxiao / Huihui and Yunxi / Kangkang.
  zh: [
    { id: "zh-female", accent: "Mandarin", kind: "female", lang: "zh-CN",
      names: ["tingting", "ting-ting", "lili", "google 普通话", "microsoft xiaoxiao", "microsoft huihui", "xiaoxiao", "huihui"] },
    { id: "zh-male", accent: "Mandarin", kind: "male", lang: "zh-CN",
      names: ["microsoft yunxi", "microsoft kangkang", "yunxi", "kangkang", "li-mu", "yu-shu"] },
  ] };
  const DEFAULT_VOICE = { en: "au-female", da: "da-female", zh: "zh-female" };
  // Earlier test builds saved "daniel", "samantha" or "karen".
  const OLD_VOICE = { daniel: "gb-male", samantha: "us-female", karen: "au-female" };
  // When a device has none of a choice's voices, the list is topped up with its other English voices: British
  // women first (the default Google voice on Windows), then any. Their kind is guessed from the name.
  const FEMALE = /female|tingting|ting-ting|lili|meijia|mei-jia|xiaoxiao|huihui|yaoyao|samantha|karen|catherine|natasha|zira|jenny|aria|hazel|susan|sonia|libby|serena|kate|moira|tessa|ava\b|allison|google us english|sara|helle|christel/i;
  const MALE = /\bmale\b|yunxi|kangkang|li-mu|yu-shu|daniel|ryan|george|thomas|david|mark\b|guy\b|william|arthur|oliver|rishi|\blee\b|james|magnus|jeppe/i;
  const ACCENTS = { "en-GB": "British", "en-US": "American", "en-AU": "Australian", "en-IE": "Irish", "en-IN": "Indian",
    "en-ZA": "South African", "en-NZ": "New Zealand", "en-CA": "Canadian", "da-DK": "Danish", "zh-CN": "Mandarin", "zh-TW": "Mandarin (Taiwan)" };
  const langOf = (v) => v.lang.replace("_", "-");
  // The device's voices in the user's language.
  const langVoices = () => ("speechSynthesis" in window ? speechSynthesis.getVoices() : [])
    // Chinese: Mandarin voices only (zh-CN, zh-TW, cmn), never Cantonese (zh-HK, yue), which reads characters differently.
    .filter((v) => ({ da: /^da([-_]|$)/i, zh: /^(zh|cmn)([-_](cn|tw|hans|hant|sg)|$)/i }[wordLang()] || /^en([-_]|$)/i).test(v.lang));
  const startsWith = (v, n) => new RegExp("^" + n + "\\b", "i").test(v.name);
  // The three entries this device offers: [{ id, voice, label }], at most three, no voice twice.
  function voiceChoices(vs = langVoices()) {
    const used = new Set(), out = [];
    for (const x of VOICES[wordLang()]) {
      let v = null;
      for (const n of x.names) {
        const named = vs.filter((w) => !used.has(w) && startsWith(w, n));
        v = named.find((w) => w.name.toLowerCase() === n) || named[0]; // "Daniel" before "Daniel (Enhanced)"
        if (v) break;
      }
      // Android names its voices by language only ("English Australia"), so take that accent's voice.
      v = v || vs.find((w) => !used.has(w) && langOf(w) === x.lang && !(x.kind === "female" ? MALE : FEMALE).test(w.name));
      if (v) { used.add(v); out.push({ id: x.id, voice: v, accent: x.accent, kind: (x.kind === "female" ? FEMALE : MALE).test(v.name) ? x.kind : "" }); }
    }
    const rest = vs.filter((w) => !used.has(w))
      .sort((a, b) => (langOf(b) === "en-GB" && FEMALE.test(b.name)) - (langOf(a) === "en-GB" && FEMALE.test(a.name)));
    for (const v of rest) {
      if (out.length >= 3) break;
      // iOS can list the same voice twice ("Sara" and "Sara"): one entry per name (user's report, 2026-10-29).
      if (out.some((c) => shortName(c.voice) === shortName(v))) continue;
      used.add(v);
      out.push(extraVoice(v));
    }
    return out;
  }
  // The name shown in Settings: "Microsoft Ryan Online (Natural) - English (United Kingdom)" → "Ryan".
  const shortName = (v) => v.name.replace(/\s+-\s+(English|Danish|Dansk|Chinese).*$/, "").replace(/^Microsoft\s+/, "").replace(/\s+Online \(Natural\)$/, "");
  const extraVoice = (v) => ({ id: v.voiceURI, voice: v, accent: ACCENTS[langOf(v)] || v.lang,
    kind: FEMALE.test(v.name) ? "female" : MALE.test(v.name) ? "male" : "" });
  // The saved choice if this device can meet it, even when a changed voice list (Edge's online voices arriving,
  // a voice pack added) has pushed it out of the three (Hermes R19.1); else the Australian woman (the default),
  // else a British woman (Chrome on Windows, Hermes R19.2), else the first woman listed, else the first entry.
  function chosenVoice(cs = voiceChoices()) {
    const want = OLD_VOICE[profile.voice] || profile.voice;
    // A voice saved by its voiceURI (earlier builds) that is already one of the three is that entry, not a 4th.
    const kept = !cs.some((c) => c.id === want || c.voice.voiceURI === want) && langVoices().find((v) => v.voiceURI === want);
    return cs.find((c) => c.id === want || c.voice.voiceURI === want) || (kept ? extraVoice(kept) : null) || cs.find((c) => c.id === DEFAULT_VOICE[wordLang()]) ||
      cs.find((c) => c.kind === "female" && langOf(c.voice) === "en-GB") || cs.find((c) => c.kind === "female") || cs[0] || null;
  }
  function pickVoice() {
    const c = chosenVoice();
    return c ? c.voice : null;
  }
  // Sound is always on in Spelling Bee (it is spoken, and its mute button is hidden) and while Settings is open
  // (to try voices and key sounds). profile.mute itself is left as it was, so it applies again everywhere else
  // (user's request, 2026-10-28).
  // Spelling Bee and Practice always have sound (Practice: user's report, 2026-11-04, no word or key sound there when
  // the account's mute was on): they are about hearing the word. Mute still applies to the other games.
  const muted = () => profile.mute && !(game && (game.mode === "spell" || game.mode === "practise") && !$("#play").hidden) && $("#sheet").hidden;
  let speechRun = 0;
  let speakTimer = 0; // the short wait before a new item is spoken; cleared by stopSpeech()
  // texts are said one after another with a 1 s gap; sayThenSpell() uses a shorter one.
  const speak = (...texts) => speakGap(1000, ...texts);
  function speakGap(gap, ...all) {
    const texts = all.filter(Boolean); // a Chinese word has no sentence
    const run = ++speechRun;
    if (muted() || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const say = (i) => {
      if (run !== speechRun || i >= texts.length) return;
      const u = new SpeechSynthesisUtterance(texts[i]);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.lang = voice ? voice.lang : ZH() ? "zh-CN" : tx("en-GB", "da-DK");
      u.rate = 0.85;
      u.onend = () => setTimeout(() => say(i + 1), gap);
      speechSynthesis.speak(u);
    };
    say(0);
  }
  // A word letter by letter, for Practice (user's request, 2026-11-01): "joyfully" → "J O Y F U L L Y".
  // Capitals, so voices say each letter's name; an apostrophe or hyphen is said by name. Spaces, not commas,
  // between them, so the letters come without a pause between each (user's request, 2026-11-01).
  const spelledOut = (w) => [...w].map((c) => (c === "'" ? t("tz.play.apostrophe.text") : c === "-" ? t("tz.play.hyphen.text")
    : c === " " ? t("tz.play.space.text") : c.toUpperCase())).join(" ");
  // Practice: the word, then its spelling 0.3 s later (user's request, 2026-11-01: a shorter pause than 1 s).
  // In Chinese the word is said again instead: a Mandarin voice reading pinyin letters makes no sense.
  const sayThenSpell = (w) => (ZH() ? speakGap(600, w, w) : speakGap(300, w, spelledOut(w)));
  const stopSpeech = () => { clearTimeout(speakTimer); speechRun++; if ("speechSynthesis" in window) speechSynthesis.cancel(); };

  // ---------- Building a round ----------
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // Chinese words also carry their pinyin with tones and the typed form, one syllable per character with spaces
  // between (words-zh.js: "peng you"). The spaces are only drawn (user's requests, 2026-11-04): the target is
  // typed without them ("pengyou"), and `breaks` holds the letters after which the line leaves a gap.
  const syllableBreaks = (spaced) => { const out = new Set(); let at = 0; for (const s of spaced.split(" ").slice(0, -1)) out.add((at += s.length) - 1); return out; };
  // The tone mark of each typed letter that carries one, from the toned pinyin (user's request, 2026-11-04: only the
  // tones are shown above the line, not the letters): 蜜蜂 mì fēng -> { 1: "ˋ", 3: "ˉ" } over "mifeng".
  const TONE_MARK = { "\u0304": "ˉ", "\u0301": "ˊ", "\u030c": "ˇ", "\u0300": "ˋ" };
  const tonesOf = (pinyin) => {
    const out = {}; let i = 0;
    for (const c of pinyin.normalize("NFD")) {
      if (TONE_MARK[c]) out[i - 1] = TONE_MARK[c];
      else if (/[a-z]/i.test(c)) i++;
    }
    return out;
  };
  const toWord = ([word, meaning, sentence, why, pinyin, spaced]) =>
    ({ word, meaning, sentence, why: why === "simple, phonetic" ? "" : why,
      ...(spaced ? { pinyin, type: spaced.replace(/ /g, ""), breaks: syllableBreaks(spaced), tones: tonesOf(pinyin) } : {}) });
  const typeOf = (w) => w.type || w.word; // what is typed: the word itself, or a Chinese word's pinyin
  const groups = () => ({ da: WORD_GROUPS_DA, zh: WORD_GROUPS_ZH }[wordLang()] || WORD_GROUPS);
  const allWords = () => groups().flatMap((g) => g.words.map(toWord));
  // One level per school year (wordlist/years.txt), with hand-picked sample words.
  // `name` matches words.js and the saved level; `label` is what the button shows. In Danish the years are
  // Danish school classes of the same age (Year 1 is 0. klasse), with words-da.js's words.
  const BUCKETS = [
    { name: "Y1", en: "Year 1", da: "0. klasse", sample: ["dog, house, friend", "kat, hus, ven", "你好, 朋友, 苹果"] },
    { name: "Y2", en: "Year 2", da: "1. klasse", sample: ["because, people, water", "fordi, hjerte, hvalp", "时间, 帮助, 漂亮"] },
    { name: "Y3", en: "Year 3", da: "2. klasse", sample: ["answer, remember, young", "pludselig, nysgerrig, fløjte", "世界, 勇敢, 发现"] },
    { name: "Y4", en: "Year 4", da: "3. klasse", sample: ["believe, surprise, library", "hemmelighed, chokolade, bjerg", "历史, 合作, 风景"] },
    { name: "Y5", en: "Year 5", da: "4. klasse", sample: ["queue, receive, doubt", "kø, modtage, tvivl", "祖国, 智慧, 探索"] },
    { name: "Y6", en: "Year 6", da: "5. klasse", sample: ["necessary, rhythm, conscience", "rytme, succes, champignon", "一心一意, 奋斗, 灿烂"] },
  ];
  // Each level's label and words in the user's language (applyLang).
  function setBuckets() {
    for (const b of BUCKETS) {
      b.label = tx(b.en, b.da);
      b.words = groups().filter((g) => g.level === b.name).flatMap((g) => g.words);
    }
  }
  // A user's school year unlocks three levels: the year below, their year and the year above,
  // kept inside Year 1 to Year 6 (Year 1: 1-3, Year 3: 2-4, Year 6: 4-6).
  const unlocked = (year) => {
    const from = Math.min(Math.max(+year.slice(1) - 1, 1), 4);
    return [from, from + 1, from + 2].map((n) => "Y" + n);
  };
  const currentBucket = () =>
    BUCKETS.find((b) => b.name === profile.bucket && unlocked(profile.year).includes(b.name)) ||
    BUCKETS.find((b) => b.name === profile.year);
  const yearLabel = (y) => BUCKETS.find((b) => b.name === y)?.label || "";
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // Where the word sits in its sentence, matching whole words only (so "a" never matches inside "cat").
  function findWord(sentence, word) {
    // Letters in any language count (æ, ø, å), so "en" isn't found inside "søen".
    const re = new RegExp(`(?<![\\p{L}\\d_'-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d_'-])`, "iu");
    return sentence.search(re);
  }
  function blankOut(sentence, word) {
    const at = findWord(sentence, word);
    if (at < 0) return escapeHtml(sentence);
    // One underscore per letter, so the gap matches the length of the word.
    const gap = `<span class="gap" aria-label="${t("tz.play.letters.aria", { n: word.length })}">${"_".repeat(word.length)}</span>`;
    return escapeHtml(sentence.slice(0, at)) + gap + escapeHtml(sentence.slice(at + word.length));
  }
  // A Chinese word's example sentence (user's request, 2026-11-04), with the word marked in it.
  const zhSentence = (it) => {
    if (!it.sentence) return "";
    const at = it.sentence.indexOf(it.word);
    const s = at < 0 ? escapeHtml(it.sentence)
      : escapeHtml(it.sentence.slice(0, at)) + `<mark>${escapeHtml(it.word)}</mark>` + escapeHtml(it.sentence.slice(at + it.word.length));
    return `<div class="clue zh-clue" lang="zh-CN">${s}</div>`;
  };
  const tricky = () => t("tz.play.trickybit.text");
  const tip = (it) => (it.why ? `<div class="why">${tricky()} ${escapeHtml(it.why)}</div>` : "");

  // ---------- Warm-up drills ----------
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const pickN = (list, n) => shuffle(list).slice(0, n);

  // Picks n items, preferring the ones practised longest ago (never-seen first), so rounds rotate
  // through the whole level before repeating. profile.seen maps item key -> pick counter.
  let seenTick = 0; // set for each user in useProfile()
  // rank (optional) goes first: a lower rank is picked sooner, whatever was seen when.
  function freshPick(list, n, key, rank = () => 0) {
    const picked = shuffle(list).sort((a, b) => rank(a) - rank(b) || (profile.seen[key(a)] || 0) - (profile.seen[key(b)] || 0)).slice(0, n);
    seenTick++;
    for (const it of picked) profile.seen[key(it)] = seenTick;
    save();
    return shuffle(picked);
  }
  const byWord = (w) => w.word;
  // How Spelling Bee and Word Garden fill a round (user's requests, 2026-10-28 and 2026-11-01): words not yet mastered,
  // those with the shortest run of right-first-try spellings first, then the ones not seen for longest. About one
  // round in three also brings back one mastered word (the one not seen for longest) to check it; otherwise mastered
  // words come only when nothing else is left.
  function pickRound(list, n, mastered) {
    if (n <= 0) return [];
    const notYet = list.filter((w) => !mastered.has(w.word)), known = list.filter((w) => mastered.has(w.word));
    const streakFirst = (w) => profile.streak[w.word] || 0;
    const check = known.length && Math.random() < 1 / 3 ? freshPick(known, 1, byWord) : [];
    const picked = [...check, ...freshPick(notYet, n - check.length, byWord, streakFirst)];
    if (picked.length < n) picked.push(...freshPick(known.filter((w) => !check.includes(w)), n - picked.length, byWord, streakFirst));
    return picked;
  }
  // The level's words mastered so far: in a Spelling Bee also counting this session's spellings.
  const masteredNow = () => masteredOf(game && game.mode === "spell" ? game.res : resultsIn(profile, currentBucket().name));
  const repeat = (n, make) => Array.from({ length: n }, make).join(" ");
  const randomLetters = (keys, groups, size) => repeat(groups, () => Array.from({ length: size }, () => pick(keys)).join(""));
  // Up-and-down reaches from a home key and back: "frf", "jmj".
  // The Danish home row ends in æ (and ø), with å above it.
  const REACHES = ["fr", "fv", "ft", "fg", "fb", "ju", "jm", "jy", "jh", "jn", "de", "dc", "ki", "k,", "sw", "sx", "lo", "l.", "aq", "az"];
  const W = () => (DA() ? WARMUP_DA : WARMUP); // Chinese uses the English drills (the English keyboard)
  const WARMUP_KINDS = [
    ["tz.play.warm.homerow.text", () => randomLetters(tx("asdfghjkl", "asdfghjklæø"), 5, 3)],
    ["tz.play.warm.homewords.text", () => pickN(W().homeWords, 4).join(" ")],
    ["tz.play.warm.toprow.text", () => randomLetters(tx("qwertyuiop", "qwertyuiopå"), 5, 3)],
    ["tz.play.warm.topwords.text", () => pickN(W().topWords, 4).join(" ")],
    ["tz.play.warm.bottomrow.text", () => randomLetters("zxcvbnm", 5, 3)],
    ["tz.play.warm.bottomwords.text", () => pickN(W().bottomWords, 4).join(" ")],
    ["tz.play.warm.reaches.text",
      () => pickN([...REACHES, tx(";p", "æå")], 5).map((r) => r[0] + r[1] + r[0]).join(" ")],
    ["tz.play.warm.numbers.text", () => repeat(4, () => String(10 + Math.floor(Math.random() * 90)))],
    ["tz.play.warm.capitals.text", () => pickN(W().names, 4).join(" ")],
    ["tz.play.warm.punctuation.text", () => pickN(W().phrases, 2).join(" ")],
    ["tz.play.warm.alphabet.text", () => pick(W().pangrams)],
    ["tz.play.warm.levelwords.text",
      () => pickN(currentBucket().words.map((w) => (w[5] || w[0]).replace(/ /g, "")).filter((w) => /^[a-zæøå]{3,7}$/.test(w)), 4).join(" ")],
  ];

  function buildItems(mode) {
    const n = ROUND[mode];
    const pool = currentBucket().words.map(toWord);
    switch (mode) {
      case "warm":
        // Five different kinds of drill each round, each freshly made.
        return shuffle(WARMUP_KINDS).slice(0, n).map(([key, make]) => ({ tag: t(key), target: make() }));
      case "words": {
        // Picked like Spelling Bee's words; words learned here in the last 7 days and not yet spelled in Spelling Bee
        // wait, so the garden doesn't keep teaching the same words (user's request, 2026-11-01).
        const waiting = (w) => Date.parse(profile.learned[w.word]) >= Date.now() - 7 * 864e5;
        const fresh = pickRound(pool.filter((w) => !waiting(w)), n, masteredNow());
        return [...fresh, ...freshPick(pool.filter(waiting), n - fresh.length, byWord)].map((w) => ({ ...w, target: typeOf(w) }));
      }
      case "spell": {
        // Each batch (a "round" of 10): up to 3 words come back for another go, then Word Garden words, then
        // fresh ones. Words already in this session are left out, except the retries.
        const playing = game && game.mode === "spell";
        const round = playing ? game.batch + 1 : 0;
        const missedIn = playing ? game.missedIn : {};
        const used = new Set(playing ? game.items.map((it) => it.word) : []);
        // Twice right first try in a row today: not picked again today, unless the level runs out of other
        // words, and then only as many as the round needs (user's request, 2026-10-28).
        const clean = beeToday().clean;
        const doneToday = (w) => (clean[w.word] || 0) >= 2;
        let left = pool.filter((w) => !used.has(w.word) && !doneToday(w));
        const spare = pool.filter((w) => !used.has(w.word) && doneToday(w));
        // Missed today (in this session or an earlier one): back in a later round, but not the very next one
        // after the miss (user's request, 2026-10-28).
        const missedToday = new Set([...(missedByDay(profile)[new Date().toDateString()] || []), ...Object.keys(missedIn)]);
        const retry = pickN(pool.filter((w) => missedToday.has(w.word) && !doneToday(w) && missedIn[w.word] !== round - 1), 3);
        left = left.filter((w) => !retry.includes(w));
        const tricky = [...retry, ...pickN(left.filter((w) => profile.tricky[w.word]), 3 - retry.length)];
        // Words learned in Word Garden in the last 7 days come a little sooner than the others: at most 2 a round,
        // the ones not seen for longest (user's requests, 2026-10-28 and 2026-11-01, "don't repeat them too much").
        // A word leaves profile.learned once it has been spelled here.
        const week = Date.now() - 7 * 864e5;
        const learned = freshPick(left.filter((w) => !tricky.includes(w) && Date.parse(profile.learned[w.word]) >= week),
          Math.min(2, n - tricky.length), byWord);
        // The rest of the round as pickRound() fills it (mastered words rarely).
        const fresh = pickRound(left.filter((w) => !tricky.includes(w) && !learned.includes(w)), n - tricky.length - learned.length, masteredNow());
        const short = n - tricky.length - learned.length - fresh.length;
        const topUp = short > 0 ? freshPick(spare, short, byWord, (w) => profile.streak[w.word] || 0) : [];
        return shuffle([...tricky, ...learned, ...fresh, ...topUp]).map((w) => ({ ...w, target: typeOf(w), hidden: true }));
      }
      case "tricky": {
        const tricky = allWords().filter((w) => profile.tricky[w.word]);
        return shuffle(tricky).slice(0, n).map((w) => ({ ...w, target: typeOf(w), hidden: true }));
      }
      case "sentences":
        return freshPick(pool, n, (w) => "s:" + w.word).map((w) => ({ ...w, target: w.sentence }));
      case "fixit":
        return freshPick(FIXITS, n, (f) => "f:" + f.right).map((f) => ({ ...f, target: f.right, hidden: true, open: true }));
      case "practise": {
        // Shown, not hidden: he copies each word, as many goes as it takes to get 5 clean ones.
        // Progress is kept (user's request, 2026-10-28): each word starts from its saved clean goes, and words
        // already done are left out. A day can only be started while it has a word left (home and View stats both
        // check, R69/R51.1), so the "all done: run every word again from 0" fallback below no longer happens.
        // Every language's words, so a word always finds its own entry (a Chinese one its pinyin).
        const known = new Map([WORD_GROUPS, WORD_GROUPS_DA, WORD_GROUPS_ZH].flatMap((gs) => gs.flatMap((g) => g.words.map(toWord))).map((w) => [w.word, w]));
        for (const w of allWords()) known.set(w.word, w); // this language's entry first where a word is in two
        const words = missedByDay(profile)[practiceDay] || [];
        const saved = practisedOn(profile, practiceDay);
        const left = words.filter((w) => (saved[w] || 0) < PRACTISE_REPS);
        const list = (left.length ? left : words).map((word) =>
          ({ word, meaning: "", sentence: "", why: "", ...known.get(word), target: known.has(word) ? typeOf(known.get(word)) : word, reps: left.length ? saved[word] || 0 : 0 }));
        return profile.practiseOrder === "random" ? shuffle(list) : list; // Settings > Practice order

      }
    }
  }

  // ---------- Game state ----------
  let game = null;

  // length: "short" or "long" for Spelling Bee (its card's data-length); kept for Play again.
  function start(mode, length) {
    cancelAsk();
    game = null; // a new session must not see the last one's words as used
    loadSwitch(currentSwitch()); // fetch the key sounds now (a click), so the first key isn't silent
    const items = buildItems(mode);
    if (!items.length) return;
    game = { mode, length, items, lang: profile.lang || "en", batch: 0, missedIn: {}, idx: 0, correct: 0, errors: 0, ms: 0, missed: new Set(), firstTry: [], struggled: [], over: false,
      res: mode === "spell" ? resultsIn(profile, currentBucket().name) : {}, newMastered: new Set() };
    game.minutes = mode === "spell" ? LENGTHS[length] || LENGTHS.long : 0;
    if (game.minutes) game.endsAt = Date.now() + game.minutes * 60000;
    $("#modeTitle").textContent = t(TITLES[mode]);
    $("#trail").innerHTML = game.endsAt ? '<i class="time"><b></b></i>' : items.map(() => "<i></i>").join("");
    $("#clock").hidden = !game.endsAt;
    $("#muteBtn").hidden = mode === "spell" || mode === "practise";
    show("play");
    // Phones type on their own keyboard by default (user's request, like TypingClub); tablets show the
    // on-screen one (see TABLET). This runs inside the tap that started the game, which iOS needs before it
    // will show the keyboard.
    $("#kbdToggle").hidden = !TOUCH;
    deviceKeyboard(TOUCH && !TABLET);
    tickClock();
    loadItem();
  }

  // Shows the time left, and ends a timed game at 0:00, or up to GRACE later if a word is being typed.
  function tickClock() {
    if (!game || !game.endsAt || game.over) return;
    const now = game.pausedAt || Date.now(); // frozen while paused
    const left = Math.max(0, game.endsAt - now);
    const secs = Math.ceil(left / 1000);
    const clock = $("#clock");
    clock.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    clock.classList.toggle("low", secs <= 60);
    clock.classList.toggle("paused", !!game.pausedAt);
    // The bar fills from the left as time passes, and flashes red near the end.
    const total = game.minutes * 60000;
    const bar = $("#trail .time b");
    if (bar) {
      bar.style.width = ((total - left) / total) * 100 + "%";
      bar.classList.toggle("ending", left <= total * ENDING);
    }
    clock.classList.toggle("grace", !left && !!game.grace);
    // Paused inside the grace: keep showing the frozen "Finish: n" rather than 0:00.
    if (game.pausedAt && game.grace) clock.textContent = `${t("tz.play.finish.text")}: ${Math.ceil((game.endsAt + GRACE - now) / 1000)}`;
    if (left > 0 || game.pausedAt || $("#play").hidden) return;
    // Time is up. A word he has started gets up to GRACE more to finish; one finished in that time is
    // counted, and next() then ends the game. If it isn't finished by then, it isn't counted.
    const inWord = game.itemStart !== null && !game.wait;
    const graceLeft = game.endsAt + GRACE - now;
    if (inWord && graceLeft > 0) {
      if (!game.grace) {
        game.grace = true;
        $("#msg").className = "msg";
        $("#msg").textContent = t("tz.play.timesupfinish.text");
      }
      clock.textContent = `${t("tz.play.finish.text")}: ${Math.ceil(graceLeft / 1000)}`;
      clock.classList.add("grace");
      return;
    }
    if (game.wait && game.grace) return; // the grace word was just finished: next() ends it after the praise
    finish();
  }

  // The clock pauses while "Leave this round?" is on screen (user's request, 2026-10-26). Resuming moves
  // the end time (and the current word's start, for wpm) on by the paused time, so it isn't counted anywhere.
  function pauseClock() {
    if (game.endsAt && !game.pausedAt) { game.pausedAt = Date.now(); tickClock(); }
  }
  function resumeClock() {
    if (!game.pausedAt) return;
    const paused = Date.now() - game.pausedAt;
    game.endsAt += paused;
    if (game.itemStart !== null) game.itemStart += paused;
    game.pausedAt = null;
    tickClock();
  }

  function loadItem() {
    const it = game.items[game.idx];
    resumeClock(); // a safety net: next() no longer loads a word while "Leave this round?" is up
    Object.assign(game, { typed: "", posErr: 0, revealed: false, itemErr: 0, errAt: new Set(), hinted: false, itemStart: null, wait: false, leaving: null });
    $("#msg").className = "msg";
    $("#msg").innerHTML = "";
    // A Chinese word takes the smaller line too: its card also has the characters and the pinyin hint.
    $("#line").className = "line" + (it.target.length > 24 || it.type ? " small" : "");
    if (!game.endsAt) [...$("#trail").children].forEach((el, i) => { el.className = i < game.idx ? "done" : i === game.idx ? "now" : ""; });
    renderCard(it);
    renderLine();
    // Kept in speakTimer, so leaving or the end of a timed game stops a word that hasn't been spoken yet.
    clearTimeout(speakTimer);
    if (it.hidden && !it.open) speakTimer = setTimeout(() => speak(it.word, it.sentence), 250);
    else if (game.mode === "practise" && (!it.spoken || it.sayAgain)) {
      // Practice says the word and then spells it, on its first go and again after a go with a slip (user's
      // requests, 2026-11-01); a clean go is followed by the next go in silence.
      it.spoken = true;
      it.sayAgain = false;
      speakTimer = setTimeout(() => sayThenSpell(it.word), 250);
    }
    else if (game.mode === "words") speakTimer = setTimeout(() => speak(it.word), 250);
    else if (game.mode === "sentences") speakTimer = setTimeout(() => speak(it.sentence), 250);
  }

  function renderCard(it) {
    const card = $("#card");
    const m = game.mode;
    const means = t("tz.play.means.text");
    if (m === "warm") {
      card.innerHTML = `<div class="tagline">${escapeHtml(it.tag)}</div>`;
    } else if (it.type && (m === "spell" || m === "tricky")) {
      // Chinese: the characters, their meaning and the example sentence with the word marked. The line shows each
      // syllable's tone mark above its letter as a hint (renderLine), not the pinyin itself (user's requests, 2026-11-04).
      card.innerHTML = `<div class="hanzi" lang="zh-CN">${escapeHtml(it.word)}</div>
        <div class="meaning">${t("tz.play.itmeans.text")} ${escapeHtml(it.meaning)}</div>
        ${zhSentence(it)}
        <div class="tools"><button class="ghost" data-say="word">🔊 ${t("tz.play.hearword.text")}</button>${it.sentence ? `<button class="ghost" data-say="sentence">🔊 ${t("tz.play.hearsentence.text")}</button>` : ""}</div>`;
    } else if (it.type) {
      // Chinese, shown (Word Garden, Practice): the characters, their pinyin with tones and the meaning.
      card.innerHTML = (m === "practise" ? `<div class="tagline">${t("tz.play.typerepstimes.text", { reps: PRACTISE_REPS })}</div>
        <div class="reps" role="img" aria-label="${repsSaid(it)}">${repsDots(it)}</div>` : "") +
        `<div class="hanzi" lang="zh-CN">${escapeHtml(it.word)}</div>
        <div class="pinyin">${escapeHtml(it.pinyin)}</div>
        <div class="meaning">${t("tz.play.itmeans.text")} ${escapeHtml(it.meaning)}</div>
        ${zhSentence(it)}
        <div class="tools"><button class="ghost" data-say="word">🔊 ${t("tz.play.hear.text")}</button>${it.sentence ? `<button class="ghost" data-say="sentence">🔊 ${t("tz.play.hearsentence.text")}</button>` : ""}</div>`;
    } else if (m === "words") {
      card.innerHTML = `<div class="meaning"><b>${escapeHtml(it.word)}</b> ${means} ${escapeHtml(it.meaning)}</div>
        ${tip(it)}
        <div class="tools"><button class="ghost" data-say="word">🔊 ${t("tz.play.hearagain.text")}</button></div>`;
    } else if (m === "practise") {
      card.innerHTML = `<div class="tagline">${t("tz.play.typerepstimes.text", { reps: PRACTISE_REPS })}</div>
        <div class="reps" role="img" aria-label="${repsSaid(it)}">${repsDots(it)}</div>
        ${it.meaning ? `<div class="meaning"><b>${escapeHtml(it.word)}</b> ${means} ${escapeHtml(it.meaning)}</div>` : ""}
        <div class="tools"><button class="ghost" data-say="word">🔊 ${t("tz.play.hear.text")}</button></div>`;
    } else if (m === "spell" || m === "tricky") {
      card.innerHTML = `<div class="meaning">${t("tz.play.itmeans.text")} ${escapeHtml(it.meaning)}</div>
        <div class="clue">${blankOut(it.sentence, it.word)}</div>
        <div class="tools"><button class="ghost" data-say="word">🔊 ${t("tz.play.hearword.text")}</button><button class="ghost" data-say="sentence">🔊 ${t("tz.play.hearsentence.text")}</button></div>`;
    } else if (m === "sentences") {
      card.innerHTML = `<div class="tagline">${t("tz.play.remembercapitalletter.text")}</div>
        <div class="meaning"><b>${escapeHtml(it.word)}</b> ${means} ${escapeHtml(it.meaning)}</div>
        <div class="tools"><button class="ghost" data-say="sentence">🔊 ${t("tz.play.hearagain.text")}</button></div>`;
    } else if (m === "fixit") {
      card.innerHTML = `<div class="tagline">${escapeHtml(it.tag)} · find the mistake</div>
        <div class="wrong">${escapeHtml(it.wrong)}</div>
        <div class="meaning">Type the sentence correctly.</div>
        <div class="tools"><button class="ghost" data-hint>💡 Show the rule</button></div>`;
    }
  }

  // Practice's five dots, filled for each clean go.
  const repsDots = (it) => Array.from({ length: PRACTISE_REPS }, (_, i) => `<i class="${i < it.reps ? "on" : ""}"></i>`).join("");
  function showReps(it) {
    const box = $("#card .reps");
    if (box) { box.innerHTML = repsDots(it); box.setAttribute("aria-label", repsSaid(it)); }
  }
  const repsSaid = (it) => t("tz.play.repsdone.aria", { done: it.reps, reps: PRACTISE_REPS });

  function renderLine() {
    const it = game.items[game.idx];
    const target = it.target, n = game.typed.length;
    let html = "";
    if (it.hidden && it.open) {
      // Fix-It: the answer length stays secret, show only what has been typed.
      html = `<span class="done">${escapeHtml(game.typed)}</span>`;
      if (n < target.length) html += game.revealed ? `<span class="hint cur">${vis(target[n])}</span>` : `<span class="caret"></span>`;
    } else {
      let vocabAt = -1;
      if (game.mode === "sentences") vocabAt = findWord(target, it.word);
      for (let i = 0; i < target.length; i++) {
        let cls, ch = target[i];
        if (i < n) cls = "done";
        else if (it.hidden) { cls = i === n ? "blank cur" : "blank"; if (!(i === n && game.revealed)) ch = "_"; else cls = "hint cur"; }
        else cls = i === n ? "todo cur" : "todo";
        if (vocabAt >= 0 && i >= vocabAt && i < vocabAt + it.word.length) cls += " vocab";
        if (it.breaks && it.breaks.has(i)) cls += " brk"; // a Chinese word: a gap after each syllable
        const tone = it.tones && it.tones[i] ? ` data-tone="${it.tones[i]}"` : ""; // and its tone mark above the letter
        html += `<span class="${cls}"${tone}>${vis(ch)}</span>`;
      }
    }
    $("#line").innerHTML = html;
    showNextKey();
    updateLive();
  }
  const vis = (ch) => escapeHtml(ch); // a space stays a normal-width space, even when it is next

  const FINGER_KEY = { // "Use your … finger", by key in copy.js
    "left pinky": "tz.play.finger.leftpinky.text",
    "left ring": "tz.play.finger.leftring.text",
    "left middle": "tz.play.finger.leftmiddle.text",
    "left index": "tz.play.finger.leftindex.text",
    "right index": "tz.play.finger.rightindex.text",
    "right middle": "tz.play.finger.rightmiddle.text",
    "right ring": "tz.play.finger.rightring.text",
    "right pinky": "tz.play.finger.rightpinky.text",
  };
  function showNextKey() {
    document.querySelectorAll(".kbd .next").forEach((k) => k.classList.remove("next"));
    const it = game.items[game.idx];
    const ch = it.target[game.typed.length];
    const finger = $("#finger");
    if (!ch || game.wait) { finger.textContent = ""; return; }
    if (it.hidden && !game.revealed) {
      finger.textContent = game.mode === "fixit" ? t("tz.play.typefixedsentence.text")
        : it.type ? "Type its pinyin, without tones (ü is v). Press 🔊 to hear it again."
        : t("tz.play.spellfrommemory.text");
      return;
    }
    const { key, shift } = baseKey(ch);
    keyEl(key)?.classList.add("next");
    const f = fingerOf[key] || "";
    let text = f === "thumb" ? t("tz.play.spacebareither.text")
      : (FINGER_KEY[f] ? t(FINGER_KEY[f]) : tx(`Use your ${f} finger`, `Brug ${f}`)) // a key with no finger (none on the layouts);
    if (shift && capsOn) {
      // Caps Lock is on, so this is a lower-case letter: either Shift will do.
      keyEl("shift-l").classList.add("next");
      keyEl("shift-r").classList.add("next");
      text += t("tz.play.holdeithershift.text");
    } else if (shift) {
      const side = f.startsWith("left") ? "r" : "l";
      keyEl("shift-" + side).classList.add("next");
      text += t(side === "l" ? "tz.play.shiftleft.text" : "tz.play.shiftright.text");
    }
    finger.textContent = text;
  }

  function updateLive() {
    if (game.pausedAt) return; // the clock is paused: the live figures stay where they were (Hermes R4.1)
    const ms = game.ms + (game.itemStart ? performance.now() - game.itemStart : 0);
    $("#liveWpm").textContent = wpm(game.correct, ms);
    $("#liveAcc").textContent = accuracy();
  }
  const wpm = (chars, ms) => (ms < 1500 ? 0 : Math.round(chars / 5 / (ms / 60000)));
  const accuracy = () => { const all = game.correct + game.errors; return all ? Math.round((game.correct / all) * 100) : 100; };

  const CASELESS = new Set(["X-ray", "Xbox"]); // Xbox: user's answer 2026-11-11 (Hermes R86.1)
  function press(raw) {
    const it = game.items[game.idx];
    const ch = raw === "’" || raw === "‘" ? "'" : raw;
    const want = it.target[game.typed.length];
    if (game.itemStart === null) game.itemStart = performance.now();
    const { key } = baseKey(ch);
    const k = keyEl(key);
    // A word that starts its example sentence ("_____ go to the park.") may be typed with a capital first letter
    // (user's request, 2026-11-01): it counts as right, and the word is kept as it is in the list.
    const capitalOk = !game.typed && it.word && it.sentence && ch !== want && ch === want.toUpperCase() &&
      findWord(it.sentence, it.word) === it.sentence.search(/\p{L}/u);

    // Chinese pinyin: a capital counts (Caps Lock), and ü may be typed u as well as v (input methods use v).
    const pinyinOk = ZH() && it.type && (ch.toLowerCase() === want || (want === "v" && ch.toLowerCase() === "u"));
    // Words whose capitals are a matter of style, not spelling: in the Spelling Bee and Practice any case counts (user's request, 2026-11-06).
    const caseOk = (game.mode === "spell" || game.mode === "practise") && CASELESS.has(it.word) && ch.toLowerCase() === want.toLowerCase();
    if (ch === want || capitalOk || pinyinOk || caseOk) {
      game.typed += want;
      game.correct++;
      game.posErr = 0;
      game.revealed = false;
      pressSound(key);
      if (k) { k.classList.add("hit"); setTimeout(() => k.classList.remove("hit"), 90); }
      if (game.typed === it.target) return complete(it);
    } else {
      game.errors++;
      game.itemErr++;
      game.errAt.add(game.typed.length); // which letters had a wrong key
      game.posErr++;
      if (game.posErr >= 2) game.revealed = game.hinted = true; // the orange hint letter shows
      sfx.miss();
      const line = $("#line");
      line.classList.remove("shake"); void line.offsetWidth; line.classList.add("shake");
      if (k) { k.classList.add("miss"); setTimeout(() => k.classList.remove("miss"), 200); }
      if (it.hidden && game.revealed) $("#msg").textContent = t("tz.play.hereshint.text");
      // Practice: a go with any wrong key doesn't count, but the word keeps the goes it has (user's requests,
      // 2026-11-01; it used to start the 5 again). complete() just doesn't add one.
    }
    renderLine();
  }

  function complete(it) {
    game.ms += performance.now() - game.itemStart;
    game.itemStart = null;
    game.wait = true;
    renderLine();
    $("#line").classList.add("win");
    sfx.chime();

    // Timed games count each word: right first try (no wrong key at all), or needed another try.
    // One typo, put right before the orange hint showed, still counts as right first try (user's request,
    // 2026-10-28); wrong keys on two letters, or a hint, don't. In Practice any wrong key is a mistake (user's
    // request, 2026-11-01).
    const missed = game.itemErr > 0 && (game.mode === "practise" || game.errAt.size > 1 || game.hinted);
    if (game.endsAt) (missed ? game.struggled : game.firstTry).push(it.word);
    // Word Garden is the learning mode: the words typed there wait for Spelling Bee (7 days at most).
    if (game.mode === "words") {
      profile.learned[it.word] = new Date().toISOString();
      const week = Date.now() - 7 * 864e5;
      for (const w of Object.keys(profile.learned)) if (!(Date.parse(profile.learned[w]) >= week)) delete profile.learned[w];
    }
    if (game.mode === "spell") {
      delete profile.learned[it.word]; // spelled from memory: no longer waiting
      // Mastery in this level, kept up as the session goes: a word reaching 3 right first try in a row is new.
      const r = game.res[it.word] = game.res[it.word] || [], was = isMastered(r);
      r.push(!missed);
      if (!was && isMastered(r)) game.newMastered.add(it.word);
      else if (was && !isMastered(r)) game.newMastered.delete(it.word);
      // The run of right-first-try spellings: one more, or back to 0 after a miss.
      if (missed) delete profile.streak[it.word];
      else profile.streak[it.word] = (profile.streak[it.word] || 0) + 1;
      const today = new Date().toDateString(), day = beeToday();
      if (missed) {
        game.missedIn[it.word] = game.batch; // its round, so it skips the next one
        delete day.clean[it.word]; // a miss in between: the two right-first-try spellings start again
      }
      else {
        // Spelled right after being missed today: that counts as one of its 5 Practice goes (user's request).
        const missedEarlier = (missedByDay(profile)[today] || []).includes(it.word) || game.struggled.includes(it.word);
        if (missedEarlier) savePractice(today, it.word, (practisedOn(profile, today)[it.word] || 0) + 1);
        day.clean[it.word] = (day.clean[it.word] || 0) + 1;
      }
    }

    // Practice counts the clean goes; copying a word doesn't change the tricky words.
    if (game.mode === "practise" && missed) it.sayAgain = true; // the next go hears the word and its spelling again
    if (game.mode === "practise" && !missed) {
      it.reps++;
      showReps(it); // fill the dot now, with the message, not on the next go (so the fifth one shows too; Hermes R20.2)
      savePractice(practiceDay, it.word, it.reps); // every clean go is kept, not just the fifth
    }
    if (it.word && game.mode !== "sentences" && game.mode !== "practise") {
      if (missed) {
        profile.tricky[it.word] = (profile.tricky[it.word] || 0) + 1;
        game.missed.add(it.word);
        // Missed again after practising it today: it needs practice again, so its green tick comes off
        // (Hermes R23.1). A tick on an earlier day's list stays.
        const today = new Date().toDateString(), done = practisedOn(profile, today);
        if (done[it.word]) { delete done[it.word]; profile.practised[today] = done; }
      } else if (profile.tricky[it.word] && (game.mode === "spell" || game.mode === "tricky")) {
        // Spelling it cleanly from memory earns the word its way off the list.
        if (--profile.tricky[it.word] <= 0) delete profile.tricky[it.word];
      }
      save();
    }

    const msg = $("#msg");
    const praise = !missed ? t(pick(PRAISE)) : t("tz.play.donekeepgoing.text");
    if (game.mode === "fixit") {
      msg.className = "msg good";
      msg.innerHTML = `✓ Fixed it! <span class="rule">${escapeHtml(it.rule)}</span><span class="rule">Press <kbd>Enter</kbd> for the next one.</span>`;
      game.wait = "enter";
    } else if (game.mode === "practise") {
      msg.className = "msg good";
      msg.textContent = missed ? t("tz.play.notcounted.text", { done: it.reps, reps: PRACTISE_REPS })
        : it.reps < PRACTISE_REPS ? `${t("tz.play.counter.text", { done: it.reps, reps: PRACTISE_REPS })} ${praise}`
        : `✓ ${it.word}: ${t("tz.play.allrepsdone.note", { reps: PRACTISE_REPS })} ${praise}`;
      setTimeout(next, missed ? 1200 : 700);
    } else {
      msg.className = "msg good";
      msg.innerHTML = escapeHtml((it.hidden ? `✓ ${it.word}. ` : "✓ ") + praise) +
        (it.hidden && it.why ? `<span class="rule">${tricky()} ${escapeHtml(it.why)}</span>` : "");
      setTimeout(next, it.hidden ? 1300 : 700);
    }
  }

  function next() {
    if (!game || game.over) return;
    // "Leave this round?" is up (asked just after a word): the next word waits for his answer.
    if (game.leaving) { game.nextWaiting = true; return; }
    if (game.endsAt && (game.pausedAt || Date.now()) >= game.endsAt) return finish(); // time is up: no next word
    if (game.mode === "practise" && game.items[game.idx].reps < PRACTISE_REPS) return loadItem(); // the same word again
    game.idx++;
    // A timed game never runs out of words: add another batch (if the level has any left).
    if (game.endsAt && game.idx >= game.items.length) { game.items.push(...buildItems(game.mode)); game.batch++; }
    if (game.idx >= game.items.length) finish();
    else loadItem();
  }

  // Keeps a record of each timed session in the saved progress, newest last (at most 500).
  function saveSession(finished) {
    if (!game || !game.endsAt || game.saved) return;
    game.saved = true;
    const now = game.pausedAt || Date.now(); // leaving from the paused question: the pause isn't counted
    const minutes = Math.round((Math.min(now, game.endsAt) - (game.endsAt - game.minutes * 60000)) / 60000);
    if (!finished && !game.firstTry.length && !game.struggled.length) return; // left before doing anything
    profile.sessions.push({
      date: new Date().toISOString(), game: game.mode, lang: game.lang || profile.lang || "en", level: currentBucket().name, minutes, length: game.minutes, finished,
      firstTry: game.firstTry.length, struggled: game.struggled.length,
      firstTryWords: game.firstTry, struggledWords: game.struggled,
    });
    profile.sessions = profile.sessions.slice(-500);
    save();
  }

  function finish() {
    if (game.over) return;
    game.over = true;
    stopSpeech();
    // A word left half typed when time runs out isn't counted at all: its keys come out of accuracy and
    // speed, as it's in neither word list (every typed letter was a correct key, every miss raised itemErr).
    if (game.itemStart !== null) {
      game.correct -= game.typed.length;
      game.errors -= game.itemErr;
    }
    game.itemStart = null;
    saveSession(true);
    const done = game.endsAt ? game.firstTry.length + game.struggled.length : game.items.length;
    const acc = accuracy();
    const speed = wpm(game.correct, game.ms);
    // No words done (a timed game where time ran out first) earns no stars and no round.
    const stars = !done ? 0 : acc >= 95 ? 3 : acc >= 85 ? 2 : 1;
    // Best speed is for typing from memory: not Fix-It, Practice or Word Garden, where the text is on screen (Hermes R20.1).
    const newBest = speed > profile.bestWpm && !["fixit", "practise", "words"].includes(game.mode); // Word Garden too: the word is shown
    if (done) {
      profile.stars += stars;
      profile.rounds++;
    }
    if (newBest) profile.bestWpm = speed;
    save();

    if (game.mode === "spell" && done) triumph(stars);
    if (game.mode === "spell") afterBee(done);
    else $("#boardBtn").hidden = true;
    $("#stars").innerHTML = [1, 2, 3].map((i) => `<span class="${i <= stars ? "" : "off"}">⭐</span>`).join("");
    const who = profile.name ? `, ${escapeHtml(profile.name)}` : "";
    $("#resTitle").innerHTML = !done ? t("tz.results.timesupnowords.text", { who: who })
      : (stars === 3 ? t("tz.results.wonderful.text", { who: who }) : stars === 2 ? t("tz.results.welldone.text", { who: who })
        : t("tz.results.goodeffort.text", { who: who })) + (newBest ? t("tz.results.newbestspeed.text") : "");
    $("#resWpm").textContent = speed;
    $("#resAcc").textContent = done ? acc + "%" : "–"; // nothing typed: no accuracy to claim
    $("#resItems").textContent = game.items.length;
    // Spelling Bee shows three groups (user's request, 2026-11-01): new words mastered, the other words right first
    // try, and the words that need more practice, as figures and as word lists. A word missed and later spelled
    // right in the same session is only in the last group.
    const masteredNow = [...game.newMastered];
    const rightOnly = [...new Set(game.firstTry)].filter((w) => !game.newMastered.has(w) && !game.missed.has(w));
    // Each Spelling Bee figure counts its own word list (Hermes R55.1).
    $("#resFirst").textContent = game.mode === "spell" ? rightOnly.length : game.firstTry.length;
    $("#resStruggled").textContent = game.mode === "spell" ? game.missed.size : game.struggled.length;
    for (const id of ["#figFirst", "#figStruggled"]) $(id).hidden = !game.endsAt;
    // Spelling Bee: the words mastered in this session (user's request, 2026-11-01).
    $("#figMastered").hidden = game.mode !== "spell";
    $("#resMastered").textContent = game.newMastered.size;
    $("#figItems").hidden = !!game.endsAt;
    const list = (label, cls, words, mark = "") => (words.length
      ? `<div class="label">${label}</div><div class="tricky-list ${cls}">${words.map((w) => `<span>${mark}${escapeHtml(w)}</span>`).join("")}</div>` : "");
    $("#resTricky").innerHTML = game.mode === "spell"
      ? list(t("tz.results.newwordsmastered.heading.text"), "mastered", masteredNow, "★ ") + list(t("tz.common.rightfirsttry.text"), "right", rightOnly) +
        list(t("tz.results.needsmorepractice.heading.text"), "again", [...game.missed])
      : list(t("tz.results.practiseagain.title.text"), "", [...game.missed]);
    // Practice ends with Home only: there is no round to play again (user's request, 2026-11-01).
    $("#againBtn").hidden = game.mode === "practise";
    show("results");
  }

  // ---------- Screens ----------
  function show(id) {
    if (id !== "results" && id !== "home") cancelAsk(); // the share question belongs to the results and Home (Hermes R73.1)
    if (id !== "play") $("#typer").blur(); // the device keyboard goes away with the game
    for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== id;
    if (id === "home") { renderHome(); if (chosen && profile.askNext) maybeAsk(); } // a milestone question missed on the results comes here
  }

  function renderHome() {
    if (game && !game.over) {
      const bee = game.mode === "spell";
      saveSession(false); // left a timed game early: keep what was done
      // A Spelling Bee left early also ends: a milestone it reached is asked on Home (2026-11-13).
      if (bee && profile.share !== true && shareDue()) profile.askNext = true;
    }
    game = null;
    stopSpeech();
    $("#userName").textContent = profile.name;
    // Today, from midnight local time: words finished in this user's Spelling Bee sessions, and how many of
    // them were right first try (user's request, 2026-10-26).
    const tot = dayTotals(profile)[new Date().toDateString()] || { words: 0, first: 0 };
    $("#todayStats").innerHTML = tot.words ? `${t("tz.common.today.text")}: ${wordsAndRate(tot)}` : t("tz.home.todaynowords.text");
    const open = unlocked(profile.year);
    for (const b of document.querySelectorAll(".level")) {
      b.disabled = !open.includes(b.dataset.bucket);
      b.setAttribute("aria-checked", String(b.dataset.bucket === currentBucket().name));
      // A "12% mastered" badge once more than 1% of that year's words are mastered (user's requests, 2026-11-01).
      const lv = BUCKETS.find((x) => x.name === b.dataset.bucket);
      const share = lv.words.length ? (masteredOf(resultsIn(profile, lv.name)).size / lv.words.length) * 100 : 0;
      b.querySelector("b").innerHTML = escapeHtml(lv.label) +
        (share > 1 ? ` <small class="mastery">${Math.round(share)}% ${t("tz.home.mastered.text")}</small>` : "");
    }
    const parts = [];
    if (profile.rounds) parts.push(`⭐ ${profile.stars} ${t("tz.home.stars.text")}`, `🏃 ${t("tz.home.best.text")} ${profile.bestWpm} ${t("tz.home.wpm.text")}`,
      t("tz.home.roundsplayed.text", { rounds: profile.rounds }));
    $("#homeStats").textContent = parts.join("   ·   ");
    const tricky = Object.keys(profile.tricky).length;
    // Sentence Stream, Fix-It and Tricky Words are hidden on home (user's request, 2026-10-28); their code stays.
    // Practice: today's words that weren't right first try. Other days are chosen in View stats.
    // Greyed out once every word missed today has its 5 goes (user's request, 2026-11-01); other days' words are
    // practised from View stats.
    const today = new Date().toDateString(), missedToday = missedByDay(profile)[today] || [];
    const todays = missedToday.length, done = practisedOn(profile, today);
    const left = missedToday.filter((w) => !(done[w] >= PRACTISE_REPS)).length;
    $("#practiseBtn").disabled = !left;
    // Cards show state only, no instructions (UX-PRINCIPLES.md, Hermes UX.1 and UX.6).
    $("#practiseInfo").textContent = !todays ? t("tz.home.nonetoday.text")
      : !left ? (todays === 1 ? t("tz.home.practisedtoday.text") : t("tz.home.alltodayspractised.text", { todays: todays }))
      : left < todays ? tx(`${left} of ${todays} words left today`, `${left} af ${todays} ord tilbage i dag`)
      : t(todays === 1 ? "tz.home.practisetodayone.note" : "tz.home.practisetoday.note", { n: todays, reps: PRACTISE_REPS });
    $("#trickyInfo").textContent = t(tricky === 1 ? "tz.home.trickyone.note" : "tz.home.tricky.note", { n: tricky });
    showSoundIcon();
  }

  // Speaker icons: green with sound waves when sound is on, red with a cross when muted.
  const SPEAKER = '<path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor"/>';
  const SOUND_ON = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  const SOUND_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}<path d="M15.5 9.5l5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  function showSoundIcon() {
    const b = $("#muteBtn");
    b.innerHTML = profile.mute ? SOUND_OFF : SOUND_ON;
    b.classList.toggle("muted", profile.mute);
    b.setAttribute("aria-label", profile.mute ? t("tz.play.soundoff.aria")
      : t("tz.play.soundon.aria"));
    b.title = profile.mute ? t("tz.play.soundoff.title") : t("tz.play.soundon.text");
  }

  // ---------- Device keyboard (touch screens) ----------
  // A hidden text box (#typer) has the focus, so the device's own keyboard is up and our on-screen one is
  // hidden. iOS sends real keydown events, which the game handler below takes (and stops them reaching the
  // box). Android sends "Unidentified" keys, so the letter arrives in the box instead: each one is passed on as
  // a keydown, like a tap on the on-screen keyboard. The button switches between the two keyboards.
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // The iPhone and iPad app (iOS/, user's request, 2026-12-05): the same page, bundled, with window.TZiOSApp set by the
  // app before it runs. There: Google sign-in is the app's own (Google refuses its sign-in page inside apps), updates
  // come from the App Store, and Settings has no Home Screen steps, GitHub star or Buy me a coffee (App Store rules
  // for payments and for children's apps).
  const IOS_APP = window.TZiOSApp === true && !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tz);
  // Get the iPhone app (user's request, 2026-12-06, like Violin Toolkit's): Safari on an iPhone or iPad shows Apple's
  // banner (the apple-itunes-app meta); other browsers there (Chrome, Firefox, Edge, in-app browsers such as WeChat or
  // Instagram) get this button next to View stats instead. Not in the app, not from the Home Screen. An iPad
  // gets its own key (data-tz), which translatePage() reads, so the iPad wording has its Danish too.
  (() => {
    const ua = navigator.userAgent || "";
    const other = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|MicroMessenger|QQ\/|Weibo|Twitter|Snapchat/i.test(ua) || !/Safari\//.test(ua);
    const home = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!IOS || !other || home || IOS_APP || window.TZiOSApp) return;
    if (!/iPhone|iPod/.test(ua)) { $("#getAppTxt").dataset.tz = "tz.home.getipad.button.text"; $("#getAppTxt").textContent = t("tz.home.getipad.button.text"); } // an iPad asks for desktop sites (Macintosh)
    $("#getApp").hidden = false;
  })();
  if (IOS_APP) {
    document.documentElement.classList.add("ios-app");
    for (const id of ["installRow", "lblStar", "starLink", "lblSup", "lblUpd", "segUpd"]) { const el = document.getElementById(id); if (el) el.hidden = true; }
    const sup = document.querySelector(".support"); if (sup) sup.hidden = true;
  }
  const TOUCH = window.matchMedia ? matchMedia("(pointer: coarse)").matches : false;
  // Tablets (shorter side 600px or more: every iPad) start with the on-screen keyboard, as they are often used
  // with an external or Bluetooth keyboard, which a web page can't detect (user's request, 2026-10-28).
  // Phones start with their own keyboard. The button switches either way.
  const TABLET = TOUCH && Math.min(screen.width, screen.height) >= 600;
  const typer = $("#typer");
  function deviceKeyboard(on) {
    $("#play").classList.toggle("native", on);
    kbdLabel();
    if (on) typer.focus({ preventScroll: true });
    else typer.blur();
  }
  function kbdLabel() {
    const b = $("#kbdToggle"), on = $("#play").classList.contains("native");
    b.setAttribute("aria-label", on ? t("tz.play.usescreenkeyboard.text") : t("tz.play.usedevicekeyboard.text"));
    b.title = b.getAttribute("aria-label");
  }
  // Some iPhones (user's report, 2026-12-22: 56% accuracy in Word Garden typed without a slip) also put the letter in
  // the box after its keydown was handled, and the replay below counted it again against the next letter. So
  // text right after a keydown that carried a letter is dropped; Android's keydowns are "Unidentified" and reset it.
  // Only that one letter is dropped, and only straight after its keydown, so a paste or dictation still types
  // (Hermes R111.1: a lone flag swallowed the next box-only text whole).
  let keyed = null; // the letter keydown just typed: { key, at }
  typer.addEventListener("keydown", (e) => { keyed = !e.fromScreen && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 ? { key: e.key, at: performance.now() } : null; });
  typer.addEventListener("input", () => {
    let text = typer.value;
    typer.value = "";
    if (keyed) {
      const k = keyed.key, fresh = performance.now() - keyed.at < 250;
      keyed = null;
      const norm = (c) => (c === "\u2019" || c === "\u2018" ? "'" : c.toLowerCase());
      if (fresh && text && norm(text[0]) === norm(k)) text = text.slice(1); // already typed through its keydown
    }
    for (const key of text) {
      const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      ev.fromScreen = true;
      document.dispatchEvent(ev);
    }
  });
  // Closing the device keyboard (its own button, or a tap elsewhere) brings the on-screen one back.
  typer.addEventListener("blur", () => { if (!$("#play").hidden) deviceKeyboard(false); });
  // The button must not take the focus itself, or the keyboard would close before the tap is read.
  $("#kbdToggle").addEventListener("pointerdown", (e) => e.preventDefault());
  // Nor may "Hear the word" or the speaker button while the device keyboard is up.
  $("#play").addEventListener("pointerdown", (e) => {
    if ($("#play").classList.contains("native") && e.target.closest("#card button, #muteBtn")) e.preventDefault();
  });
  // Tapping the word (like tapping a text box) brings the device keyboard up.
  // Phones only: tablets keep the on-screen keyboard until the button is used (Hermes R32.1).
  $("#play .stage").addEventListener("click", (e) => { if (TOUCH && !TABLET && !e.target.closest("button")) deviceKeyboard(true); });
  $("#kbdToggle").addEventListener("click", () => deviceKeyboard(!$("#play").classList.contains("native")));

  // ---------- Key log (?keylog in the address) ----------
  // For finding out why keys from an iPad's external keyboard are sometimes missed (user's report,
  // 2026-10-30): lists the last key events as the page receives them, before the game handles them.
  if (/[?&]keylog\b/.test(location.search)) {
    const box = document.createElement("pre");
    box.id = "keylog";
    box.style.cssText = "position:fixed;left:4px;bottom:4px;z-index:99;margin:0;padding:6px 8px;max-width:calc(100vw - 8px);" +
      "font:11px/1.35 ui-monospace,monospace;background:rgba(0,0,0,.78);color:#fff;border-radius:6px;pointer-events:none;white-space:pre-wrap";
    document.body.append(box);
    const lines = [], t0 = performance.now();
    const el = (x) => (x && x.nodeType === 1 ? x.id || x.tagName.toLowerCase() : String(x));
    const log = (e) => {
      const g = game && !$("#play").hidden ? ` want=${JSON.stringify(game.items[game.idx].target[game.typed.length] || "")}${game.wait ? " wait=" + game.wait : ""}${game.leaving ? " leaving" : ""}` : "";
      lines.push(`${((performance.now() - t0) / 1000).toFixed(2)} ${e.type} key=${JSON.stringify(e.key ?? e.data ?? "")}` +
        (e.code ? ` code=${e.code}` : "") + (e.keyCode ? ` kc=${e.keyCode}` : "") + (e.repeat ? " repeat" : "") +
        (e.isComposing ? " composing" : "") + (e.inputType ? ` ${e.inputType}` : "") + (e.isTrusted ? "" : " synthetic") +
        ` on=${el(e.target)} focus=${el(document.activeElement)}${g}` + (navigator.audioSession ? ` audio=${navigator.audioSession.type}` : "") + (audio ? ` ctx=${audio.state}` : ""));
      if (lines.length > 24) lines.shift();
      box.textContent = lines.join("\n");
    };
    for (const ev of ["keydown", "keyup", "beforeinput", "input", "compositionstart", "compositionend"]) window.addEventListener(ev, log, true);
    // Also when the page itself loses or gets the focus, is hidden, or is touched: if keys stop arriving
    // with no event at all, these show whether Safari moved the keyboard focus away from the page.
    const note = (e) => {
      lines.push(`${((performance.now() - t0) / 1000).toFixed(2)} ${e.type === "visibilitychange" ? "visibility=" + document.visibilityState : e.type}` +
        (e.pointerType ? ` ${e.pointerType} on=${el(e.target)}` : e.target === window ? " window" : "") +
        ` focus=${el(document.activeElement)} hasFocus=${document.hasFocus()}`);
      if (lines.length > 24) lines.shift();
      box.textContent = lines.join("\n");
    };
    for (const ev of ["focus", "blur"]) window.addEventListener(ev, (e) => { if (e.target === window) note(e); });
    document.addEventListener("visibilitychange", note);
    window.addEventListener("pointerdown", note, true);
  }

  // ---------- Events ----------
  document.addEventListener("keydown", (e) => {
    if (e.target.id === "newName") return; // typing a name on the welcome screen
    const playing = !$("#play").hidden;
    if (!$("#shareSheet").hidden || !$("#boardSheet").hidden || !$("#updSheet").hidden) return; // the share question, the board or the update question is open
    if (!$("#results").hidden && e.key === "Enter") { e.preventDefault(); return $("#againBtn").hidden ? show("home") : start(game.mode, game.length); }
    if (!$("#results").hidden && e.key === "Escape") return show("home");
    if (!playing || !game) return;
    if (e.key === "Escape") return leave();
    if (game.leaving) {
      // Any other key means "stay": put the message back, and type the key as normal.
      $("#msg").className = game.leaving.cls;
      $("#msg").innerHTML = game.leaving.html;
      game.leaving = null;
      resumeClock();
      // He carried on after a question asked between words: now load the word that was waiting.
      // The key itself is used up, as the last word is already done.
      if (game.nextWaiting) { game.nextWaiting = false; e.preventDefault(); return next(); }
      if (e.key === "Enter" && game.wait !== "enter") { e.preventDefault(); return; }
    }
    if (game.wait === "enter") { if (e.key === "Enter") { e.preventDefault(); next(); } return; }
    if (game.wait || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1) return;
    e.preventDefault(); // stops space scrolling and quick-find on ' and /
    const f = document.activeElement;
    if (f && f !== document.body && f !== typer) f.blur(); // the typing box keeps the focus: it holds the device keyboard up
    press(e.key);
  });

  // Esc asks first, so a stray press doesn't throw away the round. A second Esc leaves.
  function leave() {
    if (game.leaving || (game.idx === 0 && !game.typed)) return show("home");
    const msg = $("#msg");
    game.leaving = { cls: msg.className, html: msg.innerHTML };
    msg.className = "msg";
    msg.innerHTML = t("tz.play.leave.text") +
      (game.endsAt ? ` <span class="rule">${t("tz.play.clockpaused.text")}</span>` : "");
    pauseClock();
  }


  // The level and year buttons, and the other choices drawn by the code, in the user's language (applyLang).
  function renderChoices() {
    $("#levels").innerHTML = BUCKETS.map((b) =>
      `<button class="level" data-bucket="${b.name}" role="radio"><b>${b.label}</b><span>${b.words.length} ${t("tz.home.wordslike.text")} ${ZH() ? b.sample[2] : tx(b.sample[0], b.sample[1])}</span></button>`).join("");
    for (const id of ["#segYear", "#newYear"])
      $(id).innerHTML = BUCKETS.map((b) => `<button type="button" role="radio" aria-checked="false" data-year="${b.name}">${b.label}</button>`).join("");
    // One button per entry in LENGTHS, so the test build's extra 5-minute choice needs no change to index.html.
    $("#lenChoices").innerHTML = Object.entries(LENGTHS).map(([id, m]) =>
      `<button type="button" class="primary" data-length="${id}">${t(m === 1 ? "tz.play.minuteone.button.text" : "tz.play.minutes.button.text", { n: m })}</button>`).join("");
    $("#segSound").innerHTML = SWITCH_LOOK.map(([id, nameKey, howKey, colour, extra]) => {
      const name = t(nameKey), how = t(howKey);
      return `<button type="button" role="radio" aria-checked="false" data-sound="${id}" aria-label="${name}" title="${name}: ${how}">${switchPicture(colour, extra)}</button>`;
    }).join("");
  }
  $("#levels").addEventListener("click", (e) => {
    const b = e.target.closest(".level");
    if (b && !b.disabled) { profile.bucket = b.dataset.bucket; stamp("bucket"); save(); renderHome(); }
  });
  document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
    b.blur();
    if (b.dataset.mode === "spell") return openLength();
    if (b.dataset.mode === "practise") practiceDay = new Date().toDateString();
    start(b.dataset.mode);
  }));
  // Spelling Bee asks how long first. The labels come from LENGTHS, so the test build's short sessions show.
  const lenSheet = $("#lenSheet");
  function openLength() {
    lenSheet.hidden = false;
    document.addEventListener("keydown", onLengthKey);
    $("#lenChoices button").focus();
  }
  function closeLength() {
    lenSheet.hidden = true;
    document.removeEventListener("keydown", onLengthKey);
  }
  // Esc closes it, and Tab stays inside it (as in Settings).
  function onLengthKey(e) {
    if (e.key === "Escape") { e.preventDefault(); closeLength(); return $('.mode[data-mode="spell"]').focus(); }
    if (e.key !== "Tab") return;
    const items = [...lenSheet.querySelectorAll("button")];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === $("#lenCard"))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  $("#lenChoices").addEventListener("click", (e) => {
    const b = e.target.closest("[data-length]");
    if (b) { closeLength(); start("spell", b.dataset.length); }
  });
  $("#lenCancel").addEventListener("click", () => { closeLength(); $('.mode[data-mode="spell"]').focus(); });
  lenSheet.addEventListener("click", (e) => { if (e.target === lenSheet) closeLength(); });
  // Add to Home Screen (user's request, 2026-10-28, the same design as Violin Toolkit's; called Use offline until
  // Google sign-in, which needs the internet, 2026-10-31): a button in Settings opens
  // steps for iPhone / iPad, Android and Mac / PC, starting on this device's. Hidden when Typing Zen already runs
  // from the home screen, or inside another page (the claude.ai copy), where it can't be added.
  const howto = $("#howto");
  (() => {
    const ua = navigator.userAgent, standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const ios = IOS;
    $("#installRow").hidden = standalone || window.top !== window || IOS_APP;
    const showDev = (d) => {
      for (const b of $("#segDev").children) b.setAttribute("aria-checked", String(b.dataset.dev === d));
      $("#stepsIos").hidden = d !== "ios";
      $("#stepsAndroid").hidden = d !== "android";
      $("#stepsDesktop").hidden = d !== "desktop";
      $("#howtoDesk").hidden = d !== "desktop";
    };
    const close = () => { howto.hidden = true; document.removeEventListener("keydown", onKey, true); $("#openHowto").focus(); };
    // Esc and Tab here only (capture, so Settings underneath doesn't also take them).
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return close(); }
      if (e.key !== "Tab") return;
      e.stopImmediatePropagation();
      const items = [...howto.querySelectorAll("button")], i = items.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
    }
    $("#openHowto").addEventListener("click", () => {
      showDev(ios ? "ios" : /Android/i.test(ua) ? "android" : "desktop");
      howto.hidden = false;
      document.addEventListener("keydown", onKey, true);
      $("#howtoCard").focus();
    });
    $("#segDev").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) showDev(b.dataset.dev); });
    $("#howtoDone").addEventListener("click", close);
    howto.addEventListener("click", (e) => { if (e.target === howto) close(); });
  })();
  // Switch user and Clear history live in Settings (user's request, 2026-10-28), so home stays clean.
  $("#switchUserBtn").addEventListener("click", () => { closeSheet(); showPanel("switch"); });
  // Clear history asks twice (user's request): what will go, then "are you sure".
  function showClear(step) {
    $("#clearConfirm").hidden = !step;
    $("#clearBtn").hidden = !!step || (!profile.rounds && !Object.keys(profile.tricky).length && !profile.sessions.length);
    if (!step) return;
    $("#clearAsk").textContent = step === 1 ? (profile.google
      ? tx(`Clear all stars, best speed, tricky words and history for ${profile.name}, on every device signed in with this ${acctOf(profile.google)} account?`,
        `Slet alle stjerner, bedste fart, svære ord og historik for ${profile.name} på alle enheder, der er logget ind med denne ${acctOf(profile.google)}-konto?`)
      : t("tz.settings.clearallstars.text", { name: profile.name }))
      : t("tz.common.aresure.text");
    $("#clearYes").textContent = step === 1 ? t("tz.settings.yesclear.text") : t("tz.settings.yescleareverything.text");
    $("#clearYes").dataset.step = step;
    $("#clearYes").focus();
  }
  $("#clearBtn").addEventListener("click", () => showClear(1));
  $("#clearNo").addEventListener("click", () => { showClear(0); $("#clearBtn").hidden || $("#clearBtn").focus(); });
  $("#clearYes").addEventListener("click", () => {
    if ($("#clearYes").dataset.step === "1") return showClear(2);
    // Keeps the name, level, mute, key sound and voice; wipes scores, tricky words and the session history.
    // resetAt: a Google user's other devices drop everything from before it too.
    const wasSharing = profile.share === true;
    Object.assign(profile, FRESH(), { byLang: {}, resetAt: new Date().toISOString() }); // every language's history
    // The board row goes too (Hermes R89.1), and sharing is undecided again, asked from the first milestone
    // (null, not undefined, so the other devices of a Google user follow it).
    if (wasSharing || profile.boardKey) boardDelete(profile);
    profile.share = null;
    profile.shareAt = 0;
    stamp("share", "shareAt");
    save();
    showClear(0);
    renderHome();
    if (!$("#welcome").hidden) fillBack(profile); // opened from View stats
    $("#switchUserBtn").focus();
  });
  // ---------- Settings ----------
  // Appearance is Light, Dark or Automatic. THEME (set up in index.html's <head>) saves it to
  // typingZen.theme, apart from the progress in typingZen.v2. Your year is the current user's school
  // year: it sets which three levels are open.
  // Settings also opens from the welcome screen (user's request, 2026-10-29), before anyone is chosen: there
  // the settings that belong to a user (year, key sound, voice, practice order, Switch user, Clear history)
  // are greyed out, and Language only sets the language of the start screens and of new users.
  const sheet = $("#sheet");
  function syncSheet() {
    const none = !chosen;
    sheet.classList.toggle("no-user", none);
    for (const el of sheet.querySelectorAll(".user-only button, .user-only select")) el.disabled = none;
    $("#langNote").hidden = !none;
    $("#langNote").textContent = t("tz.settings.startlanguage.note");
    fillVoices();
    for (const b of $("#segApp").children) b.setAttribute("aria-checked", String(b.dataset.themeMode === THEME.mode));
    for (const b of $("#segYear").children) b.setAttribute("aria-checked", String(b.dataset.year === profile.year));
    for (const b of $("#segSound").children) b.setAttribute("aria-checked", String(b.dataset.sound === (currentSwitch() || "off")));
    showClear(0);
    showLogout(0);
    showErase(0);
    showSync();
    showPpState();
    showShare();
    for (const b of $("#segLang").children) b.setAttribute("aria-checked", String(b.dataset.lang === wordLang()));
    for (const b of $("#segOrder").children) b.setAttribute("aria-checked", String(b.dataset.order === (profile.practiseOrder === "random" ? "random" : "order")));
    for (const b of $("#segUpd").children) b.setAttribute("aria-checked", String((b.dataset.upd === "on") === autoUpd()));
    // No one chosen: no one's year, sound or order is shown as picked.
    if (none) for (const b of sheet.querySelectorAll("#segYear button, #segSound button, #segOrder button")) b.setAttribute("aria-checked", "false");
  }
  function openSheet() {
    syncSheet();
    $("#verMsg").textContent = t("tz.settings.checkupdates.text");
    sheet.hidden = false;
    document.addEventListener("keydown", onSheetKey);
    $("#sheetCard").focus();
  }
  function closeSheet() {
    // Delete my data from Google has finished: closing Settings any way finishes it as OK does (Hermes R88.1).
    if (erasing && $("#eraseYes").dataset.step === "3") return leaveErased(erasing);
    sheet.hidden = true;
    document.removeEventListener("keydown", onSheetKey);
    $($("#welcome").hidden ? "#settingsBtn" : "#welcomeSettingsBtn").focus();
  }
  // Esc closes the sheet, and Tab stays inside it.
  function onSheetKey(e) {
    if (e.key === "Escape") { e.preventDefault(); return closeSheet(); }
    if (e.key !== "Tab") return;
    const items = [...sheet.querySelectorAll("button")];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === $("#sheetCard"))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  $("#settingsBtn").addEventListener("click", openSheet);
  $("#welcomeSettingsBtn").addEventListener("click", openSheet);
  // "Check for updates" (like Violin Toolkit): compares this page with the site's version.json, never cached.
  // The test build also stamps a build on both, so a new test deploy counts as an update. With the offline copy
  // (sw.js), it fetches the new copy into the device and reloads; without one, it opens the new version with ?v=
  // in the address, so the browser fetches fresh files instead of reusing old ones.
  const CACHE_PREFIX = "typing-zen-test-"; // this site's offline copies (the test build uses typing-zen-test-)
  // Asks for the new sw.js and lets the new copy take over: a copy saved earlier waits (sw.js no longer takes
  // over by itself, so Later keeps this build; user's request, 2026-11-12) and is told to go ahead; a copy still
  // saving is told once it is saved. Resolves true once it has taken over, false if there was nothing new or it
  // took over 60 s.
  const newCopy = (reg) => new Promise((done) => {
    const sw = navigator.serviceWorker, timer = setTimeout(() => done(false), 60000);
    sw.addEventListener("controllerchange", () => { clearTimeout(timer); done(true); }, { once: true });
    const go = () => {
      if (reg.waiting) return reg.waiting.postMessage("skipWaiting");
      const w = reg.installing;
      if (!w) { clearTimeout(timer); return done(false); }
      w.addEventListener("statechange", () => { if (w.state === "installed") w.postMessage("skipWaiting"); else if (w.state === "redundant") { clearTimeout(timer); done(false); } });
    };
    if (reg.waiting) go();
    else reg.update().then(go, () => { clearTimeout(timer); done(false); });
  });
  // The release on the site when it is newer than this page, else null; throws when the site can't be reached
  // (offline, or the single-file copy). A different build stamp counts as newer (test builds keep the number).
  const verNum = (v) => String(v).split(".").reduce((n, p, i) => n + (+p.replace(/\D.*$/, "") || 0) / 1000 ** i, 0); // "1.24-test" is 1.024 (Hermes R99.1)
  // The iPhone/iPad app (like Violin Toolkit's, user's request 2026-12-07) asks two places and takes the higher:
  // the App Store itself (the app looks it up, storeVersion below; a page can't read Apple's lookup) and the live
  // site's version.json "appstore" (APPSTORE_VERSION, raised when Apple approves a build: Apple's lookup can lag a
  // day). So it never offers a version the App Store doesn't have, and a forgotten APPSTORE_VERSION still works.
  async function siteVersion() {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  // Apple's answer through the app: "1.25", or null (no answer in 12 s, a lookup that failed, an app build without
  // the lookup: 1.24 and older ignore the message).
  const storeVersion = () => new Promise((ok) => {
    // Each ask settles once: by Apple's answer, or after 12 s even when a later ask took window.TZStoreVersion (R103).
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; if (window.TZStoreVersion === done) window.TZStoreVersion = null; ok(/^[0-9]+(\.[0-9]+)*$/.test(v || "") ? v : null); };
    try {
      window.TZStoreVersion = done;
      setTimeout(() => done(""), 12000);
      window.webkit.messageHandlers.tz.postMessage({ storeVersion: APP_STORE_ID });
    } catch { done(""); }
  });
  async function newerVersion() {
    const mine = $("#appVersion");
    if (IOS_APP) {
      const [live, store] = await Promise.all([siteVersion().catch(() => null), storeVersion()]);
      const a = live && live.appstore, v = [a, store].filter(Boolean).sort((x, y) => verNum(y) - verNum(x))[0];
      if (!v) { if (!live) throw new Error("offline"); return null; }
      return verNum(v) > verNum(mine.textContent) ? { version: v, build: "appstore-" + v } : null;
    }
    const live = await siteVersion();
    return (mine.dataset.build ? live.build !== mine.dataset.build : verNum(live.version) > verNum(mine.textContent)) ? live : null;
  }
  const APP_STORE_ID = "6843231060", APP_STORE = "itms-apps://apps.apple.com/app/id" + APP_STORE_ID;
  // With the offline copy (sw.js), fetches the new copy into the device and reloads; without one, opens the new
  // version with ?v= in the address, so the browser fetches fresh files instead of reusing old ones.
  // prog(0-100) moves the window's bar: the new copy's downloads (the service worker reports each file) fill
  // 5-90 %, a copy saved earlier jumps ahead, and taking over is 100 %; the reload waits for the bar to be full.
  async function updateTo(live, prog = () => {}, full = async () => {}) {
    const sw = navigator.serviceWorker, reg = sw && sw.controller && (await sw.getRegistration());
    let ease = 0;
    const easeT = setInterval(() => { ease += (30 - ease) * 0.06; prog(ease); }, 120); // until the first report
    const heard = (e) => {
      const d = e.data || {};
      if (reg && typeof d.tzSaving === "number" && d.scope === reg.scope) { clearInterval(easeT); prog(5 + 85 * d.tzSaving); }
    };
    if (sw) sw.addEventListener("message", heard);
    const took = reg ? await newCopy(reg) : true;
    clearInterval(easeT);
    if (sw) sw.removeEventListener("message", heard);
    prog(100);
    await full();
    if (reg && !took) {
      // No new copy came (an old sw.js, say): drop this site's saved copies so the reload fetches everything.
      const mine = new RegExp("^" + CACHE_PREFIX + "[0-9a-f]{10}$");
      await Promise.all((await caches.keys()).filter((k) => mine.test(k)).map((k) => caches.delete(k)));
      await reg.unregister();
    }
    location.replace(location.pathname + "?v=" + encodeURIComponent(live.build || live.version));
  }
  $("#verBtn").addEventListener("click", async () => {
    const msg = $("#verMsg");
    msg.textContent = t("tz.app.checking.text");
    try {
      const live = await newerVersion();
      if (!live) { msg.textContent = t("tz.app.uptodate.text"); return; }
      // It asks, like the automatic check (user's request, 2026-11-12): Update installs, Later keeps this build.
      msg.textContent = IOS_APP ? t("tz.app.available.text", { version: live.version }) : t("tz.app.isready.text", { version: live.version });
      askUpdate(live, true);
    } catch {
      msg.textContent = navigator.onLine === false ? t("tz.app.cantcheckoffline.text") : t("tz.app.cantcheckhere.text");
    }
  });
  // Automatic update check (user's request, 2026-11-03, like Violin Toolkit): when the app opens, and when it
  // comes back after 6 hours away (a Home Screen app is often resumed rather than reopened). It asks first, only
  // on the welcome or home screen with nothing else open (never in a round), and once per release per visit.
  // Offline it stays quiet and tries again on the next return. Settings > Automatic update check turns it off
  // for this device (typingZen.autoUpd = "off", shared by the live and test sites like the appearance).
  // A function declaration, so syncSheet can read it whenever it runs.
  function autoUpd() { try { return localStorage.getItem("typingZen.autoUpd") !== "off"; } catch { return true; } }
  const updSheet = $("#updSheet");
  let updPending = null, updOffered = "", updLast = 0, updOpener = null;
  async function autoCheck() {
    if (!autoUpd() || document.hidden || Date.now() - updLast < 6 * 3600e3) return;
    if (navigator.onLine === false) return; // offline: no request at all; tried again on the next return
    updLast = Date.now();
    try {
      const live = await newerVersion();
      if (live && (live.build || live.version) !== updOffered) askUpdate(live);
    } catch { updLast = 0; }
  }
  // force: asked from Settings > Check for updates, so it asks even with the automatic check off, and the open
  // Settings sheet doesn't count as busy (the question opens over it).
  function askUpdate(live, force = false) {
    if (!autoUpd() && !force) return;
    if (!force && updOffered === (live.build || live.version)) return; // once per build per visit (a manual check asks again)
    // A half-filled first-visit form counts as busy too, focused or not, so the question never takes the caret or
    // Enter from it (Hermes R76.1, R76.3, R76.4); it asks on home once the user has joined.
    const typing = document.activeElement === $("#newName") // Hermes R76.4: the caret in the box, even empty
      || (!$("#welcome").hidden && !$("#intro-new").hidden && !!$("#newName").value.trim());
    const busy = document.hidden || typing || ($("#welcome").hidden && $("#home").hidden) || [...document.querySelectorAll(".sheet")].some((el) => !el.hidden && !(force && el === sheet));
    if (busy) { setTimeout(() => askUpdate(live, force), 5000); return; }
    updPending = live; updOffered = live.build || live.version;
    $("#updTitle").textContent = t("tz.common.newversion.title.text");
    // The app's wording is Violin Toolkit's (user's request, 2026-12-08).
    $("#updMsg").textContent = IOS_APP ? t("tz.app.isavailable.text", { version: live.version })
      : t("tz.app.readyupdate.text", { version: live.version });
    $("#updNow").textContent = IOS_APP ? t("tz.app.updateappstore.text") : t("tz.common.update.button.text");
    updOpener = document.activeElement;
    updSheet.hidden = false;
    document.addEventListener("keydown", onUpdKey, true);
    $("#updNow").focus();
  }
  function onUpdKey(e) {
    if (updSheet.classList.contains("upd-going")) { if (e.key === "Escape" || e.key === "Tab") e.preventDefault(); return; }
    trapFor(updSheet, closeUpd)(e);
  }
  function closeUpd() {
    if (updSheet.classList.contains("upd-going")) return; // updating: it ends in the reload
    updSheet.hidden = true;
    document.removeEventListener("keydown", onUpdKey, true);
    try { updOpener.focus(); } catch { /* it has gone */ }
  }
  $("#updLater").addEventListener("click", closeUpd);
  updSheet.addEventListener("click", (e) => { if (e.target === updSheet) closeUpd(); });
  // Update: the App Store app opens the app's page (the store updates it); the website keeps the window open with
  // "Updating…" and a 0-100 % bar (user's request, 2026-12-06, like Violin Toolkit). The bar moves at most 2 % per
  // 30 ms, so it is seen even when the new copy was saved already.
  $("#updNow").addEventListener("click", () => {
    if (!updPending) return closeUpd();
    if (IOS_APP) { closeUpd(); location.href = APP_STORE; return; }
    if (updSheet.classList.contains("upd-going")) return;
    updSheet.classList.add("upd-going");
    $("#updTitle").textContent = t("tz.app.updating.text");
    $("#updMsg").textContent = t("tz.app.version.note.text", { version: updPending.version });
    $("#updProg").hidden = false;
    $("#updCard").focus();
    const fill = $("#updFill"), pct = $("#updPct"), bar = $("#updBar");
    let shown = 0, target = 0, tick = null, onFull = null;
    const draw = () => { fill.style.width = shown.toFixed(1) + "%"; pct.textContent = Math.floor(shown) + "%"; bar.setAttribute("aria-valuenow", Math.floor(shown)); };
    const prog = (v) => {
      target = Math.max(target, Math.min(100, v));
      if (!tick) tick = setInterval(() => {
        shown = Math.min(target, shown + 2); draw();
        if (shown >= 100) { clearInterval(tick); tick = null; if (onFull) onFull(); }
      }, 30);
    };
    const full = () => new Promise((ok) => { if (shown >= 100) ok(); else onFull = ok; }).then(() => new Promise((ok) => setTimeout(ok, 350)));
    draw();
    updateTo(updPending, prog, full).catch(() => location.reload());
  });
  $("#segUpd").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try { localStorage.setItem("typingZen.autoUpd", b.dataset.upd); } catch { /* storage unavailable */ }
    syncSheet();
  });
  setTimeout(autoCheck, 1500);
  document.addEventListener("visibilitychange", autoCheck);
  $("#sheetDone").addEventListener("click", closeSheet);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });
  // Practice order (user's request, 2026-10-28): the day's words in the order they were missed, or shuffled.
  $("#segOrder").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) { profile.practiseOrder = b.dataset.order; stamp("practiseOrder"); save(); syncSheet(); }
  });
  $("#segApp").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) { THEME.set(b.dataset.themeMode); syncSheet(); }
  });
  // Key sound choices are drawn as switches (user's request, 2026-10-27): a side view of the housing with the
  // stem in the switch's colour; a bump for tactile, sound lines for clicky, a line through for Off. The name
  // is the button's label for screen readers and its tooltip.
  const SWITCH_LOOK = [ // id, name and how it sounds (keys in copy.js), colour, extra
    ["red", "tz.settings.switch.red.label", "tz.settings.switch.red.hint", "#d43a2f", ""],
    ["black", "tz.settings.switch.black.label", "tz.settings.switch.black.hint", "#202326", ""],
    ["yellow", "tz.settings.switch.yellow.label", "tz.settings.switch.yellow.hint", "#e6b929", ""],
    ["brown", "tz.settings.switch.brown.label", "tz.settings.switch.brown.hint", "#7b4b2a", "bump"],
    ["blue", "tz.settings.switch.blue.label", "tz.settings.switch.blue.hint", "#2f6bd8", "click"],
    ["off", "tz.settings.switch.off.label", "tz.settings.switch.off.hint", "#9aa1a8", "off"],
  ];
  const switchPicture = (colour, extra) => `<svg class="switch" viewBox="0 0 64 48" aria-hidden="true">
      <rect class="sw-stem" x="25" y="3" width="14" height="14" rx="2" fill="${colour}"/>
      ${extra === "bump" ? `<path class="sw-stem" d="M39 7 l4 3 l-4 3 z" fill="${colour}"/>` : ""}
      <path class="sw-top" d="M14 30 L18 15 H46 L50 30 Z"/>
      <rect class="sw-base" x="12" y="29" width="40" height="11" rx="2.5"/>
      <path class="sw-pin" d="M24 40 v5 M40 40 v5"/>
      ${extra === "click" ? `<path class="sw-lines" d="M50 6 q5 5 0 10 M55 3 q8 8 0 16"/>` : ""}
      ${extra === "off" ? `<path class="sw-off" d="M10 44 L54 4"/>` : ""}
    </svg>`;
  // Voice: the three entries this device offers, each under its real name. Voices can arrive after the page
  // loads (voiceschanged).
  const sample = () => t("tz.settings.voicesample.text");
  function fillVoices() {
    const cs = voiceChoices();
    const c = chosenVoice(cs);
    if (c && !cs.includes(c) && !cs.some((x) => x.id === c.id || x.voice === c.voice)) cs.push(c); // a saved voice outside the three stays listed
    $("#voiceSel").innerHTML = cs.map((c) => {
      const about = (DA() ? ["dansk", { female: "kvinde", male: "mand" }[c.kind]] : [c.accent, c.kind]).filter(Boolean).join(", ");
      const name = shortName(c.voice);
      return `<option value="${escapeHtml(c.id)}">${escapeHtml(name)} (${escapeHtml(about)})</option>`;
    }).join("");
    if (c) $("#voiceSel").value = c.id;
    // Chrome lists no voices until its first voiceschanged, so the note waits until some voice is listed.
    // Chinese (Hermes R79.1): say which voice is missing, and how to get one.
    $("#voiceNote").textContent = ZH() ? "This device has no Chinese voice. Add a Mandarin voice in your device settings to hear the words."
      : t("tz.settings.noenglishvoice.note");
    $("#voiceNote").hidden = cs.length > 0 || !("speechSynthesis" in window && speechSynthesis.getVoices().length);
    // iPhone and iPad: before iOS 16.4 the silent switch still mutes the page.
    $("#silentNote").hidden = !IOS;
    $("#silentNote").textContent = t("tz.settings.silent.note");
    $("#voiceRow").hidden = !("speechSynthesis" in window);
  }
  if ("speechSynthesis" in window && speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", fillVoices);
  $("#voiceSel").addEventListener("change", (e) => { profile.voice = e.target.value; stamp("voice." + (profile.lang || "en")); save(); fillVoices(); speak(sample()); });
  $("#voiceTry").addEventListener("click", () => speak(sample()));
  // Key sound: choosing one plays a sample of it.
  $("#segSound").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    profile.keySound = b.dataset.sound;
    stamp("keySound");
    save();
    syncSheet();
    // A sample: a letter's press, then its release.
    loadSwitch(currentSwitch()).then(() => { keySound("j"); setTimeout(() => keySound("j", "release"), 110); });
  });
  // View stats: back to the welcome screen's 7 days, with the user still chosen (Hermes R39.2).
  $("#statsBtn").addEventListener("click", () => showWelcome(true));
  $("#segYear").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    profile.year = b.dataset.year;
    stamp("year", "bucket");
    // Keep the chosen level if it's still open, otherwise practise the new year.
    if (!unlocked(profile.year).includes(profile.bucket)) profile.bucket = profile.year;
    save();
    syncSheet();
    renderHome();
  });

  $("#backBtn").addEventListener("click", () => show("home"));
  $("#homeBtn").addEventListener("click", () => show("home"));
  $("#againBtn").addEventListener("click", () => start(game.mode, game.length));
  $("#muteBtn").addEventListener("click", (e) => {
    profile.mute = !profile.mute; stamp("mute"); save();
    showSoundIcon();
    e.currentTarget.blur();
  });
  $("#card").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !game) return;
    const it = game.items[game.idx];
    if (b.dataset.say === "word") game.mode === "practise" ? sayThenSpell(it.word) : speak(it.word);
    if (b.dataset.say === "sentence") speak(it.sentence);
    if ("hint" in b.dataset) $("#msg").innerHTML = `💡 <span class="rule">${escapeHtml(it.rule)}</span>`;
    b.blur();
  });
  setInterval(() => {
    if (game && !$("#play").hidden && game.itemStart) updateLive();
    tickClock();
  }, 1000);

  // ---------- Practice statistics ----------
  // Words and right-first-try counts per local day ("Mon Oct 26 2026"), from a user's saved sessions. A session
  // counts on the day it ended (its date). Damaged records are skipped rather than breaking the page.
  function dayTotals(u) {
    const days = {};
    for (const s of u.sessions || []) {
      const d = s && s.date ? new Date(s.date) : null;
      if (!d || isNaN(d)) continue;
      const k = d.toDateString();
      const tot = days[k] || (days[k] = { words: 0, first: 0, practised: 0 });
      tot.first += s.firstTry || 0;
      tot.words += (s.firstTry || 0) + (s.struggled || 0);
      // Of those not right first try, the ones practised all 5 times since (light green in the week chart).
      const reps = practisedOn(u, k);
      if (Array.isArray(s.struggledWords)) tot.practised += s.struggledWords.filter((w) => reps[listSpelling(w)] >= PRACTISE_REPS).length;
    }
    return days;
  }
  // Mastered words (user's request, 2026-11-01). Every Spelling Bee result is in the saved sessions (with the
  // level it was played at), so a word's results in a level are read back from them: synced with Google, and gone
  // with Clear history. A word is mastered in that level when its last 3 spellings there were all right first try;
  // a miss takes it away until it has 3 in a row again.
  const MASTER_RUN = 2; // test build only (live: 3)
  // { word: [right first try?, …] } in one level, oldest first, from the sessions that ended before `until` (ms).
  // A spelling since taken out of the list (RENAMED) is skipped: it is in no level, so it can't add to the
  // mastered figures (Hermes R87.1). Old results still don't count for the new spelling. (Not "the level's own
  // words only": a Spelling Bee also brings in tricky words from other years, and those count where played.)
  function resultsIn(u, level, until = Infinity) {
    const out = {};
    const current = (w) => listSpelling(w) === w;
    const list = (u.sessions || []).filter((s) => s && s.game === "spell" && s.level === level && Date.parse(s.date) < until)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const s of list) {
      // Within a session a word missed and then spelled right again later was missed first.
      for (const w of Array.isArray(s.struggledWords) ? s.struggledWords : []) if (current(w)) (out[w] = out[w] || []).push(false);
      for (const w of Array.isArray(s.firstTryWords) ? s.firstTryWords : []) if (current(w)) (out[w] = out[w] || []).push(true);
    }
    return out;
  }
  const isMastered = (r) => !!r && r.length >= MASTER_RUN && r.slice(-MASTER_RUN).every(Boolean);
  const masteredOf = (res) => new Set(Object.keys(res).filter((w) => isMastered(res[w])));
  const levelOf = (u) => BUCKETS.find((b) => b.name === u.bucket && unlocked(u.year || "Y1").includes(b.name)) || BUCKETS.find((b) => b.name === u.year) || BUCKETS[0];

  // American spellings taken out of the English list (2026-11-04, 2026-11-06, 2026-11-11), with the list's UK spelling: a
  // session saved before then names the old one, and Practice and the stats lists show the new one (Hermes R86.2).
  // Mastery (resultsIn) is not mapped: old results don't count towards the new spelling.
  const RENAMED = { center: "centre", colorful: "colourful", honorably: "honourably", airplane: "aeroplane", organize: "organise", behavior: "behaviour", program: "programme" };
  const listSpelling = (w) => (Object.prototype.hasOwnProperty.call(RENAMED, w) ? RENAMED[w] : w);
  // The words that weren't right first try, per local day of the last 7 (newest day first), each word once.
  function missedByDay(u) {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 6);
    const days = {};
    for (const s of u.sessions || []) {
      const d = s && s.date ? new Date(s.date) : null;
      if (!d || isNaN(d) || d < from || !Array.isArray(s.struggledWords)) continue;
      const list = days[d.toDateString()] || (days[d.toDateString()] = []);
      for (const raw of s.struggledWords) { const w = listSpelling(raw); if (typeof w === "string" && !list.includes(w)) list.push(w); }
    }
    return Object.fromEntries(Object.entries(days).filter(([, l]) => l.length)
      .sort(([a], [b]) => new Date(b) - new Date(a)));
  }
  // Both lists for the stats (user's request, 2026-11-01): per local day of the last 7 (newest first), the words
  // right first try and the words that need more practice. A word that needed another try that day is only in the
  // second list, even if another session got it right first time.
  function wordsByDay(u) {
    const missed = missedByDay(u), from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 6);
    const days = {};
    for (const s of u.sessions || []) {
      const d = s && s.date ? new Date(s.date) : null;
      if (!d || isNaN(d) || d < from || !Array.isArray(s.firstTryWords)) continue;
      const again = missed[d.toDateString()] || [];
      const list = days[d.toDateString()] || (days[d.toDateString()] = []);
      for (const raw of s.firstTryWords) { const w = listSpelling(raw); if (typeof w === "string" && !list.includes(w) && !again.includes(w)) list.push(w); }
    }
    for (const day of Object.keys(missed)) days[day] = days[day] || [];
    // A day with words tested but no word lists (rounds saved before the lists were kept) still has a section,
    // with its count (user's request, 2026-11-04: the button shows whenever words were tested in the last 7 days).
    const totals = dayTotals(u);
    for (const [day, tot] of Object.entries(totals)) if (tot.words && new Date(day) >= from) days[day] = days[day] || [];
    return Object.entries(days).filter(([day, l]) => l.length || (missed[day] || []).length || (totals[day] && totals[day].words))
      .sort(([a], [b]) => new Date(b) - new Date(a)).map(([day, first]) => ({ day, first, again: missed[day] || [], tested: (totals[day] || {}).words || 0 }));
  }
  // Spelling Bee today: { day, clean: { word: times right first try today } }; starts again each new day.
  function beeToday() {
    const day = new Date().toDateString();
    if (!profile.beeToday || profile.beeToday.day !== day) profile.beeToday = { day, clean: {} };
    return profile.beeToday;
  }
  // Practice progress: profile.practised maps a day (as in missedByDay) to { word: clean goes so far }. A word
  // with all 5 stays in Words to practise, shown in green (user's request, 2026-10-27); fewer show as "2/5".
  // Days older than 7 are dropped. Builds from before 2026-10-28 saved a list of finished words instead.
  function practisedOn(u, day) {
    const v = (u.practised || {})[day];
    const o = Array.isArray(v) ? Object.fromEntries(v.map((w) => [w, PRACTISE_REPS])) : { ...v };
    // A count saved under a spelling since taken out of the list moves to the list's spelling (Hermes R86.3).
    for (const [w, n] of Object.entries(o)) { const k = listSpelling(w); if (k !== w) { o[k] = Math.max(o[k] || 0, n); delete o[w]; } }
    return o;
  }
  // A word's count only goes up: a slip in Practice isn't counted but takes nothing away (R63).
  function savePractice(day, word, reps) {
    const d = practisedOn(profile, day);
    d[word] = Math.max(d[word] || 0, reps);
    if (!d[word]) delete d[word];
    profile.practised[day] = d;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 6);
    for (const k of Object.keys(profile.practised)) if (!(new Date(k) >= from)) delete profile.practised[k];
    save();
  }
  const wordsAndRate = (tot) =>
    tx(`<b>${tot.words}</b> word${tot.words === 1 ? "" : "s"} tested · <b>${Math.round((tot.first / tot.words) * 100)}%</b> right first try`,
      `<b>${tot.words}</b> ord testet · <b>${Math.round((tot.first / tot.words) * 100)}%</b> rigtigt i første forsøg`);
  const locale = () => tx("en-GB", "da-DK");

  // Welcome back: the last 7 days (today and the 6 before) as a line and a daily bar chart (user's request):
  // each day shows its words tested in Spelling Bee above the bar and its right-first-try rate under the day name.
  function renderWeek(u) {
    const totals = dayTotals(u);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(12, 0, 0, 0); // midday, so a daylight-saving change can't skip or repeat a day
      d.setDate(d.getDate() - i);
      days.push({ d, ...(totals[d.toDateString()] || { words: 0, first: 0, practised: 0 }) });
    }
    const week = days.reduce((a, x) => ({ words: a.words + x.words, first: a.first + x.first }), { words: 0, first: 0 });
    $("#weekLine").innerHTML = week.words ? `${t("tz.common.last7days.title.text")}: ${wordsAndRate(week)}` : t("tz.welcome.weeknowords.text");
    renderMastery(u, days);
    const chart = $("#weekChart");
    chart.hidden = !week.words;
    $("#weekKey").hidden = !week.words;
    if (!week.words) return;
    const most = Math.max(...days.map((x) => x.words));
    chart.innerHTML = days.map((x, i) => {
      const name = i === 6 ? t("tz.common.today.text") : x.d.toLocaleDateString(locale(), { weekday: "short" });
      const full = x.d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
      const rate = x.words ? Math.round((x.first / x.words) * 100) + "%" : "–";
      const done = Math.min(x.practised, x.words - x.first), again = x.words - x.first - done;
      const said = !x.words ? t("tz.welcome.nowords.text") : tx(`${x.words} word${x.words === 1 ? "" : "s"}: ${x.first} right first try, ${done} practised, ${again} to practise, ${rate} right first try`,
        `${x.words} ord: ${x.first} rigtigt i første forsøg, ${done} øvet, ${again} skal øves, ${rate} rigtigt i første forsøg`);
      // One bar per day in three colours (user's requests, 2026-10-27 and 2026-11-01): to practise (orange) on top
      // of practised (light green) on top of right first try (dark green). Empty parts are left out, so the top
      // one always gets the rounded corners.
      const h = x.words ? Math.max(6, (x.words / most) * 100) : 0;
      const part = (cls, n) => (n ? `<i class="${cls}" style="height:${(h * n) / x.words}%"></i>` : "");
      return `<li aria-label="${full}: ${said}"><span class="n">${x.words || ""}</span>` +
        `<span class="bar">${part("again", again)}${part("practised", done)}${part("first", x.first)}</span>` +
        `<span class="d">${name}</span><span class="r">${rate}</span></li>`;
    }).join("");
  }

  // Mastered words over the last 7 days, as a line under the bars (user's request, 2026-11-01): each day's point is
  // the share of the level's words mastered by the end of that day. One series, so no legend: the line above names
  // it. The scale's top is a round number just above the highest point, so small gains still show.
  function renderMastery(u, days) {
    const level = levelOf(u), total = level.words.length;
    const ever = Object.keys(resultsIn(u, level.name)).length;
    $("#masterLine").hidden = $("#masterChart").hidden = !ever || !total;
    if (!ever || !total) return;
    const counts = days.map(({ d }) => {
      const end = new Date(d);
      end.setHours(24, 0, 0, 0);
      return masteredOf(resultsIn(u, level.name, end.getTime())).size;
    });
    const pct = (n) => Math.round((n / total) * 100);
    // The week's gain counts from the start of its first day, so a word mastered that day counts (Hermes R55.2).
    const start = new Date(days[0].d);
    start.setHours(0, 0, 0, 0);
    const now = counts[6], gain = now - masteredOf(resultsIn(u, level.name, start.getTime())).size;
    $("#masterLine").innerHTML = tx(`Mastered: <b>${pct(now)}%</b> of ${level.label} words (${now} of ${total})`,
      `Mestret: <b>${pct(now)}%</b> af ordene i ${level.label} (${now} af ${total})`) +
      (gain > 0 ? t("tz.welcome.gainweek.text", { gain }) : "");
    const top = [5, 10, 20, 25, 50, 100].find((n) => n >= Math.max(...counts.map(pct))) || 100;
    const pts = counts.map((n, i) => [((i + 0.5) / 7) * 100, 100 - ((n / total) * 100 / top) * 100]);
    $("#masterChart").innerHTML =
      `<span class="grid-top">${top}%</span>` +
      `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="0" x2="100" y2="0" class="grid"/><line x1="0" y1="100" x2="100" y2="100" class="base"/>` +
      `<polyline points="${pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ")}"/></svg>` +
      counts.map((n, i) => {
        const full = days[i].d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
        const said = tx(`${full}: ${pct(n)}% mastered (${n} word${n === 1 ? "" : "s"})`, `${full}: ${pct(n)}% mestret (${n} ord)`);
        return `<span class="pt" style="left:${pts[i][0]}%;top:${pts[i][1]}%" title="${said}" role="img" aria-label="${said}"><i></i>` +
          // Today's point with its word count too (Trix, 2026-12-05): a drop from 2 words to 0 both read "0%" otherwise.
          (i === 6 ? `<b>${pct(n)}% ${t(n === 1 ? "tz.welcome.wordsone.note" : "tz.welcome.wordsmany.note", { n })}</b>` : "") + `</span>`;
      }).join("");
  }

  // ---------- Who's typing: welcome, new user, switch user ----------
  // First visit: two questions, name and year. Every later visit opens on "Welcome back" with
  // Continue, Switch user and I'm new here (like Violin Toolkit's start overlay).
  const users = () => Object.values(store.users).sort((a, b) => (b.lastUsed || "").localeCompare(a.lastUsed || ""));
  let newYear = null;
  let chosen = false; // someone has been chosen (useProfile), rather than the welcome screen being up

  function showWelcome(keep) {
    const last = store.users[store.current];
    if (!last) return showPanel("new");
    fillBack(last);
    showPanel("back", keep);
  }
  // The text of the "Welcome back" panel and the user list, written again when the start screens' language changes.
  // The stats card shows the history of the language on screen (user's request, 2026-11-04): the user's own, or, when
  // the start screens were switched to another language before choosing anyone, that language's put-away history.
  function inShownLang(u) {
    const L = wordLang();
    if ((u.lang || "en") === L) return u;
    return { ...u, ...FRESH(), ...((u.byLang || {})[L] || {}), lang: L };
  }
  function fillBack(user) {
    const last = inShownLang(user);
    $("#backName").textContent = last.name;
    renderWeek(last);
    $("#continueBtn").textContent = t("tz.welcome.continueasname.text", { name: last.name });
    $("#missedBtn").hidden = !wordsByDay(last).length;
    $("#missedBtn").textContent = t("tz.welcome.seewords.button.text");
    $("#rankBtn").hidden = !(last.share === true && boardOn()); // any sharer, Google or not (2026-11-13)
  }
  function fillUsers() {
    $("#userList").innerHTML = users().map((u) =>
      `<button type="button" class="user" data-id="${u.id}"><b>${escapeHtml(u.name)}</b><span>${yearLabel(u.year)}${u.google ? " · " + acctOf(u.google) : ""}</span></button>`).join("");
  }
  // keep: the current user stays chosen (View stats); every other way here leaves no one chosen.
  function showPanel(which, keep) {
    if (!keep) chosen = false;
    show("welcome");
    for (const id of ["new", "back", "switch"]) $("#intro-" + id).hidden = id !== which;
    $("#googleSwitch").hidden = !cloudOn();
    $("#appleSwitch").hidden = !cloudOn();
    if (which === "new") {
      setGoogle(null);
      $("#googleNewRow").hidden = !cloudOn();
      setError("google", "");
      newYear = null;
      for (const b of $("#newYear").children) b.setAttribute("aria-checked", "false");
      setError("name", "");
      setError("year", "");
      $("#newBack").hidden = !users().length;
      $("#newName").focus();
    } else if (which === "switch") {
      fillUsers();
      $("#userList button")?.focus();
    } else {
      $("#continueBtn").focus();
    }
  }
  function useProfile(id) {
    store.current = id;
    chosen = true;
    profile = store.users[id];
    profile.lastUsed = new Date().toISOString();
    store.lang = profile.lang;
    seenTick = Math.max(0, ...Object.values(profile.seen));
    saveLocal(); // opening a user isn't a change to sync: it would make this device's copy look newest
    shownLang = profile.lang;
    applyLang();
    show("home");
    if (profile.google) syncNow();
  }
  // Shows (or with "" clears) the message under a question, and marks the field for screen readers.
  function setError(field, text) {
    const el = $(`#${field}Err`);
    el.textContent = text;
    el.hidden = !text;
    if (field === "google") return;
    (field === "name" ? $("#newName") : $("#newYear")).setAttribute("aria-invalid", String(!!text));
  }

  function chooseYear(b) {
    newYear = b.dataset.year;
    for (const x of $("#newYear").children) x.setAttribute("aria-checked", String(x === b));
    setError("year", "");
  }
  $("#newYear").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) chooseYear(b);
  });
  // Enter on a year: an unchosen year is chosen (as a click would), Enter on the chosen year submits the
  // form, as Enter in the name box does. Focus stays where it is. (Hermes R3.2, R3.3.)
  $("#newYear").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const b = e.target.closest("button");
    if (b && b.dataset.year !== newYear) return chooseYear(b);
    const form = $("#newForm");
    if (form.requestSubmit) form.requestSubmit();
    else form.querySelector('[type="submit"]').click(); // Safari before 16
  });
  $("#newName").addEventListener("input", () => setError("name", ""));
  $("#newForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (signing) return; // a sign-in is running: Enter on the year mustn't make a typed-name user (Hermes R108.1)
    const name = pendingGoogle && $("#newName").readOnly ? googleName(pendingGoogle) : tidyName($("#newName").value);
    // A Google name isn't checked: it may match someone who typed theirs, and the list marks which is which.
    const taken = name && !pendingGoogle && users().find((u) => u.name.toLowerCase() === name.toLowerCase());
    setError("name", !name ? t("tz.welcome.typename.error")
      : taken ? t("tz.welcome.nametaken.error", { name: taken.name }) : "");
    setError("year", newYear ? "" : t("tz.welcome.chooseyear.error"));
    if (!name || taken) return $("#newName").focus();
    if (!newYear) return $("#newYear button").focus();
    const id = newId();
    // A new user starts in the language on screen (the last user's).
    const lang = wordLang();
    store.users[id] = { ...DEFAULTS(), name, year: newYear, bucket: newYear, lang, voice: DEFAULT_VOICE[lang], id, created: new Date().toISOString() };
    if (pendingGoogle) Object.assign(store.users[id], { google: googleOf(pendingGoogle), updated: new Date().toISOString() });
    if (pendingRecord) { // the account's progress, with the typed name (and the year chosen, if it was changed)
      const r = fromCloud(pendingRecord);
      Object.assign(store.users[id], r, r.year === newYear ? {} : { year: newYear, bucket: newYear });
    }
    // A typed Apple name becomes the account's display name, so the next device has it (Hermes R95.1).
    // Written on the account's own Firebase app (keepSignIn moved the sign-in there and signed the default app out).
    if (pendingGoogle && isApple(pendingGoogle) && !$("#newName").readOnly) {
      const uid = pendingGoogle.uid;
      userCloud(uid).then((c) => {
        const me = c.auth.currentUser;
        if (!me || me.uid !== uid) throw new Error("not signed in");
        return c.au.updateProfile(me, { displayName: name });
      }).catch((e) => console.warn("Apple name not saved to the account:", (e && (e.code || e.message)) || e));
    }
    useProfile(id);
  });
  $("#newBack").addEventListener("click", () => showWelcome());
  $("#continueBtn").addEventListener("click", () => useProfile(store.current));

  // The words of the last 7 days: an overlay over the stats, one group per day with the words right first try and
  // the words that need more practice (those with their Practise button), in the week chart's two colours.
  const missedSheet = $("#missedSheet");
  function openMissed() {
    const u = inShownLang(store.users[store.current]);
    const today = new Date().toDateString(), yesterday = new Date(Date.now() - 864e5).toDateString();
    const chips = (l) => `<div class="tricky-list">${l}</div>`;
    $("#missedDays").innerHTML = wordsByDay(u).map(({ day, first, again: words, tested }) => {
      const name = day === today ? t("tz.common.today.text") : day === yesterday ? t("tz.welcome.yesterday.text")
        : new Date(day).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
      const reps = practisedOn(u, day);
      const done = words.filter((w) => reps[w] >= PRACTISE_REPS), todo = words.filter((w) => !(reps[w] >= PRACTISE_REPS));
      const group = (cls, label, l, chip) => (l.length ? `<p class="words-label"><i class="${cls}"></i>${label} (${l.length})</p>` + chips(l.map(chip).join("")) : "");
      // The same three groups and colours as the week chart.
      const unlisted = !first.length && !words.length
        ? `<p class="note">${t(tested === 1 ? "tz.welcome.testednotkeptone.note" : "tz.welcome.testednotkept.note", { n: tested })}</p>` : "";
      return `<section class="missed-day"><h3>${name}</h3>` + unlisted +
        group("first", t("tz.common.rightfirsttry.text"), first, (w) => `<span>${escapeHtml(w)}</span>`) +
        group("practised", t("tz.welcome.practised.text"), done, (w) => `<span class="done">✓ ${escapeHtml(w)}</span>`) +
        group("again", t("tz.welcome.topractise.text"), todo, (w) => reps[w]
          ? `<span title="${t("tz.welcome.goesdone.text", { done: reps[w], reps: PRACTISE_REPS })}">${escapeHtml(w)} <small>${reps[w]}/${PRACTISE_REPS}</small></span>`
          : `<span>${escapeHtml(w)}</span>`) +
        // Only while some word is left to practise (Hermes R51.1): a day with every word practised asks for nothing.
        (todo.length ? `<button type="button" class="primary small" data-day="${escapeHtml(day)}">${day === today ? t(todo.length === 1 ? "tz.welcome.practisetodayone.button.text" : "tz.welcome.practisetoday.button.text")
            : todo.length === 1 ? t("tz.welcome.practiseone.button.text") : t("tz.welcome.practisemany.button.text")}</button>` : "") +
        `</section>`;
    }).join("") || `<p class="note">${t("tz.welcome.nowordsfrom.text")}</p>`;
    missedSheet.hidden = false;
    document.addEventListener("keydown", onMissedKey);
    $("#missedCard").focus();
  }
  function closeMissed() {
    missedSheet.hidden = true;
    document.removeEventListener("keydown", onMissedKey);
    $("#missedBtn").focus();
  }
  // Esc closes it, and Tab stays inside it (as in Settings).
  function onMissedKey(e) {
    if (e.key === "Escape") { e.preventDefault(); return closeMissed(); }
    if (e.key !== "Tab") return;
    const items = [...missedSheet.querySelectorAll("button")];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === $("#missedCard"))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  $("#missedBtn").addEventListener("click", openMissed);
  $("#missedDone").addEventListener("click", closeMissed);
  missedSheet.addEventListener("click", (e) => {
    if (e.target === missedSheet) return closeMissed();
    const b = e.target.closest("[data-day]");
    if (!b) return;
    closeMissed();
    useProfile(store.current);
    practiceDay = b.dataset.day;
    start("practise");
  });
  $("#switchBtn").addEventListener("click", () => showPanel("switch"));
  // No "I'm new here" on Welcome back (user's request, 2026-11-01): a new user starts from Switch user.
  $("#switchNew").addEventListener("click", () => showPanel("new"));
  $("#switchBack").addEventListener("click", () => showWelcome());
  $("#userList").addEventListener("click", (e) => { const b = e.target.closest(".user"); if (b) useProfile(b.dataset.id); });

  // ---------- Google sign-in and sync ----------
  // Besides a typed name (this device only), a user can sign in with Google (user's request, 2026-10-31): the
  // name comes from the Google account and can't be edited, and the progress is kept in Firebase (Firestore,
  // one document per Google account plus one per Spelling Bee session) so it follows them to every device.
  // FIREBASE is the web app's public config (tools/FIREBASE-SETUP.md); while it is null, or inside another page
  // (the claude.ai copy), Google sign-in isn't offered. The Firebase SDK is loaded only when it's needed.
  const FIREBASE = {
    apiKey: "AIzaSyBe7H-BsJI6eRYJaIdSy-_ZfFYpbYccPNk",
    authDomain: "typing-zen.firebaseapp.com",
    projectId: "typing-zen",
    storageBucket: "typing-zen.firebasestorage.app",
    messagingSenderId: "264177378932",
    appId: "1:264177378932:web:21d84598f0b33b88075321",
  };
  const CLOUD = "typingZen.users-test"; // the Firestore collection; the test build uses its own (deploy_test.py)
  const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.12.2/firebase-";
  const cloudOn = () => !!FIREBASE && window.top === window;
  // Each Google user keeps their own sign-in on the device (user's request, 2026-11-01): one Firebase app per
  // user, named after their account, so signing in as someone else never signs them out. Signing in happens on
  // the default app, and the account then moves to its own (keepSignIn). Builds before this kept everyone on the
  // default app; userCloud() moves such a sign-in across the first time it's needed.
  let sdk = null; // Promise of [app, auth, firestore] modules
  const clouds = {}; // app name -> Promise of { auth, db, au, fs }, once that app knows who is signed in
  function cloudFor(name) {
    if (!sdk) {
      sdk = Promise.all(["app", "auth", "firestore"].map((n) => import(`${FIREBASE_SDK}${n}.js`)));
      sdk.catch(() => { sdk = null; }); // offline: try again next time
    }
    if (!clouds[name]) {
      clouds[name] = sdk.then(([app, au, fs]) => {
        const a = name === "[DEFAULT]" ? app.initializeApp(FIREBASE) : app.initializeApp(FIREBASE, name), auth = au.getAuth(a);
        return new Promise((done) => { const off = au.onAuthStateChanged(auth, () => { off(); done({ auth, db: fs.getFirestore(a), au, fs }); }); });
      });
      clouds[name].catch(() => { delete clouds[name]; });
    }
    return clouds[name];
  }
  const loadCloud = () => cloudFor("[DEFAULT]");
  const appOf = (uid) => "u-" + uid;
  // The signed-in account u (on the default app) moves to its own app, and the default app is left signed out.
  async function keepSignIn(u) {
    const [mine, front] = await Promise.all([cloudFor(appOf(u.uid)), loadCloud()]);
    await mine.au.updateCurrentUser(mine.auth, u);
    if (front.auth.currentUser) await front.au.signOut(front.auth);
    return mine;
  }
  // A Google user's own app, with their sign-in moved over from the default app if an older build left it there.
  async function userCloud(uid) {
    const mine = await cloudFor(appOf(uid));
    if (!mine.auth.currentUser) {
      const front = await loadCloud();
      if (front.auth.currentUser && front.auth.currentUser.uid === uid) return keepSignIn(front.auth.currentUser);
    }
    return mine;
  }
  // At most 20 characters, as a typed name (Hermes R46.2): a longer full name becomes the first name.
  const googleName = (u) => {
    const n = tidyName(u.displayName || (u.email || "").split("@")[0]);
    return (n.length > 20 ? n.split(/\s+/)[0] : n).slice(0, 20);
  };
  // Sign in with Apple (the iPhone/iPad app for App Store rule 4.8, and the website: user's requests, 2026-12-05): the same Firebase account and sync
  // as Google; profile.google.provider = "apple" marks it, and the wording names Apple. Apple gives the name only
  // the first time (kept as the account's display name); without one, the name is typed.
  const isApple = (u) => !!u && ((u.providerData || []).some((x) => x && x.providerId === "apple.com") || u.provider === "apple");
  const acctOf = (g) => (g && g.provider === "apple" ? "Apple" : "Google");
  const googleOf = (u) => (isApple(u) ? { uid: u.uid, email: u.email || "", provider: "apple" } : { uid: u.uid, email: u.email || "" });
  let pendingGoogle = null; // signed in, with no progress saved yet: the new-user form asks only for the year
  // An Apple account with progress saved but no name (Apple gave none and it was typed on a device before 1.25): the
  // form asks for the name, then the user is made from the saved record (Hermes R95.1), not from the relay address.
  let pendingRecord = null;
  const fromCloud = (r) => ({ ...pickShared(r.p || {}), updated: r.updated || "", resetAt: r.resetAt || "" });

  // The new-user form for a Google user: the name is Google's and is shown but can't be edited.
  function setGoogle(u) {
    pendingGoogle = u;
    pendingRecord = null;
    const input = $("#newName"), lock = !!u && (!isApple(u) || !!u.displayName);
    input.readOnly = lock;
    input.classList.toggle("locked", lock);
    input.value = lock ? googleName(u) : "";
    $("#googleAs").hidden = !u;
    $("#googleAs").classList.toggle("ask-name", !!u && !lock); // signed in, the name still to type: says so plainly
    $("#googleNewRow").hidden = !!u || !cloudOn();
    if (u) $("#googleAsText").textContent = !isApple(u) ? t("tz.account.namegoogle.note", { email: u.email })
      : lock ? t("tz.account.nameapple.note", { email: u.email ? ` (${u.email})` : "" })
      : t("tz.account.signedappletype.text");
    // Signed in with Apple and the name still to type: the way out is to not use Apple, not to "type a name instead"
    // (that read like the box above it; Trix's report of Apple sign-in "not working", 2026-12-22/26).
    const undo = $("#googleUndo"), key = !!u && !lock ? "tz.account.appleundo.button.text" : "tz.account.googleundo.button.text";
    undo.setAttribute("data-tz", key);
    undo.textContent = t(key);
  }
  // From the home screen (iOS), the Google window can't open, so the app goes to Google's sign-in page itself and
  // Google sends it back with an ID token in the address (user's report, 2026-10-31); the browser keeps the window.
  // GOOGLE_CLIENT is the project's OAuth client (public); its Authorized redirect URIs list both sites' addresses.
  const GOOGLE_CLIENT = "264177378932-18e7s9sn645bslvufmr48gkk75c0lib9.apps.googleusercontent.com";
  const GOOGLE_BACK = "typingZen.google-test"; // { state, nonce, why }, while the app is away at Google
  const homeApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const backTo = () => location.origin + location.pathname.replace(/index\.html$/, "");
  function signInByPage(why) {
    const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const go = { state: rnd(), nonce: rnd(), why };
    localStorage.setItem(GOOGLE_BACK, JSON.stringify(go));
    location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: GOOGLE_CLIENT,
      redirect_uri: backTo(), response_type: "id_token", scope: "openid email profile", prompt: "select_account", state: go.state, nonce: go.nonce }));
    return new Promise(() => {}); // the page is leaving
  }
  // Back from Google: the token (or nothing, if they cancelled) is taken out of the address at once.
  function cameBack() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has("state")) return null; // Google's answer, or Apple's from the Worker (apple=1)
    let go = null;
    try { go = JSON.parse(localStorage.getItem(GOOGLE_BACK)); } catch {}
    const ours = !!go && go.state === h.get("state"); // not ours: the token still leaves the address (Hermes R50.1)
    localStorage.removeItem(GOOGLE_BACK);
    history.replaceState(null, "", location.pathname + location.search);
    if (!ours) return null;
    const token = h.get("id_token");
    if (go.apple) return { why: go.why, apple: true, user: token ? appleCredential({ token, nonce: go.nonce, name: h.get("name") || "" })
      : Promise.reject({ code: "popup-closed-by-user" }) };
    if (!token) return { why: go.why, user: Promise.reject({ code: "popup-closed-by-user" }) };
    return { why: go.why, user: loadCloud().then((c) => c.au.signInWithCredential(c.auth, c.au.GoogleAuthProvider.credential(token))).then((r) => r.user) };
  }
  // The app signs in with Google itself (ASWebAuthenticationSession, the app's own Google client) and hands the ID token
  // back through window.TZGoogle({token}) or ({cancel}) / ({error}); Firebase then signs in with it, as cameBack() does.
  function signInByApp() {
    return new Promise((ok, no) => {
      window.TZGoogle = (r) => {
        window.TZGoogle = null;
        if (r && r.token) ok(r.token); else no({ code: r && r.cancel ? "popup-closed-by-user" : "app-sign-in-failed" });
      };
      window.webkit.messageHandlers.tz.postMessage({ google: true });
    }).then((token) => loadCloud().then((c) => c.au.signInWithCredential(c.auth, c.au.GoogleAuthProvider.credential(token)))).then((r) => r.user);
  }
  // Sign in with Apple. In the iPhone/iPad app, the app's own (AuthenticationServices): window.TZApple({token, nonce,
  // name} | {cancel} | {error}). On the website (2026-12-05) the page goes to Apple's sign-in page, Apple posts the
  // answer to the board Worker (/apple), and the Worker sends it straight back here in the address (cameBack).
  // APPLE_WEB is the Services ID registered with Apple for the website (public), with the Worker's /apple as return URL.
  const APPLE_WEB = "io.github.trix69.typingzen.web";
  async function signInApple(why) {
    if (!IOS_APP) {
      const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      const go = { state: BOARD_SITE + "." + rnd(), nonce: rnd(), why, apple: true };
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(go.nonce));
      localStorage.setItem(GOOGLE_BACK, JSON.stringify(go));
      location.assign("https://appleid.apple.com/auth/authorize?" + new URLSearchParams({ client_id: APPLE_WEB,
        redirect_uri: BOARD_API + "/apple", response_type: "code id_token", response_mode: "form_post", scope: "name email",
        state: go.state, nonce: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("") }).toString().replace(/\+/g, "%20"));
      return new Promise(() => {}); // the page is leaving
    }
    return appleNative().then(appleCredential);
  }
  // The app's own Apple sheet: { token, nonce, name, code } (code: a one-time authorization code, used to cancel the
  // Apple sign-in when the account is deleted).
  function appleNative() {
    return new Promise((ok, no) => {
      window.TZApple = (r) => {
        window.TZApple = null;
        if (r && r.token) ok(r); else no({ code: r && r.cancel ? "popup-closed-by-user" : "app-sign-in-failed", apple: true });
      };
      window.webkit.messageHandlers.tz.postMessage({ apple: true });
    });
  }
  // Deleting an Apple account in the app (App Store rule 5.1.1(v), 2026-12-05): Apple's sheet once more, which signs
  // the account in afresh (so Firebase can delete it) and gives a code Firebase uses to cancel Typing Zen's Sign in
  // with Apple (the key for that is in Firebase's Apple settings). true: cancelled; false: not (the data still goes).
  // Throws { cancel } if the sheet is closed, and then nothing is deleted.
  async function appleRevoke(p) {
    let r;
    try { r = await appleNative(); } catch (e) { throw { cancel: /closed/.test((e && e.code) || ""), code: "apple" }; }
    const c = await userCloud(p.google.uid), me = c.auth.currentUser;
    if (!me || me.uid !== p.google.uid) throw { code: "out" };
    await c.au.reauthenticateWithCredential(me, new c.au.OAuthProvider("apple.com").credential({ idToken: r.token, rawNonce: r.nonce }));
    if (!r.code) return false;
    try {
      const res = await fetch(`https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=${FIREBASE.apiKey}`, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ providerId: "apple.com", tokenType: "CODE", token: r.code, idToken: await me.getIdToken() }) });
      return res.ok;
    } catch { return false; }
  }
  // Apple's ID token (with the nonce it was asked for) signs in to Firebase; a first sign-in's name becomes the
  // account's display name, so later sign-ins and other devices have it too.
  async function appleCredential(r) {
    const c = await loadCloud();
    let user;
    try { ({ user } = await c.au.signInWithCredential(c.auth, new c.au.OAuthProvider("apple.com").credential({ idToken: r.token, rawNonce: r.nonce }))); }
    catch (e) { throw { code: (e && e.code) || "", apple: true }; } // the message names Apple
    const name = tidyName(r.name || "");
    if (name && !user.displayName) { try { await c.au.updateProfile(user, { displayName: name }); } catch { /* typed instead */ } }
    return user;
  }
  async function signInGoogle(why) {
    if (IOS_APP) return signInByApp();
    if (homeApp()) return signInByPage(why);
    const c = await loadCloud();
    const provider = new c.au.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return (await c.au.signInWithPopup(c.auth, provider)).user;
  }
  const signInError = (e) => {
    const code = (e && e.code) || "";
    if (/popup-closed-by-user|cancelled-popup-request/.test(code)) return "";
    if (code === "sign-in-timeout") return t("tz.account.signintoolong.error");
    if (e && e.apple) return navigator.onLine ? t("tz.account.couldntapple.error")
      : t("tz.account.offlineapple.error");
    if (/popup-blocked/.test(code)) return t("tz.account.googlewindowwas.text");
    return navigator.onLine ? t("tz.account.couldntgoogle.error")
      : t("tz.account.offlinegoogle.error");
  };
  // While a sign-in runs (user's request, 2026-12-22): the tapped button shows a spinner and "Signing in with
  // Google…", and the name box, Let's start and every sign-in button are locked, until it succeeds, fails, is
  // cancelled (the provider's window closed) or runs out of time. The provider's own window (choosing an account,
  // a password, a code) gets SIGN_WINDOW_MS; the work after its answer (Firebase, the saved progress) SIGN_AFTER_MS.
  const SIGN_WINDOW_MS = 180000, SIGN_AFTER_MS = 30000;
  const SIGN_LOCK = "#newName, #newForm [type=submit], #googleNew, #appleNew, #googleSwitch, #appleSwitch, #syncSignIn";
  let signing = null; // the sign-in running: { btn, was, label }
  const inTime = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ code: "sign-in-timeout" }), ms))]);
  function signingOn(btn, acct) {
    const was = [...document.querySelectorAll(SIGN_LOCK)].map((el) => [el, el.disabled]);
    for (const [el] of was) el.disabled = true;
    const label = document.createElement("span");
    label.className = "signing-label";
    label.innerHTML = '<span class="spinner" aria-hidden="true"></span><span></span>';
    label.lastChild.textContent = t("tz.account.signingin.text", { acct });
    btn.append(label);
    btn.classList.add("signing");
    btn.setAttribute("aria-busy", "true");
    return (signing = { btn, was, label });
  }
  // Ends the sign-in `run` (or whichever runs, with none given); false if it had already ended (a late answer).
  function signingOff(run = signing) {
    if (!run || run !== signing) return false;
    signing = null;
    const { btn, was, label } = run;
    const lost = !document.activeElement || document.activeElement === document.body || document.activeElement === btn;
    for (const [el, d] of was) el.disabled = d;
    label.remove();
    btn.classList.remove("signing");
    btn.removeAttribute("aria-busy");
    if (lost && !btn.closest("[hidden]")) btn.focus(); // the locked button lost the focus: it gets it back
    return true;
  }
  // Back from the provider's page with the browser's Back button (the page comes from the back-forward cache).
  addEventListener("pageshow", (e) => { if (e.persisted) signingOff(); });
  // From the new-user form or Who's typing: a Google account already on this device opens its user; one with
  // progress saved from another device becomes a user here; a new one fills in the form's name.
  async function googleStart(btn, back, ms = back ? SIGN_AFTER_MS : SIGN_WINDOW_MS) {
    if (signing) return;
    setError("google", "");
    const run = signingOn(btn, /^apple/.test(btn.id) ? "Apple" : "Google");
    let u, c, mine, snap;
    try {
      u = await inTime(back || signInGoogle("start"), ms);
      c = await inTime(keepSignIn(u), SIGN_AFTER_MS);
      mine = users().find((x) => x.google && x.google.uid === u.uid);
      if (!mine) snap = await inTime(c.fs.getDoc(c.fs.doc(c.db, CLOUD, u.uid)), SIGN_AFTER_MS);
    } catch (e) {
      if (!signingOff(run)) return;
      if ($("#intro-new").hidden) showPanel("new");
      return setError("google", signInError(e));
    }
    if (!signingOff(run)) return;
    try {
      if (mine) { if (!isApple(u) || u.displayName) mine.name = googleName(u); return useProfile(mine.id); }
      if (snap.exists()) {
        const r = snap.data(), id = newId();
        if (isApple(u) && !u.displayName) { // no name to show: ask for it (not the private relay address)
          if ($("#intro-new").hidden) showPanel("new");
          setGoogle(u);
          pendingRecord = r;
          const yb = [...$("#newYear").children].find((b) => b.dataset.year === (r.p || {}).year);
          if (yb) chooseYear(yb);
          return $("#newName").focus();
        }
        store.users[id] = { ...DEFAULTS(), ...fromCloud(r), name: googleName(u) || "Me", google: googleOf(u), id, created: new Date().toISOString() };
        return useProfile(id); // the sessions come with the first sync
      }
      if ($("#intro-new").hidden) showPanel("new");
      setGoogle(u);
      ($("#newName").readOnly ? $("#newYear button") : $("#newName")).focus(); // an Apple name to type: the name box
    } catch (e) {
      if ($("#intro-new").hidden) showPanel("new");
      setError("google", signInError(e));
    }
  }
  // Before Google is opened, every time: what signing in with Google means, Continue or Cancel (user's request,
  // 2026-11-12: the first-launch policy screen doesn't mention Google; this does). Continue starts the sign-in in
  // the same click, so the browser still allows Google's window. Escape, Cancel or a click outside closes it.
  const gSheet = $("#gSheet");
  let gThen = null, gOpener = null;
  // Text in .by-google / .by-apple spans (translated like the rest of the page): one shows, for the account kind.
  const byAcct = (root, apple) => { for (const el of root.querySelectorAll(".by-google, .by-apple")) el.hidden = el.classList.contains("by-apple") !== apple; };
  function askGoogle(then, apple = false) {
    gThen = then; gOpener = document.activeElement;
    byAcct(gSheet, apple);
    gSheet.setAttribute("aria-describedby", apple ? "gTextApple" : "gText");
    gSheet.hidden = false;
    document.addEventListener("keydown", onGKey, true);
    $("#gContinue").focus();
  }
  function onGKey(e) { trapFor(gSheet, closeGoogle)(e); }
  function closeGoogle() {
    gSheet.hidden = true;
    gThen = null;
    document.removeEventListener("keydown", onGKey, true);
    try { gOpener.focus(); } catch { /* it has gone */ }
  }
  $("#gCancel").addEventListener("click", closeGoogle);
  gSheet.addEventListener("click", (e) => { if (e.target === gSheet) closeGoogle(); });
  $("#gContinue").addEventListener("click", () => { const then = gThen; closeGoogle(); if (then) then(); });
  $("#googleNew").addEventListener("click", () => askGoogle(() => googleStart($("#googleNew"))));
  $("#googleSwitch").addEventListener("click", () => askGoogle(() => googleStart($("#googleSwitch"))));
  const askApple = (then) => askGoogle(then, true);
  for (const id of ["appleNew", "appleSwitch"]) {
    const b = $("#" + id);
    if (b) b.addEventListener("click", () => askApple(() => googleStart(b, signInApple("start"), SIGN_WINDOW_MS)));
  }
  $("#googleUndo").addEventListener("click", () => { setGoogle(null); $("#newName").focus(); });

  // Syncing. Nothing is lost when two devices were used apart: sessions are joined (by when they ended),
  // best speed, stars and rounds keep the higher number, words seen, learned and practised are joined word by
  // word, and the rest (year, level, tricky words, sounds, voice, language) comes from whichever copy was
  // changed last (`updated`). Clear history sets `resetAt`, which wins over anything older on every device.
  // Each language's history is kept apart (byLang): the cloud copy carries the other languages' scores (their
  // sessions are in the sessions collection, tagged with their language). Each language's scores merge only into the
  // same language; a device's language changes only when it was chosen later on another device.
  const SYNC_MAX = ["bestWpm", "stars", "rounds"];
  // From the later copy: settings shared by every language, and this language's own (its voice too). The language
  // itself is per device (user's bug report, 2026-11-04: a Chinese iPhone flipped to English when the same account
  // was used in English elsewhere); `lang` is sent only so that a new device starts in the account's last language.
  const SYNC_SHARED = ["year", "bucket", "mute", "keySound", "practiseOrder", "share", "shareAsk", "shareAt", "boardKey"];
  const SYNC_PER_LANG = ["tricky", "streak", "beeToday", "voice"];
  const SYNC_LATEST = [...SYNC_SHARED, ...SYNC_PER_LANG, "lang", "setAt"]; // what the cloud copy carries
  const SYNC_JOINED = ["seen", "learned", "practised"];
  const pickShared = (p) => ({ ...Object.fromEntries([...SYNC_MAX, ...SYNC_LATEST, ...SYNC_JOINED].filter((k) => k in p).map((k) => [k, p[k]])),
    byLang: Object.fromEntries(Object.entries(p.byLang || {}).map(([L, { sessions, ...rest }]) => [L, rest])) });
  const allSessions = (p) => [...p.sessions, ...Object.values(p.byLang || {}).flatMap((b) => b.sessions || [])];
  function mergeProfile(p, r, sessions) {
    if (r && r.resetAt > (p.resetAt || "")) {
      Object.assign(p, FRESH(), { byLang: {}, resetAt: r.resetAt });
      p.cloud.sentTo = r.resetAt;
    }
    // Cleared here since the cloud copy was saved: nothing in that copy comes back (Hermes R46.4).
    const stale = p.resetAt && (!r || (r.resetAt || "") < p.resetAt);
    const rp = (!stale && r && r.p) || {};
    const newer = !stale && r && (r.updated || "") > (p.updated || "");
    const theirLang = rp.lang || "en";
    p.byLang = p.byLang || {};
    // A setting takes the other copy's value when it was changed there later (user's request, 2026-11-04: every setting
    // follows the cloud when the cloud's is newer); with no times on either side (set before 2026-11-04), the copy
    // changed last wins as before.
    p.setAt = p.setAt || {};
    const theirStamps = rp.setAt || {};
    const later = (k, newer) => (theirStamps[k] || p.setAt[k] ? (theirStamps[k] || "") > (p.setAt[k] || "") : newer);
    // The language too, but only when it was chosen later there (never just because the copy is newer: that flipped a
    // Chinese device to English in 1.18), and not in the middle of a round on this device (it follows after).
    const playing = p === profile && game && !game.over;
    const langWaits = (theirStamps.lang || "") > (p.setAt.lang || "") && theirLang !== (p.lang || "en");
    if (langWaits && !playing) { stashLang(p); restoreLang(p, theirLang); }
    const cur = p.lang || "en";
    // The cloud copy holds its device's language at the top and the others in byLang. Each language's part is merged
    // into the same language here: this device's current one at the top, the others in p.byLang.
    const parts = { ...(rp.byLang || {}) };
    if (Object.keys(rp).length) parts[theirLang] = Object.fromEntries(LANG_KEYS.filter((k) => k !== "sessions" && k in rp).map((k) => [k, rp[k]]));
    for (const [L, b] of Object.entries(parts)) {
      if (!b) continue;
      const mine = L === cur ? p : (p.byLang[L] || (p.byLang[L] = { ...FRESH(), voice: DEFAULT_VOICE[L] }));
      for (const k of SYNC_MAX) mine[k] = Math.max(mine[k] || 0, b[k] || 0);
      if (newer) for (const k of ["tricky", "streak", "beeToday"]) if (k in b) mine[k] = b[k];
      if ("voice" in b && later("voice." + L, newer)) mine.voice = b.voice; // a voice chosen later on another device
      mine.seen = mine.seen || {}; mine.learned = mine.learned || {}; mine.practised = mine.practised || {};
      for (const [k, n] of Object.entries(b.seen || {})) mine.seen[k] = Math.max(mine.seen[k] || 0, n);
      for (const [w, d] of Object.entries(b.learned || {})) if (!(mine.learned[w] >= d)) mine.learned[w] = d;
      for (const day of Object.keys(b.practised || {})) {
        const d = practisedOn(mine, day);
        for (const [w, n] of Object.entries(practisedOn(b, day))) d[w] = Math.max(d[w] || 0, n);
        mine.practised[day] = d;
      }
    }
    for (const k of SYNC_SHARED) if (k in rp && later(k, newer)) p[k] = rp[k];
    // While a round holds the switch, the language's time is not taken here, and syncNow skips the profile write
    // for that sync, so the cloud keeps the other device's choice and the first sync after the round makes it (R84.1).
    for (const [k, at] of Object.entries(theirStamps)) if (at > (p.setAt[k] || "") && !(k === "lang" && langWaits && playing)) p.setAt[k] = at;
    if (newer) p.updated = r.updated;
    const held = langWaits && playing; // the switch waits for this round to end (see syncNow)
    // Sessions go under their own language (one saved before 2026-11-04 has none: English).
    const lists = { [cur]: p.sessions };
    for (const [L, b] of Object.entries(p.byLang)) lists[L] = b.sessions || [];
    const known = new Set(allSessions(p).map((x) => x.date));
    for (const x of sessions) {
      if (!x || !x.date || known.has(x.date)) continue;
      const L = isChinese(x) ? "zh" : x.lang || "en";
      if (!lists[L]) { p.byLang[L] = { ...FRESH(), voice: DEFAULT_VOICE[L] }; lists[L] = p.byLang[L].sessions; }
      lists[L].push(x);
      known.add(x.date);
    }
    const tidy = (l) => l.filter((x) => !p.resetAt || x.date >= p.resetAt).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-500);
    p.sessions = tidy(lists[cur]);
    for (const [L, b] of Object.entries(p.byLang)) b.sessions = tidy(lists[L]);
    return held;
  }
  let syncing = null, syncAgain = false, syncTimer = 0;
  // A change to a Google user: mark it newer and send it a few seconds later (several changes go together).
  onSave = () => {
    if (!chosen || !profile.google) return;
    profile.updated = new Date().toISOString();
    saveLocal();
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 4000);
  };
  // card: the stats card (Welcome back, no one chosen yet) syncs the user it shows, for See where you rank.
  function syncNow(card = false) {
    clearTimeout(syncTimer);
    if ((!chosen && !card) || !profile.google || !cloudOn() || erasing === profile) return Promise.resolve(); // nothing goes up while it is being deleted
    if (syncing) { syncAgain = true; return syncing; }
    const p = profile, cs = p.cloud || (p.cloud = {});
    cs.state = "busy";
    showSync();
    syncing = (async () => {
      const c = await userCloud(p.google.uid), { fs } = c;
      if (!c.auth.currentUser || c.auth.currentUser.uid !== p.google.uid) { cs.state = "out"; return; }
      const ref = fs.doc(c.db, CLOUD, p.google.uid), col = fs.collection(ref, "sessions");
      untagged(p); // tagged before they go up, so every device files them under English
      const sentTo = cs.sentTo || "", mine = allSessions(p).filter((x) => x.date > sentTo); // made here since the last sync, any language
      const r = (await fs.getDoc(ref)).data() || null;
      const got = await fs.getDocs(fs.query(col, fs.where("up", ">", fs.Timestamp.fromMillis(cs.pulled || 0))));
      let pulled = cs.pulled || 0;
      const theirs = got.docs.map((d) => { const x = d.data(); pulled = Math.max(pulled, x.up ? x.up.toMillis() : 0); delete x.up; return x; });
      const lang = p.lang;
      // A language switch held for a round (Hermes R84.1): the profile isn't written this time, or this device's copy
      // would erase the other device's choice from the cloud before the next sync can follow it.
      const held = mergeProfile(p, r, theirs);
      // Up: this device's new sessions, then the profile; a reset made here also clears the older sessions there.
      const writes = mine.filter((x) => !p.resetAt || x.date >= p.resetAt).map((x) => (b) => b.set(fs.doc(col, x.date), { ...x, up: fs.serverTimestamp() }));
      if (p.resetAt && (!r || (r.resetAt || "") < p.resetAt)) {
        for (const d of (await fs.getDocs(fs.query(col, fs.where("date", "<", p.resetAt)))).docs) writes.push((b) => b.delete(d.ref));
      }
      if (!held) writes.push((b) => b.set(ref, { p: pickShared(p), updated: p.updated || "", resetAt: p.resetAt || "" }));
      for (let i = 0; i < writes.length; i += 400) {
        const b = fs.writeBatch(c.db);
        for (const w of writes.slice(i, i + 400)) w(b);
        await b.commit();
      }
      cs.sentTo = allSessions(p).reduce((m, x) => (x.date > m ? x.date : m), sentTo);
      cs.pulled = pulled;
      cs.at = new Date().toISOString();
      cs.state = "ok";
      if (p === profile) refreshAfterSync(lang !== p.lang);
    })().catch(() => { cs.state = navigator.onLine ? "error" : "offline"; }).finally(() => {
      syncing = null;
      saveLocal();
      showSync();
      if (syncAgain) { syncAgain = false; syncNow(); }
    });
    return syncing;
  }
  // What's on screen follows the merged progress (never in the middle of a game).
  function refreshAfterSync(langChanged) {
    seenTick = Math.max(0, ...Object.values(profile.seen));
    if (langChanged) { shownLang = store.lang = profile.lang; applyLang(); }
    if (!$("#home").hidden) renderHome();
    if (!$("#welcome").hidden && !$("#intro-back").hidden) fillBack(profile);
    if (!sheet.hidden) syncSheet();
  }
  // Leaving the page (or the iPad going to sleep) sends a waiting change now; coming back fetches the others'.
  document.addEventListener("visibilitychange", () => syncNow());
  window.addEventListener("online", () => syncNow());

  // Settings for a Google user: how the sync is going, and Log out. A typed-name user gets Remove account in its
  // place (user's request, 2026-11-01).
  function showSync() {
    const g = chosen && profile.google && cloudOn();
    $("#syncRow").hidden = !g;
    $("#logoutBtn").hidden = !chosen;
    $("#logoutBtn").textContent = profile.google ? t("tz.common.logout.button.text") : t("tz.account.removeaccount.text");
    $("#eraseBtn").hidden = !g || !$("#eraseConfirm").hidden;
    if (!g) return;
    const cs = profile.cloud || {}, email = profile.google.email, acct = acctOf(profile.google);
    const at = cs.at ? new Date(cs.at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : "";
    $("#syncNote").textContent = {
      busy: t("tz.account.syncingacct.text", { acct: acct }),
      out: tx(`Not syncing: sign in with ${acct} as ${email} again.`, `Synkroniserer ikke: log ind med ${acct} som ${email} igen.`),
      offline: t("tz.account.offlineprogresskept.text"),
      error: t("tz.account.couldntsync.text"),
    }[cs.state] || (at ? tx(`Synced with ${acct} (${email}) at ${at}.`, `Synkroniseret med ${acct} (${email}) kl. ${at}.`)
      : tx(`Signed in with ${acct} (${email}).`, `Logget ind med ${acct} (${email}).`));
    $("#syncSignIn").hidden = cs.state !== "out";
    byAcct($("#syncSignIn"), acct === "Apple");
    byAcct($("#eraseBtn"), acct === "Apple");
  }
  async function syncSignIn(back) {
    if (signing) return;
    const run = signingOn($("#syncSignIn"), acctOf(profile.google));
    try {
      const u = await inTime(back || (profile.google.provider === "apple" ? signInApple("sync") : signInGoogle("sync")),
        back ? SIGN_AFTER_MS : SIGN_WINDOW_MS);
      if (u.uid !== profile.google.uid) {
        if (!signingOff(run)) return;
        const a = acctOf(profile.google);
        $("#syncNote").textContent = tx(`That's a different ${a} account (${u.email}). Sign in as ${profile.google.email}.`,
          `Det er en anden ${a}-konto (${u.email}). Log ind som ${profile.google.email}.`);
        return;
      }
      await inTime(keepSignIn(u), SIGN_AFTER_MS);
      if (!signingOff(run)) return;
    } catch (e) {
      if (!signingOff(run)) return;
      const m = signInError(e);
      if (m) $("#syncNote").textContent = m;
      return;
    }
    await syncNow();
  }
  $("#syncSignIn").addEventListener("click", () => (profile.google && profile.google.provider === "apple" ? askApple(() => syncSignIn()) : askGoogle(() => syncSignIn())));
  // ---------- Sharing: words tested this week, among everyone who shares ----------
  // User's requests, 2026-11-03. After a Spelling Bee a Google user who hasn't decided is asked "Would you like to
  // share and view your result?" (Yes / No / Don't remind me again); Settings has a Yes/No toggle; a user who
  // shares gets "See where you rank" on every Spelling Bee result. Only Google users can share (the board needs a
  // signed-in account). The board holds one document per account in BOARD: a masked name (masked on the device, so
  // the full name never leaves it), words tested per day for the last 7 days, and when it was written. Everyone is
  // compared on words tested in the last 7 days, across all years.
  const BOARD = "typingZen.board-test"; // the test build uses its own (deploy_test.py)
  // Others see a name like "Lu*****g": a few first letters and the last one, the rest as stars; short names too.
  const maskName = (name) => {
    const c = [...(name || "").trim()], n = c.length;
    if (n <= 1) return "*";
    if (n === 2) return c[0] + "*";
    if (n <= 4) return c[0] + "*".repeat(n - 2) + c[n - 1];
    const keep = n >= 7 ? 2 : 1;
    return c.slice(0, keep).join("") + "*".repeat(n - keep - 1) + c[n - 1];
  };
  // The last 7 local days as "YYYY-MM-DD", today last.
  const weekKeys = () => Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - (6 - i));
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-") + "|" + d.toDateString();
  });
  // ---------- The board on the Worker (user's request, 2026-11-13: every user can share, Google or not) ----------
  // worker/src/index.js on Cloudflare keeps one row per sharer: id, masked name, words per day for the last 7 days.
  // id "g:<Google uid>" for a Google user, "l:<install id>:<local id>" for a typed-name user (typingZen.install is
  // made once per browser; profile.localId once per user, so two typed users here are two rows and a rename isn't a
  // new one). Each row has a key (profile.boardKey, made on this device before its first write; a Google user's
  // travels in their private Firestore profile, so all their devices can write it). The test build writes
  // site "test", never the live board. Firestore's typingZen.board is no longer read: a Google sharer's device
  // moves its old row across on its next write (higher count per day wins) and deletes it there.
  const BOARD_API = "https://typing-zen-board.trix69.workers.dev";
  const BOARD_SITE = "test"; // test build only // the test build: "test" (deploy_test.py)
  const INSTALL_KEY = "typingZen.install-test";
  const boardOn = () => window.top === window; // not inside the claude.ai copy
  const canShare = () => !!(chosen && boardOn());
  const RND = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";
  const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => RND[b & 63]).join("");
  const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
  function installId() {
    try {
      let v = localStorage.getItem(INSTALL_KEY);
      if (!/^[A-Za-z0-9_-]{24}$/.test(v || "")) { v = rnd(24); localStorage.setItem(INSTALL_KEY, v); }
      return v;
    } catch { return null; }
  }
  function boardId(u) {
    if (u.google) return "g:" + u.google.uid;
    if (!/^[A-Za-z0-9_-]{12}$/.test(u.localId || "")) u.localId = rnd(12);
    const i = installId();
    return i ? `l:${i}:${u.localId}` : null;
  }
  async function rowHash(id) {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  }
  // One request to the Worker; null when it can't be reached (offline, or down), never a hang over 10 s.
  async function boardCall(path, opts = {}) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(BOARD_API + path, { ...opts, cache: "no-store", signal: ctl.signal });
      const body = await r.json().catch(() => ({}));
      return { status: r.status, body };
    } catch { return null; } finally { clearTimeout(timer); }
  }
  // Waits for p, but never longer than ms (Firestore on an iPhone can leave a read or commit hanging: user's report,
  // 2026-11-13, the board stuck on "Loading this week's ranking…").
  const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
  const boardRows = async () => { const r = await boardCall(`/board?site=${BOARD_SITE}`); return r && r.status === 200 && Array.isArray(r.body.rows) ? r.body.rows : null; };
  // The board counts the words tested in every language together (user's request, 2026-11-04).
  function myWeek(u) {
    const totals = dayTotals({ ...u, sessions: allSessions(u) }), days = {};
    for (const k of weekKeys()) { const [iso, ds] = k.split("|"); if (totals[ds] && totals[ds].words) days[iso] = totals[ds].words; }
    return days;
  }
  // Puts this user's week on the board (or takes it off). The entry is this user's words over every device, so a Google
  // user is synced first (user's report, 2026-11-04: 100+ words dropped to 35 after a round on another device); then
  // it is written whatever the sync managed (user's request, 2026-11-12), each day taking the higher of this
  // device's count and the row already there, so it can't go down. Offline or the Worker down: it is kept as
  // pending and sent when the app is back online or opened again (it never holds up results, Home or the board).
  // card: from the stats card (Welcome back), where no one is chosen yet: that user is synced first all the same.
  async function shareWrite(on, u = profile, card = false) {
    if (!boardOn()) return false;
    if (!on) return boardDelete(u);
    if (u !== profile || (!chosen && !card)) return false;
    if (u.google && cloudOn()) {
      // A sync already running when this asked queues another: wait for it too (user's report, 2026-11-12: Stella),
      // but never more than 6 s: the row is written with what this device has (and the Worker keeps the higher days).
      await within((async () => { await syncNow(!chosen); while (syncing) await syncing.catch(() => {}); })(), 6000);
    }
    return boardWrite(u);
  }
  async function boardWrite(u, again = true) {
    const id = boardId(u);
    if (!id) return false;
    if (!/^[0-9a-f]{40}$/.test(u.boardKey || "")) { u.boardKey = hex(20); if (u === profile) stamp("boardKey"); }
    u.boardPending = true;
    saveLocal();
    const days = myWeek(u), week = new Set(weekKeys().map((k) => k.split("|")[0]));
    const more = (there) => { for (const [d, n] of Object.entries(there || {})) if (week.has(d) && Number(n) > (days[d] || 0)) days[d] = Number(n); };
    const rows = await boardRows();
    if (!rows) return false; // can't be reached: still pending
    const h = await rowHash(id);
    more((rows.find((r) => r.h === h) || {}).days);
    // A Google sharer's row from before the Worker (Firestore typingZen.board): counted in, then deleted there.
    let old = null;
    if (u.google && cloudOn()) {
      await within((async () => {
        const c = await userCloud(u.google.uid);
        if (c.auth.currentUser && c.auth.currentUser.uid === u.google.uid) {
          const ref = c.fs.doc(c.db, BOARD, u.google.uid), snap = await c.fs.getDoc(ref);
          if (snap.exists()) { more((snap.data() || {}).days); old = { c, ref }; }
        }
      })(), 4000); // not reachable now (or too slow): tried again next time
    }
    for (const d of Object.keys(days)) days[d] = Math.min(days[d], 500); // the Worker's cap per day (Hermes R91.1), after merging
    const post = (token) => boardCall("/board", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ site: BOARD_SITE, id, name: maskName(u.name), days, key: u.boardKey, ...(token ? { token } : {}) }) });
    let r = await post();
    if (!r) return false;
    // Refused: another device of this account made the row with its own key (each made one before the sync met; Luke's
    // row was stuck so from 2026-11-13 to 2026-12-05). The account's sign-in proves the row is ours: the Worker then
    // takes this device's key, and the sync carries it to the account's other devices.
    if (r.status === 403 && u.google) {
      const token = await accountToken(u);
      if (token) {
        r = await post(token);
        if (!r) return false;
        if (r.status === 200 && u === profile) stamp("boardKey");
      }
    }
    if (r.status === 403 && u.google && again && u === profile) {
      // Another device of this account made the row with its key first: the sync brings that key here.
      await syncNow(!chosen); while (syncing) await syncing.catch(() => {});
      return boardWrite(u, false);
    }
    if (r.status !== 200) return false;
    u.boardPending = false;
    saveLocal();
    if (old) { try { const b = old.c.fs.writeBatch(old.c.db); b.delete(old.ref); await b.commit(); } catch { /* deleted next time */ } }
    return true;
  }
  // Takes a row off the board. If the Worker can't be reached, the request waits in store.boardGone (it survives
  // the user being removed from this device) and is sent later.
  // The signed-in account's Firebase ID token (for the Worker to check a g: row is this account's), or null.
  async function accountToken(u) {
    if (!u.google || !cloudOn()) return null;
    return (await within((async () => {
      const c = await userCloud(u.google.uid), me = c.auth.currentUser;
      return me && me.uid === u.google.uid && typeof me.getIdToken === "function" ? await me.getIdToken() : null;
    })(), 5000)) || null;
  }
  async function boardDelete(u) {
    const id = boardId(u), key = u.boardKey;
    u.boardPending = false;
    if (!id || (!key && !u.google)) return true; // a typed-name user without a key never wrote a row
    if (u.google && cloudOn()) {
      try {
        const c = await userCloud(u.google.uid);
        if (c.auth.currentUser && c.auth.currentUser.uid === u.google.uid) { const b = c.fs.writeBatch(c.db); b.delete(c.fs.doc(c.db, BOARD, u.google.uid)); await b.commit(); }
      } catch { /* the Firestore copy is no longer read */ }
    }
    const token = await accountToken(u); // a row made with another device's key goes too (Delete my data)
    const r = await boardCall(`/board/${encodeURIComponent(id)}?site=${BOARD_SITE}`, { method: "DELETE", headers: { "X-Board-Key": key || "", ...(token ? { "X-Board-Token": token } : {}) } });
    if (r && r.status === 200) return true;
    // Retried with the key and, for an account, a fresh token (a row another device made needs it: Hermes R96.1).
    store.boardGone = [...(store.boardGone || []).filter((x) => x.id !== id), { id, key: key || null, uid: (u.google && u.google.uid) || null, at: Date.now() }];
    saveLocal();
    return false;
  }
  // Anything still waiting: deletes first, then this user's week. On start-up, coming back online or to the app.
  async function boardRetry() {
    if (!boardOn()) return;
    for (const g of [...(store.boardGone || [])]) {
      const tok = g.uid ? await accountToken({ google: { uid: g.uid } }).catch(() => null) : null;
      if (!g.key && !tok && Date.now() - (g.at || 0) < 30 * 864e5) continue; // waits for the account to be signed in here
      const r = (g.key || tok) && await boardCall(`/board/${encodeURIComponent(g.id)}?site=${BOARD_SITE}`, { method: "DELETE", headers: { "X-Board-Key": g.key || "", ...(tok ? { "X-Board-Token": tok } : {}) } });
      // 200: gone. 403 with the token, or with only a key: not ours any more. After 30 days with nothing to prove it: given up.
      if (!r ? !g.key && !tok : r.status === 200 || r.status === 403) { store.boardGone = store.boardGone.filter((x) => x.id !== g.id); saveLocal(); }
    }
    if (chosen && profile.share === true && profile.boardPending) shareWrite(true);
  }
  // ---------- Launch counts (Trix, 2026-11-13; in the privacy policy) ----------
  // One POST /hit per launch while online, only once the privacy policy is accepted, and again on coming back after 6
  // hours away (a home-screen app is often resumed, not reopened): this browser's random id, browser or home-screen
  // app, the version, and whether the device has a Google user, only typed names, or no user yet. Nothing offline,
  // nothing in the claude.ai copy, never retried; a failed count is simply lost.
  let hitAt = 0;
  function countLaunch() {
    if (!boardOn() || navigator.onLine === false || document.hidden || !ppAccepted()) return;
    const id = installId();
    if (!id) return;
    hitAt = Date.now();
    const all = users(), who = all.some((u) => u.google) ? "google" : all.length ? "typed" : "none";
    // Plain text (the Worker parses it as JSON either way): a "simple" request needs no CORS preflight round trip.
    boardCall("/hit", { method: "POST", headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ site: BOARD_SITE, id, c: IOS_APP ? "ios" : homeApp() ? "pwa" : "web", v: $("#appVersion").textContent.trim(), u: who }) });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && hitAt && Date.now() - hitAt > 6 * 3600e3) countLaunch(); });
  window.addEventListener("online", () => boardRetry());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) boardRetry(); });
  setTimeout(boardRetry, 2500);
  // When the question is asked (user's request, 2026-11-13): at word milestones of Spelling Bee words finished, all
  // sessions together (every level, day and language): 10, 50, 100, then each doubling (200, 400, 800, 1600 …),
  // once each, only while the user hasn't said Yes, and never after a No in Settings (profile.share === false) or the
  // old "Don't remind me again" (shareAsk false). profile.shareAt is the highest milestone already asked; a round
  // that passes two asks once, for the higher. Only on the Spelling Bee results or on Home, never in a round.
  const milestoneOf = (total) => { let m = 0, next = 10; while (total >= next) { m = next; next = next === 10 ? 50 : next === 50 ? 100 : next * 2; } return m; };
  const beeTotal = (u) => allSessions(u).filter((x) => x && x.game === "spell").reduce((n, x) => n + (x.firstTry || 0) + (x.struggled || 0), 0);
  function shareDue() {
    if (!canShare() || profile.share === true || profile.share === false || profile.shareAsk === false) return 0;
    const m = milestoneOf(beeTotal(profile));
    return m > (profile.shareAt || 0) ? m : 0;
  }
  const shareSheet = $("#shareSheet"), boardSheet = $("#boardSheet");
  // The question waits 0.6 s after the results; leaving the results screen first cancels it (Hermes R73.1), so it
  // can never open over the next round or Home.
  // (var and a function declaration: show() and start() call it, and show() runs before this line at start-up.)
  var askTimer = 0;
  function cancelAsk() { clearTimeout(askTimer); askTimer = 0; }
  // Both sheets are modal to the keyboard, like Settings (Hermes R73.2): Esc closes, Tab stays inside.
  const trapFor = (sheetEl, close) => (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key !== "Tab") return;
    const items = [...sheetEl.querySelectorAll("button, a[href]")].filter((b) => !b.hidden && !b.disabled && b.offsetParent);
    const first = items[0], last = items[items.length - 1];
    if (!first) { e.preventDefault(); const card = sheetEl.querySelector(".sheet-card"); if (card) card.focus(); return; } // nothing to move to yet (the board's Done counting down): stay on the card
    if (!sheetEl.contains(document.activeElement)) { e.preventDefault(); return first.focus(); }
    if (e.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  const onShareKey = trapFor(shareSheet, () => closeShare()), onBoardKey = trapFor(boardSheet, () => closeBoard());
  function askShare() {
    askTimer = 0;
    const m = shareDue();
    // Only over the Spelling Bee results or Home, with no round running and nothing else open.
    if (!m || (game && !game.over) || ($("#results").hidden && $("#home").hidden) || [...document.querySelectorAll(".sheet")].some((el) => !el.hidden)) return;
    profile.shareAt = m;
    profile.askNext = false;
    stamp("shareAt");
    save();
    // This week's words, then the question (user's wording, 2026-11-13), then this user's own name masked as the board
    // will show it (never a made-up one).
    const n = Object.values(myWeek(profile)).reduce((a, b) => a + b, 0), mask = `<b>${escapeHtml(maskName(profile.name))}</b>`;
    $("#shareTitle").textContent = n > 0 ? t(n === 1 ? "tz.board.practisedone.title.text" : "tz.board.practised.title.text", { n })
      : t("tz.board.compare.title.text");
    $("#shareAbout").innerHTML = t("tz.board.wouldlikeshare.text", { mask: mask });
    $("#shareYes").textContent = t("tz.common.yesshare.button.text");
    $("#shareNo").textContent = t("tz.common.no.button.text");
    shareOpener = document.activeElement;
    shareSheet.hidden = false;
    document.addEventListener("keydown", onShareKey, true);
    $("#shareYes").focus();
  }
  let shareOpener = null;
  function closeShare() {
    shareSheet.hidden = true;
    document.removeEventListener("keydown", onShareKey, true);
    const back = !$("#results").hidden ? $("#againBtn") : shareOpener && shareOpener.isConnected && shareOpener.offsetParent ? shareOpener : null;
    if (back) back.focus();
  }
  // Ask if a milestone is due, 0.6 s from now (cancelled if a round starts or the screen changes first).
  function maybeAsk() { cancelAsk(); if (shareDue()) askTimer = setTimeout(askShare, 600); }
  $("#shareYes").addEventListener("click", async () => {
    profile.share = true;
    stamp("share");
    save();
    closeShare();
    $("#boardBtn").hidden = $("#results").hidden;
    await openBoard();
  });
  $("#shareNo").addEventListener("click", () => closeShare()); // nothing sent; asked again at the next milestone
  // After a Spelling Bee: share this week's count if the user shares, else ask (unless told not to).
  function afterBee(done) {
    cancelAsk();
    $("#boardBtn").hidden = !(canShare() && profile.share === true);
    if (!canShare()) return;
    if (profile.share === true) shareWrite(true);
    // Asked only after a Bee with words done, and only at a milestone (shareDue). askNext remembers it until it has
    // been shown, so leaving the results too quickly brings it on Home instead (and only then: Home never asks by itself).
    else if (done && shareDue()) { profile.askNext = true; saveLocal(); maybeAsk(); }
  }
  // The board: the top three on stairs (1 in the middle and highest, 2 on the left, 3 on the right), then a list
  // of 4 and 5, and the users just above and below this one, with "…" for anyone skipped. Others' names are
  // masked; this user's own name is shown.
  // u: the user whose rank it shows (the stats card passes the user it shows, who may not be chosen yet).
  // Done can't close the board for its first 2 s, counting down "Done (2)", "Done (1)" (user's request, 2026-11-12:
  // the ranking takes a second or two to load, and it was often closed before it showed). Esc and a click outside
  // wait too. If the board can't load, Done is free at once.
  const BOARD_HOLD = 2;
  let boardHold = 0, boardTick = 0;
  function holdBoard(left) {
    clearTimeout(boardTick);
    boardHold = left;
    const done = $("#boardDone");
    done.disabled = left > 0;
    done.textContent = left > 0 ? `${t("tz.common.done.button.text")} (${left})` : t("tz.common.done.button.text");
    if (left > 0) boardTick = setTimeout(() => holdBoard(left - 1), 1000);
    else if (!boardSheet.hidden) done.focus();
  }
  async function openBoard(u = profile) {
    boardOpener = document.activeElement;
    boardSheet.hidden = false;
    document.addEventListener("keydown", onBoardKey, true);
    $("#boardCard").focus();
    holdBoard(BOARD_HOLD);
    const body = $("#boardBody");
    body.innerHTML = `<p class="note board-loading" role="status"><span class="spinner" aria-hidden="true"></span>${t("tz.board.loadingweeks.text")}</p>`;
    await within(shareWrite(true, u, true), 12000); // the ranking is shown even if the write is stuck
    let rows;
    try {
      const got = await boardRows();
      if (!got) throw new Error("board"); // a dead Worker says so: never an empty board pretending nobody plays
      const keys = weekKeys().map((k) => k.split("|")[0]);
      rows = got.map((x) => ({ id: String(x.h || ""), name: String(x.name || "*"), words: keys.reduce((n, k) => n + (Number((x.days || {})[k]) || 0), 0) }));
    } catch {
      body.innerHTML = `<p class="note">${navigator.onLine ? t("tz.board.couldntload.text")
        : t("tz.board.reofflineboard.text")}</p>`;
      holdBoard(0); // nothing to wait for
      return;
    }
    const myId = boardId(u), me = myId ? await rowHash(myId) : "";
    if (!rows.some((r) => r.id === me)) rows.push({ id: me, name: maskName(u.name), words: Object.values(myWeek(u)).reduce((a, b) => a + b, 0) });
    rows = rows.filter((r) => r.words > 0 || r.id === me).sort((a, b) => b.words - a.words || a.name.localeCompare(b.name));
    const at = rows.findIndex((r) => r.id === me);
    const label = (r) => (r.id === me ? escapeHtml(u.name) : escapeHtml(r.name));
    const wordsOf = (n) => t(n === 1 ? "tz.board.wordone.text" : "tz.board.words.text", { n });
    const spot = (i, cls, medal) => (rows[i] ? `<div class="spot ${cls}${rows[i].id === me ? " me" : ""}"><span class="medal">${medal}</span>` +
      `<span class="who">${label(rows[i])}</span><span class="n">${wordsOf(rows[i].words)}</span><div class="stair">${i + 1}</div></div>` : `<div class="spot ${cls}"></div>`);
    const shown = [...new Set([3, 4, at - 1, at, at + 1])].filter((i) => i >= 3 && i < rows.length).sort((a, b) => a - b);
    let list = "", last = 2;
    for (const i of shown) {
      if (i > last + 1) list += `<li class="gap" aria-hidden="true">…</li>`;
      list += `<li class="${rows[i].id === me ? "me" : ""}"><span class="r">#${i + 1}</span><span>${label(rows[i])}${rows[i].id === me ? ` (${t("tz.board.you.text")})` : ""}</span><span class="w">${wordsOf(rows[i].words)}</span></li>`;
      last = i;
    }
    if (rows.length - 1 > last) list += `<li class="gap" aria-hidden="true">…</li>`;
    body.innerHTML = `<p class="note">${tx(`You're #${at + 1} of ${rows.length}.`, `Du er nr. ${at + 1} af ${rows.length}.`)}</p>` +
      `<div class="podium">${spot(1, "p2", "🥈")}${spot(0, "p1", "🥇")}${spot(2, "p3", "🥉")}</div>` + (list ? `<ol class="board-list">${list}</ol>` : "");
  }
  function closeBoard() {
    if (boardHold > 0) return; // still counting down
    boardSheet.hidden = true;
    document.removeEventListener("keydown", onBoardKey, true);
    const back = boardOpener && !boardOpener.hidden && boardOpener.isConnected ? boardOpener : ($("#boardBtn").hidden ? $("#againBtn") : $("#boardBtn"));
    back.focus();
  }
  let boardOpener = null;
  $("#boardBtn").addEventListener("click", () => openBoard());
  // The stats card (Welcome back, View stats) has the same button for a user who shares (user's request, 2026-11-04).
  $("#rankBtn").addEventListener("click", () => { const u = store.users[store.current]; if (u) openBoard(u); });
  $("#boardDone").addEventListener("click", closeBoard);
  boardSheet.addEventListener("click", (e) => { if (e.target === boardSheet) closeBoard(); });
  // Settings: Share my results, Yes or No. Only a Google user can share; No takes this user off the board.
  function showShare() {
    const g = chosen && boardOn();
    for (const b of $("#segShare").children) {
      b.disabled = !g;
      b.setAttribute("aria-checked", String(!!g && (b.dataset.share === "yes") === (profile.share === true)));
    }
    $("#shareNote").textContent = !g ? ""
      : profile.share === true ? t("tz.board.wordstestedweek.text", { mask: maskName(profile.name) }) : "";
  }
  $("#segShare").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const on = b.dataset.share === "yes";
    profile.share = on; // false: a clear No, so no milestone asks again
    stamp("share");
    save();
    showShare();
    await shareWrite(on);
  });

  // Log out warns first: this user and their history leave this device (they stay with the Google account and
  // come back on signing in again). Anything not yet synced is sent first; if that fails, it says it will be lost.
  const unsynced = () => { const cs = profile.cloud || {}; return (profile.updated || "") > (cs.at || "") || profile.sessions.some((x) => x.date > (cs.sentTo || "")); };
  // Log out (a Google user) only asks to be sure: the progress stays with the Google account (user's request,
  // 2026-11-01). Remove account (a typed name) warns: its progress lives only on this device and goes with it, so
  // it asks twice, as Clear history does (Hermes R61.2, user's "Yes", 2026-11-01). step: 0 closed, 1, 2.
  function showLogout(step) {
    $("#logoutConfirm").hidden = !step;
    $("#logoutYes").dataset.step = step || 0;
    if (!step) return;
    const n = profile.name;
    if (profile.google) {
      $("#logoutAsk").textContent = t("tz.account.logoutask.text", { name: n, owner: owner(n) }) +
        (unsynced() ? " " + t("tz.account.someprogressfrom.text") : "");
      $("#logoutYes").textContent = t("tz.common.logout.button.text");
    } else if (step === 2) {
      $("#logoutAsk").textContent = t("tz.common.aresure.text");
      $("#logoutYes").textContent = t("tz.account.yesremovename.text", { n: n });
    } else {
      $("#logoutAsk").textContent = t("tz.account.removeask.text", { name: n, owner: owner(n) });
      $("#logoutYes").textContent = t("tz.account.yesremove.text");
    }
    $("#logoutYes").focus();
  }
  $("#logoutBtn").addEventListener("click", () => { showClear(0); showLogout(1); });
  $("#logoutNo").addEventListener("click", () => { showLogout(0); $("#logoutBtn").focus(); });
  $("#logoutYes").addEventListener("click", async () => {
    const p = profile;
    if (!p.google && $("#logoutYes").dataset.step === "1") return showLogout(2); // a typed name is asked twice
    $("#logoutYes").disabled = true;
    if (p.google && cloudOn()) {
      await Promise.race([syncNow(), new Promise((r) => setTimeout(r, 8000))]);
      try {
        const c = await Promise.race([userCloud(p.google.uid), new Promise((r) => setTimeout(r, 3000))]);
        if (c && c.auth.currentUser && c.auth.currentUser.uid === p.google.uid) await c.au.signOut(c.auth); // only this user
      } catch { /* offline: the account is forgotten here anyway */ }
    }
    $("#logoutYes").disabled = false;
    if (!p.google && p.boardKey) boardDelete(p); // a typed-name user removed: their board row goes too (queued if offline)
    delete store.users[p.id];
    chosen = false;
    store.current = users()[0] ? users()[0].id : null;
    profile = store.users[store.current] || DEFAULTS();
    saveLocal();
    sheet.hidden = true;
    document.removeEventListener("keydown", onSheetKey);
    showWelcome();
  });

  // Delete my data from Google (user's request, 2026-11-12, for the privacy policy): everything Typing Zen keeps for
  // this account on Google's servers goes: the progress record, every Spelling Bee round and the ranking entry.
  // Then Google's sign-in record for Typing Zen is deleted too when Google allows it (it can ask for a recent
  // sign-in first: then the user is told to e-mail), and the user leaves this device as with Log out.
  // Asked twice, like Clear history. step: 0 closed, 1, 2, 3 = the outcome (OK takes the user off the device).
  let erasing = null;
  function showErase(step, outcome) {
    $("#eraseConfirm").hidden = !step;
    $("#eraseBtn").hidden = !!step || !(chosen && profile.google && cloudOn());
    $("#eraseYes").dataset.step = step || 0;
    $("#eraseNo").hidden = step === 3;
    if (!step) return;
    const n = profile.name;
    $("#eraseAsk").textContent = step === 3 ? outcome : step === 2 ? t("tz.common.aresure.text")
      : t("tz.account.eraseask.text", { name: n, owner: owner(n) });
    $("#eraseYes").textContent = step === 3 ? "OK" : step === 2 ? t("tz.account.yesdeleteowner.text", { owner: owner(n) }) : t("tz.account.yesdelete.text");
    $("#eraseYes").focus();
  }
  // The last step, after the outcome: the user leaves this device and syncing is no longer held. Run by OK, and by
  // closing Settings any other way (Done, Esc, a click outside: Hermes R88.1).
  function leaveErased(p) {
    erasing = null;
    showErase(0);
    delete store.users[p.id];
    chosen = false;
    store.current = users()[0] ? users()[0].id : null;
    profile = store.users[store.current] || DEFAULTS();
    saveLocal();
    sheet.hidden = true;
    document.removeEventListener("keydown", onSheetKey);
    showWelcome();
  }
    async function eraseCloud(p) {
    erasing = p;
    if (syncing) await within(syncing, 8000); // a stuck sync must not hold deletion, as Log out (Hermes R93.1)
    const c = await userCloud(p.google.uid), { fs, au } = c;
    if (!c.auth.currentUser || c.auth.currentUser.uid !== p.google.uid) throw Object.assign(new Error("out"), { code: "out" });
    const ref = fs.doc(c.db, CLOUD, p.google.uid);
    const refs = (await fs.getDocs(fs.collection(ref, "sessions"))).docs.map((d) => d.ref);
    refs.push(fs.doc(c.db, BOARD, p.google.uid), ref);
    await boardDelete(p); // the row on the Worker too, even one another device made (the account's token proves it) (kept in store.boardGone and retried if it can't be reached)
    for (let i = 0; i < refs.length; i += 400) {
      const b = fs.writeBatch(c.db);
      for (const r of refs.slice(i, i + 400)) b.delete(r);
      await b.commit();
    }
    try { await au.deleteUser(c.auth.currentUser); return true; } catch {
      try { await au.signOut(c.auth); } catch { /* signed out anyway when the user leaves this device */ }
      return false;
    }
  }
  $("#eraseBtn").addEventListener("click", () => { showClear(0); showLogout(0); showErase(1); });
  $("#eraseNo").addEventListener("click", () => { showErase(0); $("#eraseBtn").focus(); });
  $("#eraseYes").addEventListener("click", async () => {
    const step = $("#eraseYes").dataset.step, p = profile;
    if (step === "1") return showErase(2);
    if (step === "3") return leaveErased(p);
    $("#eraseYes").disabled = true;
    try {
      const apple = p.google.provider === "apple";
      const revoked = apple && IOS_APP ? await appleRevoke(p) : null;
      const all = await eraseCloud(p);
      // Apple's own record of Typing Zen: cancelled from the app; otherwise, where to stop it.
      const appleNote = !apple ? "" : revoked ? t("tz.account.applecancelled.note")
        : IOS_APP ? t("tz.account.stopappleapp.note")
        : t("tz.account.stopappleweb.note");
      if (sheet.hidden) return leaveErased(p); // Settings was closed while it ran: finish now
      $("#syncNote").textContent = t("tz.account.deletedfromgoogle.text"); // not "Synced …" (R88.1)
      const a = acctOf(p.google);
      showErase(3, (all ? tx(`${p.name}'s data has been deleted from Google's servers, with the ${a} sign-in for Typing Zen.`, `${owner(p.name)} data er slettet fra Googles servere, med ${a}-login til Typing Zen.`)
        : t("tz.account.erasedprogress.text", { name: p.name, owner: owner(p.name) })) + appleNote);
    } catch (e) {
      erasing = null;
      showErase(0);
      if (e && e.cancel) return; // Apple's sheet closed: nothing deleted, nothing to say
      $("#syncNote").textContent = e && e.code === "apple" ? t("tz.account.couldntconfirm.text")
        : e && e.code === "auth/user-mismatch" ? t("tz.account.thatsdifferent.text", { name: p.name })
        : !navigator.onLine ? t("tz.account.reofflinedeleting.text")
        : e && e.code === "out" ? tx(`Sign in with ${acctOf(p.google)} as ${p.google.email} again first.`, `Log ind med ${acctOf(p.google)} som ${p.google.email} igen først.`)
        : t("tz.account.couldntdelete.text");
    } finally { $("#eraseYes").disabled = false; }
  });

  // The privacy policy row in Settings: the date accepted on this device, and a button that shows the policy.
  function showPpState() {
    let saved = "";
    try { saved = localStorage.getItem(PP_KEY) || ""; } catch { /* storage unavailable */ }
    $("#ppState").textContent = saved ? t("tz.privacy.accepted.text", { saved: saved }) : t("tz.privacy.notaccepted.text");
  }

  // ---------- Language setting ----------
  // Settings > Language: a user's language switches at once and keeps each language's history apart (user's request,
  // 2026-11-04; until then switching cleared it after a warning). With no one chosen, only the start screens change.
  // Danish possessive: "Lukes", but "Klaus'".
  const owner = (n) => (/[sxz]$/i.test(n) ? n + "'" : n + "s");
  // A user's language: this one's history is put away and the other's brought back (or started), nothing is
  // cleared (user's request, 2026-11-04; it used to clear the history after a warning). The year and level stay.
  function switchLang(lang) {
    stashLang(profile);
    restoreLang(profile, lang);
    stamp("lang"); // so the user's other devices follow this choice
    shownLang = store.lang = lang;
    seenTick = Math.max(0, ...Object.values(profile.seen));
    // A sharer's board entry follows: it counts the words of the language now in use.
    if (canShare() && profile.share === true) shareWrite(true);
    save();
    applyLang();
    syncSheet();
    renderHome();
    if (!$("#welcome").hidden) fillBack(profile); // opened from View stats
    $(`#segLang [data-lang="${lang}"]`).focus();
  }
  // From the welcome screen, with no one chosen: only the start screens change, and no history is touched.
  function setScreenLang(lang) {
    shownLang = store.lang = lang;
    save();
    applyLang();
    syncSheet();
    const last = store.users[store.current];
    if (last) fillBack(last);
    fillUsers();
    for (const b of $("#newYear").children) b.setAttribute("aria-checked", String(b.dataset.year === newYear));
    setError("name", "");
    setError("year", "");
    $(`#segLang [data-lang="${lang}"]`).focus();
  }
  $("#segLang").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.dataset.lang === wordLang()) return;
    if (!chosen) return setScreenLang(b.dataset.lang);
    switchLang(b.dataset.lang);
  });

  // index.html's own copy, by key: an element's data-tz names its own text (its first text node with words),
  // data-tz-aria / -title / -ph / -alt its aria-label, title, placeholder and alt. The nodes are taken as they
  // are at load, so text the code writes later is left alone (it comes from t()). Nothing else in the page is
  // translated: its other text has no words (numbers, symbols, emoji) or is the app version.
  const TZ_ATTRS = { aria: "aria-label", title: "title", ph: "placeholder", alt: "alt" };
  const PAGE_KEYS = [];
  (() => {
    for (const el of document.querySelectorAll("[data-tz]")) {
      const n = [...el.childNodes].find((x) => x.nodeType === 3 && x.nodeValue.trim());
      if (n) PAGE_KEYS.push([el, null, "tz", n, el.dataset.tz]);
    }
    for (const [slot, a] of Object.entries(TZ_ATTRS))
      for (const el of document.querySelectorAll(`[data-tz-${slot}]`)) PAGE_KEYS.push([el, a, `tz-${slot}`]);
  })();
  function translatePage() {
    // The key is read from the element each time. Text the code has since replaced is the code's (Continue as
    // <name>), unless the code also gave the element another data-tz (the iPad's Get the app): then the copy goes
    // into the element's first text node with words.
    for (const [el, attr, data, first, was] of PAGE_KEYS) {
      const key = el.getAttribute("data-" + data);
      if (attr) { el.setAttribute(attr, t(key)); continue; }
      let node = first;
      if (first.parentNode !== el) {
        if (key === was) continue;
        node = [...el.childNodes].find((x) => x.nodeType === 3 && x.nodeValue.trim());
        if (!node) { el.textContent = t(key); continue; }
      }
      const v = node.nodeValue, core = v.trim();
      node.nodeValue = v.replace(core, () => t(key));
    }
  }
  // Everything that follows the user's language: run at start and whenever the user or language changes.
  function applyLang() {
    document.documentElement.lang = tx("en-GB", "da"); // Chinese words carry lang="zh-CN" themselves
    translatePage();
    setLayout();
    buildKeyboard();
    refreshKeyboard();
    setBuckets();
    renderChoices();
    showSoundIcon();
    kbdLabel();
  }

  // ---------- Privacy policy (user's request, 2026-11-12) ----------
  // The policy must be accepted before the app is used. Its date is its version: index.html carries it as
  // <html data-pp> (tools/version.py pp stamps it there, in docs/privacy.html and in docs/privacy-version.json),
  // so the check needs no network at all, offline included. Accepting saves the date in typingZen.pp; a later
  // date asks again ("Privacy policy updated"). Declining saves nothing and leaves Accept there: no way round it.
  // The screen covers the page (the rest is inert), with no Escape and no tap outside.
  // #pp=reset in the address ignores the saved acceptance for this visit (for testing; no visible control).
  const PP = document.documentElement.dataset.pp || "";
  const PP_KEY = "typingZen.pp-test";
  const ppSaved = () => { try { return localStorage.getItem(PP_KEY) || ""; } catch { return ""; } };
  let ppIgnoreSaved = false;
  if (location.hash === "#pp=reset") { ppIgnoreSaved = true; history.replaceState(null, "", location.pathname + location.search); }
  const ppAccepted = () => !!PP && !ppIgnoreSaved && ppSaved() === PP;
  const ppSheet = $("#ppSheet");
  let ppInert = [], ppOpener = null;
  function showPolicy() {
    if (!ppSheet.hidden) return;
    const before = ppSaved();
    $("#ppTitle").textContent = before && before !== PP && !ppIgnoreSaved ? t("tz.privacy.updated.title.text") : t("tz.common.privacypolicy.title.text");
    $("#ppDate").textContent = t("tz.privacy.lastupdated.text", { pp: PP });
    $("#ppNeed").hidden = true;
    ppOpener = document.activeElement;
    // Everything else on the page is inert while the policy is open: no focus, no clicks, no typing behind it.
    ppInert = [...document.body.children].filter((el) => el !== ppSheet && !el.inert);
    for (const el of ppInert) el.inert = true;
    ppSheet.hidden = false;
    window.addEventListener("keydown", onPpKey, true);
    $("#ppAccept").focus();
  }
  function closePolicy() {
    ppSheet.hidden = true;
    for (const el of ppInert) el.inert = false;
    ppInert = [];
    window.removeEventListener("keydown", onPpKey, true);
    try { if (ppOpener && ppOpener !== document.body) ppOpener.focus(); } catch { /* it has gone */ }
  }
  // Escape does nothing; Tab stays inside; no key reaches the page behind.
  function onPpKey(e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.key === "Tab") {
      const f = [...ppSheet.querySelectorAll("a[href], button")].filter((el) => !el.hidden && el.offsetParent);
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1) + f.length) % f.length].focus();
      e.stopImmediatePropagation();
      return;
    }
    if (!ppSheet.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  $("#ppAccept").addEventListener("click", () => {
    try { localStorage.setItem(PP_KEY, PP); } catch { /* storage unavailable: asked again next time */ }
    ppIgnoreSaved = false;
    closePolicy();
    if (!hitAt) countLaunch(); // the first launch is counted once the policy is accepted
    if (!sheet.hidden) syncSheet();
  });
  $("#ppDecline").addEventListener("click", () => { $("#ppNeed").hidden = false; $("#ppAccept").focus(); });
  $("#ppOpen").addEventListener("click", showPolicy);
  // The single-file copy has no docs/ beside it (tools/bundle.py points the link at the live site instead).

  applyLang();
  showWelcome();
  const back = cloudOn() && cameBack();
  if (!ppAccepted()) showPolicy();
  setTimeout(countLaunch, 2000);
  if (back && back.why === "sync") syncSignIn(back.user);
  else if (back) { // the button it came from shows that it is signing in: Who's typing when there are users
    if (users().length) showPanel("switch");
    googleStart($(users().length ? (back.apple ? "#appleSwitch" : "#googleSwitch") : (back.apple ? "#appleNew" : "#googleNew")), back.user);
  }
})();
