(function () {
  "use strict";

  // ---------------- persisted state ----------------
  const store = {
    get notes() { return JSON.parse(localStorage.getItem('ev_notes') || '[]'); },
    set notes(v) { localStorage.setItem('ev_notes', JSON.stringify(v)); },
    get userName() { return localStorage.getItem('ev_username') || ''; },
    set userName(v) { localStorage.setItem('ev_username', v || ''); },
    get voiceURI() { return localStorage.getItem('ev_voice') || ''; },
    set voiceURI(v) { localStorage.setItem('ev_voice', v || ''); },
    get premium() { return localStorage.getItem('ev_premium') === '1'; },
    set premium(v) { localStorage.setItem('ev_premium', v ? '1' : '0'); }
  };

  let history = []; // {role, content} pairs sent to the backend for context
  let ttsAvailable = false;
  let alwaysOn = false;
  let recognizing = false;
  let manualStop = false;

  // ---------------- DOM refs ----------------
  const logEl = document.getElementById('log');
  const statusPill = document.getElementById('statusPill');
  const statusText = document.getElementById('statusText');
  const coreBtn = document.getElementById('coreBtn');
  const arc = document.getElementById('arc');
  const coreLine1 = document.getElementById('coreLine1');
  const coreLine2 = document.getElementById('coreLine2');
  const typedInput = document.getElementById('typedInput');
  const sendBtn = document.getElementById('sendBtn');
  const alwaysOnSwitch = document.getElementById('alwaysOnSwitch');
  const setupNotice = document.getElementById('setupNotice');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsOverlay = document.getElementById('settingsOverlay');
  const closeSettings = document.getElementById('closeSettings');
  const voiceSelect = document.getElementById('voiceSelect');
  const premiumSwitch = document.getElementById('premiumSwitch');
  const premiumRow = document.getElementById('premiumRow');
  const nameInput = document.getElementById('nameInput');
  const clearAllBtn = document.getElementById('clearAllBtn');
  const ttsAudio = document.getElementById('ttsAudio');

  // ---------------- reticle ticks ----------------
  const ticksG = document.getElementById('ticks');
  for (let i = 0; i < 48; i++) {
    const angle = (i / 48) * Math.PI * 2;
    const r1 = 96, r2 = i % 4 === 0 ? 90 : 93;
    const x1 = 115 + r1 * Math.cos(angle), y1 = 115 + r1 * Math.sin(angle);
    const x2 = 115 + r2 * Math.cos(angle), y2 = 115 + r2 * Math.sin(angle);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);
    line.setAttribute('class', 'ring-tick');
    ticksG.appendChild(line);
  }

  // ---------------- bars ----------------
  const barsEl = document.getElementById('bars');
  for (let i = 0; i < 22; i++) barsEl.appendChild(document.createElement('span'));
  const barEls = barsEl.querySelectorAll('span');
  let barInterval = null;
  function setBarsIdle() { barEls.forEach(b => b.style.height = '4px'); }
  function animateBarsRandom() { barEls.forEach(b => b.style.height = (4 + Math.random() * 18) + 'px'); }

  // ---------------- log helpers ----------------
  function addMsg(who, text) {
    const wrap = document.createElement('div');
    wrap.className = 'msg ' + who;
    const label = who === 'user' ? 'You' : (who === 'ev' ? 'EV' : 'System');
    wrap.innerHTML = '<span class="who">' + label + '</span><div class="bubble"></div>';
    wrap.querySelector('.bubble').textContent = text;
    logEl.appendChild(wrap);
    logEl.scrollTop = logEl.scrollHeight;
  }

  addMsg('sys', 'EV online. Tap the core or type a command to begin.');

  // ---------------- clock ----------------
  function tickClock() {
    const d = new Date();
    document.getElementById('clockTime').textContent = d.toLocaleTimeString();
    document.getElementById('clockDate').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  tickClock();
  setInterval(tickClock, 1000);

  // ---------------- status ----------------
  function setStatus(mode) {
    clearInterval(barInterval);
    coreBtn.classList.remove('listening', 'speaking');
    arc.classList.remove('listening');
    if (mode === 'listening') {
      statusPill.className = 'status-pill live'; statusText.textContent = 'LISTENING';
      coreBtn.classList.add('listening'); arc.classList.add('listening');
      coreLine1.textContent = 'LISTENING…'; coreLine2.textContent = 'speak your command';
      barInterval = setInterval(animateBarsRandom, 90);
    } else if (mode === 'thinking') {
      statusPill.className = 'status-pill live'; statusText.textContent = 'THINKING';
      coreLine1.textContent = 'THINKING'; coreLine2.textContent = 'asking EV\u2019s brain';
    } else if (mode === 'speaking') {
      statusPill.className = 'status-pill live'; statusText.textContent = 'SPEAKING';
      coreBtn.classList.add('speaking');
      coreLine1.textContent = 'SPEAKING'; coreLine2.textContent = '';
      barInterval = setInterval(animateBarsRandom, 110);
    } else {
      statusPill.className = 'status-pill idle'; statusText.textContent = 'STANDBY';
      coreLine1.textContent = 'TAP THE CORE TO SPEAK'; coreLine2.textContent = 'or type a command below';
      setBarsIdle();
    }
  }

  // ---------------- voice output ----------------
  let voices = [];
  function loadVoices() {
    voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    if (!voices.length) return;

    // Prefer voices that tend to sound more natural / neural.
    const rank = (v) => {
      const n = v.name.toLowerCase();
      let score = 0;
      if (n.includes('neural') || n.includes('natural')) score += 5;
      if (n.includes('google')) score += 3;
      if (n.includes('microsoft') && (n.includes('online') || n.includes('aria') || n.includes('guy'))) score += 4;
      if (n.includes('samantha') || n.includes('daniel') || n.includes('serena')) score += 3;
      if (v.lang && v.lang.startsWith('en')) score += 1;
      return score;
    };
    const sorted = [...voices].sort((a, b) => rank(b) - rank(a));

    voiceSelect.innerHTML = '';
    sorted.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = v.name + ' (' + v.lang + ')';
      voiceSelect.appendChild(opt);
    });

    const saved = store.voiceURI;
    if (saved && sorted.some(v => v.voiceURI === saved)) {
      voiceSelect.value = saved;
    } else if (sorted.length) {
      voiceSelect.value = sorted[0].voiceURI;
      store.voiceURI = sorted[0].voiceURI;
    }
  }
  if (window.speechSynthesis) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function speakBrowser(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const chosen = voices.find(v => v.voiceURI === store.voiceURI);
    if (chosen) u.voice = chosen;
    u.rate = 1.02;
    u.pitch = 1.0;
    u.onstart = () => setStatus('speaking');
    u.onend = () => afterSpeaking();
    u.onerror = () => afterSpeaking();
    window.speechSynthesis.speak(u);
  }

  async function speakPremium(text) {
    try {
      setStatus('speaking');
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      if (!res.ok) throw new Error('tts failed');
      const blob = await res.blob();
      ttsAudio.src = URL.createObjectURL(blob);
      ttsAudio.onended = () => afterSpeaking();
      ttsAudio.onerror = () => afterSpeaking();
      await ttsAudio.play();
    } catch (e) {
      speakBrowser(text); // graceful fallback
    }
  }

  function speak(text) {
    if (!text) { afterSpeaking(); return; }
    if (store.premium && ttsAvailable) speakPremium(text);
    else speakBrowser(text);
  }

  function afterSpeaking() {
    if (alwaysOn && recognition && !manualStop) {
      startListening();
    } else {
      setStatus('idle');
    }
  }

  // ---------------- action execution ----------------
  function executeActions(actions) {
    (actions || []).forEach(({ name, input }) => {
      input = input || {};
      switch (name) {
        case 'open_website':
          if (input.url) window.open(input.url, '_blank');
          break;
        case 'web_search':
          if (input.query) window.open('https://www.google.com/search?q=' + encodeURIComponent(input.query), '_blank');
          break;
        case 'take_note': {
          const n = store.notes; n.push(input.text || ''); store.notes = n;
          break;
        }
        case 'clear_notes':
          store.notes = [];
          break;
        case 'set_timer': {
          const secs = Math.max(1, Math.round(input.seconds || 0));
          const label = input.label ? (' for ' + input.label) : '';
          setTimeout(() => {
            const msg = "Time's up" + label + ".";
            addMsg('ev', msg);
            speak(msg);
          }, secs * 1000);
          break;
        }
        case 'set_user_name':
          if (input.name) { store.userName = input.name; nameInput.value = input.name; }
          break;
        default:
          break;
      }
    });
  }

  // ---------------- talking to the backend ----------------
  async function handleCommand(raw) {
    const text = (raw || '').trim();
    if (!text) return;
    addMsg('user', text);
    history.push({ role: 'user', content: text });
    setStatus('thinking');

    let data;
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: history.slice(-10),
          userName: store.userName,
          notes: store.notes,
          clientTime: new Date().toString()
        })
      });
      data = await res.json();
    } catch (err) {
      data = { reply: "I couldn't reach my brain just now — check that the EV server is running and connected to the internet.", actions: [] };
    }

    // The backend guarantees a non-empty reply, but we double the guard here
    // on the client too, so EV always says *something* back no matter what.
    const reply = (data && data.reply) ? data.reply : "I heard you, but I'm not sure what to say back — try again?";
    if (data && data.setupNeeded) setupNotice.style.display = 'block';

    executeActions(data ? data.actions : []);
    addMsg('ev', reply);
    history.push({ role: 'assistant', content: reply });
    speak(reply);
  }

  // ---------------- speech recognition ----------------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;

  if (SR) {
    recognition = new SR();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => { recognizing = true; setStatus('listening'); };
    recognition.onerror = (e) => {
      recognizing = false;
      setStatus('idle');
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        addMsg('sys', 'Microphone access was blocked. Allow mic permissions to use voice, or keep typing commands.');
      }
    };
    recognition.onend = () => {
      recognizing = false;
      if (!alwaysOn) setStatus('idle');
    };
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      handleCommand(transcript);
    };
  } else {
    document.getElementById('unsupportedNotice').style.display = 'block';
  }

  function startListening() {
    if (!recognition) return;
    manualStop = false;
    try { recognition.start(); } catch (e) { /* already running */ }
  }
  function stopListening() {
    manualStop = true;
    alwaysOn = false;
    alwaysOnSwitch.classList.remove('on');
    if (recognition) { try { recognition.stop(); } catch (e) {} }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    setStatus('idle');
  }

  coreBtn.addEventListener('click', () => {
    if (!recognition) { typedInput.focus(); return; }
    if (recognizing) stopListening();
    else startListening();
  });
  coreBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); coreBtn.click(); }
  });

  alwaysOnSwitch.addEventListener('click', () => {
    alwaysOn = !alwaysOn;
    alwaysOnSwitch.classList.toggle('on', alwaysOn);
  });

  sendBtn.addEventListener('click', () => {
    const v = typedInput.value;
    if (v.trim()) { handleCommand(v); typedInput.value = ''; }
  });
  typedInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendBtn.click(); });

  document.getElementById('chipRow').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (btn) handleCommand(btn.dataset.cmd);
  });

  // ---------------- settings panel ----------------
  settingsBtn.addEventListener('click', () => {
    nameInput.value = store.userName;
    settingsOverlay.classList.add('open');
  });
  closeSettings.addEventListener('click', () => settingsOverlay.classList.remove('open'));
  settingsOverlay.addEventListener('click', (e) => { if (e.target === settingsOverlay) settingsOverlay.classList.remove('open'); });

  voiceSelect.addEventListener('change', () => { store.voiceURI = voiceSelect.value; });
  nameInput.addEventListener('change', () => { store.userName = nameInput.value.trim(); });

  premiumSwitch.addEventListener('click', () => {
    if (!ttsAvailable) return;
    store.premium = !store.premium;
    premiumSwitch.classList.toggle('on', store.premium);
  });

  clearAllBtn.addEventListener('click', () => {
    store.notes = [];
    store.userName = '';
    nameInput.value = '';
    addMsg('sys', 'Notes cleared and name forgotten.');
  });

  // ---------------- health check ----------------
  (async function checkHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      ttsAvailable = Boolean(data.ttsAvailable);
      if (!data.llmConfigured) setupNotice.style.display = 'block';
      premiumSwitch.classList.toggle('disabled', !ttsAvailable);
      if (store.premium && ttsAvailable) premiumSwitch.classList.add('on');
    } catch (e) {
      setupNotice.textContent = "Can't reach the EV server. Make sure it's running (npm start).";
      setupNotice.style.display = 'block';
    }
  })();

  setStatus('idle');
})();
