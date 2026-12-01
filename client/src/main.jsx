import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRealtimeClient } from '@neon/realtime/client';
import { Activity, ArrowUp, AudioLines, BookOpen, Check, ChevronDown, Headphones, LogOut, Mic, MicOff, MessageCircle, Send, Settings2, Sparkles, Volume2, VolumeX, Waves } from 'lucide-react';
import { readApiResponse } from './api-response.js';
import Dashboard from './Dashboard.jsx';
import './style.css';
import './dashboard.css';

const API = '/api';
const piperLanguageCodes = {
  English: ['en_US', 'en_GB'],
  Spanish: ['es_ES', 'es_MX'],
  French: ['fr_FR'],
  German: ['de_DE'],
  Arabic: ['ar_JO'],
};

function readStoredUser() {
  try { return JSON.parse(localStorage.getItem('lingua-user') || 'null'); }
  catch { localStorage.removeItem('lingua-user'); return null; }
}

const initialMessages = [{
  role: 'assistant',
  text: 'Hi! What would you like to practice today?',
}];

function App() {
  const [authMode, setAuthMode] = useState('login');
  const [user, setUser] = useState(readStoredUser);
  const [token, setToken] = useState(() => localStorage.getItem('lingua-token') || '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [profession, setProfession] = useState('');
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [messages, setMessages] = useState(initialMessages);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [language, setLanguage] = useState('English');
  const [mode, setMode] = useState('conversation');
  const [gender, setGender] = useState(() => localStorage.getItem('lingua-voice-gender') || 'female');
  const [voiceName, setVoiceName] = useState('');
  const [voices, setVoices] = useState([]);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [apiStatus, setApiStatus] = useState('checking');
  const [geminiReady, setGeminiReady] = useState(false);
  const [activeView, setActiveView] = useState('dashboard');
  const [dashboard, setDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [realtimeError, setRealtimeError] = useState('');
  const [conversationId, setConversationId] = useState('');
  const dashboardTurnCountRef = useRef(null);
  const bottomRef = useRef(null);
  const recognitionRef = useRef(null);
  const listeningIntentRef = useRef(false);
  const recognitionTimerRef = useRef(null);
  const transcriptBaseRef = useRef('');
  const finalTranscriptRef = useRef('');
  const interimTranscriptRef = useRef('');
  const piperVoicesRef = useRef(null);
  const piperVoicesPromiseRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const speechRequestRef = useRef(0);
  const welcomeSpokenRef = useRef(false);

  useEffect(() => {
    fetch(`${API}/health`).then(async response => {
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || 'API health check failed.');
      setApiStatus('online');
      setGeminiReady(data.geminiConfigured);
    }).catch(() => setApiStatus('offline'));
  }, []);
  useEffect(() => {
    if (user && token) loadDashboard();
  }, [user, token]);

  useEffect(() => {
    const load = () => setVoices(window.speechSynthesis?.getVoices?.() || []);
    load();
    window.speechSynthesis?.addEventListener?.('voiceschanged', load);
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', load);
  }, []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);
  useEffect(() => { localStorage.setItem('lingua-voice-gender', gender); }, [gender]);
  useEffect(() => {
    if (!user || welcomeSpokenRef.current) return;
    welcomeSpokenRef.current = true;
    speak(initialMessages[0].text);
  }, [user]);

  const languageVoices = useMemo(() => {
    const lang = language === 'English' ? 'en' : language === 'Spanish' ? 'es' : language === 'French' ? 'fr' : language === 'German' ? 'de' : language === 'Japanese' ? 'ja' : language === 'Korean' ? 'ko' : language === 'Arabic' ? 'ar' : 'en';
    return voices.filter(v => v.lang.toLowerCase().startsWith(lang));
  }, [voices, language]);

  const selectedVoice = useMemo(() => {
    const selected = voices.find(v => v.name === voiceName);
    if (selected) return selected;
    const patterns = gender === 'female' ? /female|woman|zira|samantha|victoria|karen|susan|aria|jenny|natasha|google.*female/i : /male|man|david|mark|guy|daniel|alex|george|james|google.*male/i;
    return languageVoices.find(v => patterns.test(v.name)) || languageVoices[gender === 'female' ? 0 : Math.max(0, languageVoices.length - 1)] || voices[0];
  }, [voices, voiceName, languageVoices, gender]);

  function cleanSpeechText(text) {
    return text.replace(/\*\*/g, '').replace(/[#*_`]/g, '').trim();
  }

  function stopActiveAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }

  function finishSpeech(requestId) {
    if (requestId === speechRequestRef.current) setSpeaking(false);
  }

  function speakWithBrowser(text, requestId) {
    if (!('speechSynthesis' in window)) {
      finishSpeech(requestId);
      setError('Speech playback is not supported in this browser.');
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    if (selectedVoice) utterance.voice = selectedVoice;
    utterance.rate = 0.96;
    utterance.pitch = gender === 'female' ? 1.08 : 0.92;
    utterance.onstart = () => { if (requestId === speechRequestRef.current) setSpeaking(true); };
    utterance.onend = () => finishSpeech(requestId);
    utterance.onerror = event => {
      finishSpeech(requestId);
      if (requestId === speechRequestRef.current && event.error !== 'canceled') {
        setError('The browser could not play the AI voice. Try another voice or browser.');
      }
    };
    window.speechSynthesis.speak(utterance);
  }

  async function getPiperVoices() {
    if (piperVoicesRef.current) return piperVoicesRef.current;
    if (!piperVoicesPromiseRef.current) {
      piperVoicesPromiseRef.current = import('@mintplex-labs/piper-tts-web')
        .then(async piper => {
          const voices = await piper.voices();
          piperVoicesRef.current = { piper, voices };
          return piperVoicesRef.current;
        })
        .catch(error => {
          piperVoicesPromiseRef.current = null;
          throw error;
        });
    }
    return piperVoicesPromiseRef.current;
  }

  function selectPiperVoice(availableVoices) {
    const languageCodes = piperLanguageCodes[language];
    if (!languageCodes) return null;
    const matchingVoices = availableVoices.filter(voice => languageCodes.includes(voice.language?.code));
    if (!matchingVoices.length) return null;

    const voiceDetails = voice => `${voice.key} ${voice.name}`.toLowerCase();
    const genderPattern = gender === 'female'
      ? /female|woman|amy|alba|cori|jenny|lessac|ljspeech|kathleen|ramona|kerstin|eva|anna|berta|nathalie|irina/
      : /male|man|ryan|alan|danny|joe|thorsten|pavoque|gilles|tom|karlsson|harri|kareem/;
    return matchingVoices.find(voice => genderPattern.test(voiceDetails(voice)))
      || matchingVoices.find(voice => voice.quality === 'medium')
      || matchingVoices[0];
  }

  async function speak(text) {
    const clean = cleanSpeechText(text);
    if (!clean) return;
    const requestId = ++speechRequestRef.current;
    window.speechSynthesis?.cancel();
    stopActiveAudio();
    setSpeaking(true);
    setError('');

    try {
      const { piper, voices: availableVoices } = await getPiperVoices();
      const piperVoice = selectPiperVoice(availableVoices);
      if (!piperVoice || requestId !== speechRequestRef.current) {
        if (requestId === speechRequestRef.current) speakWithBrowser(clean, requestId);
        return;
      }

      const wav = await piper.predict({ text: clean, voiceId: piperVoice.key });
      if (requestId !== speechRequestRef.current) return;
      const audioUrl = URL.createObjectURL(wav);
      const audio = new Audio(audioUrl);
      audioUrlRef.current = audioUrl;
      audioRef.current = audio;
      audio.onended = () => {
        stopActiveAudio();
        finishSpeech(requestId);
      };
      audio.onerror = () => {
        stopActiveAudio();
        if (requestId === speechRequestRef.current) speakWithBrowser(clean, requestId);
      };
      try {
        await audio.play();
      } catch {
        stopActiveAudio();
        if (requestId === speechRequestRef.current) speakWithBrowser(clean, requestId);
      }
    } catch {
      if (requestId === speechRequestRef.current) speakWithBrowser(clean, requestId);
    }
  }

  function stopSpeaking() {
    speechRequestRef.current += 1;
    window.speechSynthesis?.cancel();
    stopActiveAudio();
    setSpeaking(false);
  }

  async function authenticate(event) {
    event.preventDefault();
    setAuthBusy(true);
    setError('');
    try {
      const response = await fetch(`${API}/auth/${authMode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, profession, contact, password }),
      });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || 'Authentication failed.');
      localStorage.setItem('lingua-token', data.token);
      localStorage.setItem('lingua-user', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setAuthBusy(false);
    }
  }

  function logout() {
    stopListening();
    stopSpeaking();
    welcomeSpokenRef.current = false;
    localStorage.removeItem('lingua-token');
    localStorage.removeItem('lingua-user');
    setToken('');
    setUser(null);
    setMessages(initialMessages);
    setDashboard(null);
    dashboardTurnCountRef.current = null;
    setConversationId('');
  }

  async function loadDashboard() {
    if (!token) return;
    setDashboardLoading(true);
    setDashboardError('');
    try {
      const response = await fetch(`${API}/dashboard`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || 'Could not load your learning dashboard.');
      dashboardTurnCountRef.current = data.summary.turns;
      setDashboard(data);
      setUser(current => {
        if (current?.id === data.profile.id
          && current.name === data.profile.name
          && current.profession === data.profile.profession
          && current.contact === data.profile.contact) return current;
        localStorage.setItem('lingua-user', JSON.stringify(data.profile));
        return data.profile;
      });
    } catch (e) {
      setDashboardError(e.message);
    } finally {
      setDashboardLoading(false);
    }
  }

  useEffect(() => {
    if (!user || !token || activeView !== 'dashboard') {
      setRealtimeError('');
      return undefined;
    }

    let active = true;
    let realtimeClient;
    let subscription;
    let previousTurnIds;

    async function connectToDashboardUpdates() {
      const response = await fetch(`${API}/dashboard/live-query`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || 'Could not connect live dashboard updates.');
      if (!active) return;

      realtimeClient = createRealtimeClient({ url: data.url });
      subscription = realtimeClient.subscribe(data.query);
      subscription.onChange(snapshot => {
        if (!active) return;
        if (snapshot.status === 'error') {
          setRealtimeError(`Live dashboard updates stopped: ${snapshot.error?.message || 'Connection failed.'}`);
          return;
        }
        if (snapshot.status !== 'live' || !Array.isArray(snapshot.data)) return;

        const turnIds = snapshot.data.map(turn => turn.id).join(',');
        if (previousTurnIds === undefined) {
          if (dashboardTurnCountRef.current !== null && dashboardTurnCountRef.current !== snapshot.data.length) loadDashboard();
        } else if (turnIds !== previousTurnIds) {
          loadDashboard();
        }
        previousTurnIds = turnIds;
        setRealtimeError('');
      });
    }

    connectToDashboardUpdates().catch(connectionError => {
      if (active) setRealtimeError(`Live dashboard updates unavailable: ${connectionError.message}`);
    });

    return () => {
      active = false;
      subscription?.unsubscribe();
      realtimeClient?.close();
    };
  }, [activeView, token, user?.id]);

  async function updateMistake(id, mastered) {
    const response = await fetch(`${API}/mistakes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mastered }),
    });
    const data = await readApiResponse(response);
    if (!response.ok) throw new Error(data.error || 'Could not update this correction.');
    await loadDashboard();
  }

  async function sendMessage(text = input) {
    const clean = text.trim();
    if (!clean || busy) return;
    if (listeningIntentRef.current) stopListening();
    setError('');
    setInput('');
    const next = [...messages, { role: 'user', text: clean }];
    setMessages(next);
    setBusy(true);
    try {
      const history = next.slice(1, -1).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', text: m.text }));
      const response = await fetch(`${API}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: clean, history, language, mode, conversationId }),
      });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || 'Could not get a response.');
      setConversationId(data.conversationId);
      setMessages(prev => [...prev, { role: 'assistant', text: data.reply, corrections: data.corrections || [] }]);
      speak(data.reply);
      loadDashboard();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function setTranscriptInput() {
    const transcript = [transcriptBaseRef.current, finalTranscriptRef.current, interimTranscriptRef.current]
      .filter(Boolean)
      .join(' ')
      .trim();
    setInput(transcript);
  }

  function finishRecognitionSession() {
    if (interimTranscriptRef.current) {
      finalTranscriptRef.current = [finalTranscriptRef.current, interimTranscriptRef.current].filter(Boolean).join(' ').trim();
      interimTranscriptRef.current = '';
      setTranscriptInput();
    }
  }

  function beginRecognition() {
    if (!listeningIntentRef.current) return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const recognition = new SpeechRecognition();
    recognition.lang = language === 'English' ? 'en-US' : language === 'Spanish' ? 'es-ES' : language === 'French' ? 'fr-FR' : language === 'German' ? 'de-DE' : language === 'Japanese' ? 'ja-JP' : language === 'Korean' ? 'ko-KR' : language === 'Arabic' ? 'ar-SA' : 'en-US';
    recognition.interimResults = true;
    recognition.continuous = true;
    recognitionRef.current = recognition;
    recognition.onstart = () => { setListening(true); setError(''); };
    recognition.onresult = event => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript.trim();
        if (event.results[i].isFinal) {
          finalTranscriptRef.current = [finalTranscriptRef.current, transcript].filter(Boolean).join(' ').trim();
        } else {
          interim += `${interim ? ' ' : ''}${transcript}`;
        }
      }
      interimTranscriptRef.current = interim;
      setTranscriptInput();
    };
    recognition.onerror = event => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(event.error)) {
        listeningIntentRef.current = false;
        setListening(false);
        setError(`Microphone error: ${event.error}. Check browser permission and use localhost or HTTPS.`);
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(`Microphone connection interrupted (${event.error}); trying to reconnect.`);
      }
    };
    recognition.onend = () => {
      finishRecognitionSession();
      if (!listeningIntentRef.current) {
        setListening(false);
        recognitionRef.current = null;
        return;
      }
      setListening(true);
      recognitionTimerRef.current = window.setTimeout(beginRecognition, 350);
    };
    try {
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
      if (listeningIntentRef.current) {
        recognitionTimerRef.current = window.setTimeout(beginRecognition, 500);
      }
    }
  }

  function startListening() {
    if (busy) return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Speech recognition is not available in this browser. Try Chrome or Edge on localhost or HTTPS.');
      return;
    }
    window.clearTimeout(recognitionTimerRef.current);
    listeningIntentRef.current = true;
    transcriptBaseRef.current = input.trim();
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setError('');
    beginRecognition();
  }

  function stopListening() {
    listeningIntentRef.current = false;
    window.clearTimeout(recognitionTimerRef.current);
    recognitionRef.current?.stop();
    setListening(false);
  }

  if (!user) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="brand-mark"><Waves size={25} /></div>
          <div className="eyebrow">YOUR PERSONAL LANGUAGE COACH</div>
          <h1>{authMode === 'register' ? 'Create your account' : 'Welcome back'}</h1>
          <p className="muted">{authMode === 'register' ? 'Create your profile to start learning.' : 'Continue your learning journey.'}</p>
          <form onSubmit={authenticate} className="auth-form">
            {authMode === 'register' && <label>Full name<input value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required /></label>}
            <label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required /></label>
            {authMode === 'register' && <>
              <label>Profession<input value={profession} onChange={e => setProfession(e.target.value)} placeholder="e.g. Product designer" maxLength={120} required /></label>
              <label>Phone / WhatsApp<input type="tel" value={contact} onChange={e => setContact(e.target.value)} placeholder="+1 555 123 4567" maxLength={40} autoComplete="tel" required /></label>
            </>}
            <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 10 characters" minLength={10} maxLength={128} required /></label>
            {error && <div className="error">{error}</div>}
            <button className="primary full" disabled={authBusy}>{authBusy ? 'Please wait…' : authMode === 'register' ? 'Create account' : 'Sign in'} <ArrowUp size={16} /></button>
          </form>
          <p className="switch-auth">{authMode === 'register' ? 'Already have an account?' : 'New to LinguaAI?'} <button className="text-button" onClick={() => { setAuthMode(authMode === 'register' ? 'login' : 'register'); setError(''); }}> {authMode === 'register' ? 'Sign in' : 'Create account'}</button></p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark small"><Waves size={20} /></div><span>lingua<span className="brand-accent">ai</span></span></div>
        <div className="side-label">LEARNING</div>
        <button className={`nav-item ${activeView === 'dashboard' ? 'active' : ''}`} onClick={() => setActiveView('dashboard')}><Activity size={17} /> Dashboard</button>
        <button className={`nav-item ${activeView === 'practice' ? 'active' : ''}`} onClick={() => setActiveView('practice')}><MessageCircle size={17} /> Speaking practice</button>
        {activeView === 'practice' && <button className="nav-item secondary-nav" onClick={() => { setMessages(initialMessages); setConversationId(''); }}><BookOpen size={17} /> New conversation</button>}
        <div className="sidebar-bottom">
          <div className="user-mini"><div className="avatar">{user.name?.[0]?.toUpperCase()}</div><div><strong>{user.name}</strong><small>{user.profession}</small></div><button className="icon-button" title="Log out" onClick={logout}><LogOut size={16} /></button></div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div><div className="eyebrow">{activeView === 'dashboard' ? 'YOUR LEARNING' : 'SPEAKING STUDIO'}</div><h2>{activeView === 'dashboard' ? 'Learning dashboard' : 'Conversation practice'}</h2></div>
          <div className="top-actions"><span className={`status ${apiStatus}`}><i /> {apiStatus === 'online' ? 'Connected' : apiStatus}</span>{activeView === 'practice' && <button className="settings-chip" onClick={() => document.getElementById('voice-settings')?.scrollIntoView({ behavior: 'smooth' })}><Settings2 size={16} /> Voice settings</button>}</div>
        </header>
        {activeView === 'dashboard' ? (
          <Dashboard
            data={dashboard}
            loading={dashboardLoading}
            error={dashboardError}
            realtimeError={realtimeError}
            onRefresh={loadDashboard}
            onStartPractice={() => setActiveView('practice')}
            onUpdateMistake={updateMistake}
          />
        ) : <div className="workspace">
          <section className="chat-column">
            <div className="session-intro"><div className="sparkle"><Sparkles size={18} /></div><div><strong>Your AI speaking partner</strong><p>Practice a little. Improve every day.</p></div><span className="model-tag">{geminiReady ? 'Ready' : 'Setup needed'}</span></div>
            <div className="messages">
              {messages.map((m, i) => <div className={`message-row ${m.role}`} key={i}>
                <div className={`message-avatar ${m.role}`}>{m.role === 'assistant' ? <Waves size={16} /> : user.name?.[0]?.toUpperCase()}</div>
                <div className="message-content">
                  <div className="message-meta">{m.role === 'assistant' ? 'LINGUAAI' : 'YOU'} <span>·</span> {m.role === 'assistant' ? 'AI tutor' : 'Learner'}</div>
                  <div className="bubble">{m.text}</div>
                  {m.corrections?.length > 0 && <div className="correction-list">{m.corrections.map((correction, index) => <div className="correction-item" key={`${correction.category}-${index}`}><div className="correction-category">{correction.category.replace(/_/g, ' ')}</div><div><del>{correction.original}</del><span> → </span><strong>{correction.corrected}</strong></div><small>{correction.explanation}</small></div>)}</div>}
                  {m.role === 'assistant' && <button className="speak-button" onClick={() => speaking ? stopSpeaking() : speak(m.text)}>{speaking ? <VolumeX size={14} /> : <Volume2 size={14} />} {speaking ? 'Stop audio' : 'Listen'}</button>}
                </div>
              </div>)}
              {busy && <div className="message-row assistant"><div className="message-avatar assistant"><Waves size={16} /></div><div className="typing"><i /><i /><i /></div></div>}
              <div ref={bottomRef} />
            </div>
            {error && <div className="inline-error">{error}</div>}
            <div className="composer">
              <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }} placeholder="Type what you want to say…" rows={2} />
              <div className="composer-bottom">
                <div className="composer-hint">{listening ? <span className="listening-label"><AudioLines size={14} /> Listening… speak now</span> : 'Press Enter to send · Shift + Enter for a new line'}</div>
                <div className="composer-actions"><button className={`mic-button ${listening ? 'recording' : ''}`} title={listening ? 'Stop microphone' : 'Speak'} onClick={listening ? stopListening : startListening}>{listening ? <MicOff size={17} /> : <Mic size={17} />}</button><button className="send-button" disabled={!input.trim() || busy} onClick={() => sendMessage()}><Send size={16} /></button></div>
              </div>
            </div>
          </section>
          <aside className="right-panel">
            <div className="panel-card">
              <div className="panel-heading"><div><div className="eyebrow">PRACTICE SETTINGS</div><h3>Make it yours</h3></div><Settings2 size={18} /></div>
              <label className="field-label">I'm practicing</label>
              <div className="select-wrap"><select value={language} onChange={e => { setLanguage(e.target.value); setVoiceName(''); }}><option>English</option><option>Spanish</option><option>French</option><option>German</option><option>Japanese</option><option>Korean</option><option>Arabic</option></select><ChevronDown size={15} /></div>
              <label className="field-label">Practice mode</label>
              <div className="mode-options">
                <button className={mode === 'conversation' ? 'mode active' : 'mode'} onClick={() => setMode('conversation')}><MessageCircle size={16} /><span><b>Free conversation</b><small>Everyday speaking</small></span></button>
                <button className={mode === 'interview' ? 'mode active' : 'mode'} onClick={() => setMode('interview')}><Activity size={16} /><span><b>Interview prep</b><small>Professional speaking</small></span></button>
                <button className={mode === 'grammar' ? 'mode active' : 'mode'} onClick={() => setMode('grammar')}><BookOpen size={16} /><span><b>Grammar coach</b><small>Focused corrections</small></span></button>
              </div>
              <div className="divider" />
              <div id="voice-settings" className="voice-heading"><div><label className="field-label">AI tutor voice</label><small>Choose a voice</small></div><Headphones size={18} /></div>
              <div className="gender-options">
                <button className={gender === 'female' ? 'gender active' : 'gender'} onClick={() => { setGender('female'); setVoiceName(''); }}><span className="voice-orb female">♀</span><b>Female</b>{gender === 'female' && <Check size={15} />}</button>
                <button className={gender === 'male' ? 'gender active' : 'gender'} onClick={() => { setGender('male'); setVoiceName(''); }}><span className="voice-orb male">♂</span><b>Male</b>{gender === 'male' && <Check size={15} />}</button>
              </div>
              <label className="field-label">Voice</label>
              <div className="select-wrap"><select value={selectedVoice?.name || ''} onChange={e => setVoiceName(e.target.value)}>{languageVoices.length ? languageVoices.map(v => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>) : <option value="">Default browser voice</option>}</select><ChevronDown size={15} /></div>
              <button className="test-voice" onClick={() => speak('Hello! I am your LinguaAI speaking partner. Let us practice together.')}><Volume2 size={15} /> Test selected voice</button>
            </div>
          </aside>
        </div>}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
