import { useCallback, useEffect, useRef, useState } from 'react';
import { History, Mic, Repeat, RotateCcw, Send, Square, Trash2 } from 'lucide-react';
import { UltronCore } from './components/UltronCore';
import { SidePanel } from './components/SidePanel';
import { InstallButton } from './components/InstallButton';
import { useUltronVoice } from './hooks/useUltronVoice';
import {
  clearAllMemoryStorage,
  loadContinuousMode,
  loadHistory,
  loadLanguageMode,
  loadMemories,
  makeId,
  mergeUniqueMemories,
  saveContinuousMode,
  saveHistory,
  saveLanguageMode,
  saveMemories,
} from './lib/storage';
import type { AssistantState, ChatMessage, LanguageMode, MemoryItem } from './types';

const REQUEST_TIMEOUT_MS = 15000;

function extractExplicitMemory(input: string): string | null {
  const trimmed = input.trim();
  const patterns = [
    /(?:yaad\s+(?:kar\s*lo|rakh\s*lo|rakho|rakhna))\s*[:,-]?\s*(.+)$/i,
    /^(.+?)\s+(?:yaad\s+(?:kar\s*lo|rakh\s*lo|rakho|rakhna))[.!?]*$/i,
    /(?:remember\s+(?:this|that)?)\s*[:,-]?\s*(.+)$/i,
  ];
  for (const re of patterns) {
    const match = trimmed.match(re);
    const candidate = match?.[1]?.replace(/[.!?]+$/, '').trim();
    if (candidate && candidate.length >= 3) {
      return candidate.slice(0, 140);
    }
  }
  return null;
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadHistory());
  const [memories, setMemories] = useState<MemoryItem[]>(() => loadMemories());
  const [languageMode, setLanguageMode] = useState<LanguageMode>(() => loadLanguageMode());
  const [continuousMode, setContinuousMode] = useState<boolean>(() => loadContinuousMode());
  const [assistantState, setAssistantState] = useState<AssistantState>('idle');
  const [interimText, setInterimText] = useState('');
  const [draftText, setDraftText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'history' | 'memory'>('history');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const chatAbortRef = useRef<AbortController | null>(null);
  const timeoutTimerRef = useRef<number>(0);
  const autoListenTimerRef = useRef<number>(0);
  const userStoppedRef = useRef<boolean>(false);
  const userInteractedRef = useRef<boolean>(false);
  const micBlockedRef = useRef<boolean>(false);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const memoriesRef = useRef<MemoryItem[]>(memories);
  const languageModeRef = useRef<LanguageMode>(languageMode);
  const continuousModeRef = useRef<boolean>(continuousMode);
  const noticeTimerRef = useRef<number>(0);

  messagesRef.current = messages;
  memoriesRef.current = memories;
  languageModeRef.current = languageMode;
  continuousModeRef.current = continuousMode;

  useEffect(() => {
    saveContinuousMode(continuousMode);
  }, [continuousMode]);

  useEffect(() => {
    saveHistory(messages);
  }, [messages]);

  useEffect(() => {
    saveMemories(memories);
  }, [memories]);

  useEffect(() => {
    saveLanguageMode(languageMode);
  }, [languageMode]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (timeoutTimerRef.current) window.clearTimeout(timeoutTimerRef.current);
      if (autoListenTimerRef.current) window.clearTimeout(autoListenTimerRef.current);
      if (chatAbortRef.current) chatAbortRef.current.abort();
    };
  }, []);

  const clearAutoListenTimer = useCallback(() => {
    if (autoListenTimerRef.current) {
      window.clearTimeout(autoListenTimerRef.current);
      autoListenTimerRef.current = 0;
    }
  }, []);

  const flashNotice = useCallback((text: string) => {
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    setSavedNotice(text);
    noticeTimerRef.current = window.setTimeout(() => {
      setSavedNotice(null);
    }, 3200);
  }, []);

  const cancelActiveChatRequest = useCallback(() => {
    if (timeoutTimerRef.current) {
      window.clearTimeout(timeoutTimerRef.current);
      timeoutTimerRef.current = 0;
    }
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
  }, []);

  const voice = useUltronVoice({
    languageMode,
    onTranscriptFinal: (text) => {
      void sendToUltronRef.current(text);
    },
    onInterimText: (text) => {
      setInterimText(text);
    },
    onStateChange: (next) => {
      setAssistantState(next);
    },
    onError: (msg) => {
      setErrorMsg(msg);
    },
    onPermissionDenied: (msg) => {
      micBlockedRef.current = true;
      clearAutoListenTimer();
      setErrorMsg(msg);
    },
    onSpeechComplete: () => {
      // Continuous conversation loop: skip if mic is blocked or user pressed Stop
      if (!continuousModeRef.current || userStoppedRef.current || micBlockedRef.current) return;
      clearAutoListenTimer();
      autoListenTimerRef.current = window.setTimeout(() => {
        if (
          continuousModeRef.current &&
          !userStoppedRef.current &&
          !micBlockedRef.current &&
          !chatAbortRef.current
        ) {
          voiceStartRef.current();
        }
      }, 450);
    },
  });

  const voiceStartRef = useRef<() => void>(() => {});
  voiceStartRef.current = voice.startListening;

  // Auto-start listening 1s after app open if mic permission is already granted
  useEffect(() => {
    let cancelled = false;
    let statusRef: PermissionStatus | null = null;
    const perms = navigator.permissions;
    if (!perms || typeof perms.query !== 'function') return;

    const handleChange = () => {
      if (!statusRef) return;
      if (statusRef.state === 'denied') {
        micBlockedRef.current = true;
        clearAutoListenTimer();
      } else if (statusRef.state === 'granted') {
        micBlockedRef.current = false;
      }
    };

    perms
      .query({ name: 'microphone' as PermissionName })
      .then((status) => {
        if (cancelled) return;
        statusRef = status;
        status.addEventListener?.('change', handleChange);

        if (status.state === 'denied') {
          micBlockedRef.current = true;
          return;
        }
        if (status.state !== 'granted' || userInteractedRef.current) return;
        autoListenTimerRef.current = window.setTimeout(() => {
          if (
            !cancelled &&
            !userInteractedRef.current &&
            !userStoppedRef.current &&
            !micBlockedRef.current
          ) {
            voiceStartRef.current();
          }
        }, 1000);
      })
      .catch(() => {
        // Permissions API unsupported for microphone on this browser
      });

    return () => {
      cancelled = true;
      statusRef?.removeEventListener?.('change', handleChange);
      clearAutoListenTimer();
    };
  }, [clearAutoListenTimer]);

  const saveMemoriesInBackground = useCallback(
    (userMessage: string) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      fetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMessage,
          memory: memoriesRef.current.map((m) => m.fact),
        }),
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as { newMemories?: string[] };
          if (Array.isArray(data.newMemories) && data.newMemories.length > 0) {
            setMemories((prev) => {
              const merged = mergeUniqueMemories(prev, data.newMemories || []);
              if (merged.length > prev.length) {
                const added = merged.length - prev.length;
                flashNotice(added === 1 ? 'Saved 1 memory' : `Saved ${added} memories`);
              }
              return merged;
            });
          }
        })
        .catch(() => {
          // Background memory failures never block replies
        })
        .finally(() => {
          window.clearTimeout(timer);
        });
    },
    [flashNotice],
  );

  const sendToUltron = useCallback(
    async (rawText: string, isRetry = false) => {
      const text = rawText.trim();
      if (!text) {
        setAssistantState('idle');
        return;
       }const lower = text.toLowerCase();

const openApp = (pkg: string) => {
  setAssistantState('idle');
  const links: Record<string, string> = {
    'com.whatsapp': 'whatsapp://send',
    'com.google.android.youtube': 'vnd.youtube://',
    'com.google.android.apps.youtube.music': 'https://music.youtube.com',
    'com.google.android.apps.maps': 'geo:0,0?q=',
  };
  window.location.href = links[pkg] || `intent://#Intent;package=${pkg};end`;
};
if (lower.includes('call') || lower.includes('phone') || lower.includes('dial')) {
  const num = text.replace(/[^\d+]/g, '');
  setAssistantState('idle');
  window.location.href = `tel:${num}`;
  return;
}
if (/(open|kholo|khol|chalao|launch|play)/.test(lower)) {
  if (lower.includes('whatsapp')) { openApp('com.whatsapp'); return; }
  if (lower.includes('youtube music') || lower.includes('yt music')) { openApp('com.google.android.apps.youtube.music'); return; }
  if (lower.includes('youtube')) { openApp('com.google.android.youtube'); return; }
  if (lower.includes('map')) { openApp('com.google.android.apps.maps'); return; }
  if (lower.includes('music') || lower.includes('gana')) { openApp('com.google.android.apps.youtube.music'); return; }
}


      cancelActiveChatRequest();

      const controller = new AbortController();
      chatAbortRef.current = controller;
      let timedOut = false;

      timeoutTimerRef.current = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);

      setErrorMsg(null);
      setLastFailedPrompt(null);
      setInterimText('Thinking...');
      setAssistantState('thinking');
      voice.stopAll();
      setAssistantState('thinking');
      setInterimText('Thinking...');

      const prevHistory = messagesRef.current.slice(-8).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      // Instant 0ms local save when ADie says "yaad kar lo" / "yaad rakh lo" / "yaad rakho"
      let activeMemoryFacts = memoriesRef.current.map((m) => m.fact);
      const explicitFact = extractExplicitMemory(text);
      if (explicitFact) {
        const merged = mergeUniqueMemories(memoriesRef.current, [explicitFact]);
        if (merged.length > memoriesRef.current.length) {
          memoriesRef.current = merged;
          setMemories(merged);
          flashNotice('Memory saved');
        }
        activeMemoryFacts = merged.map((m) => m.fact);
      }

      if (!isRetry) {
        const userMsg: ChatMessage = {
          id: makeId('usr'),
          role: 'user',
          text,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, userMsg]);
      }

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            history: prevHistory,
            memory: activeMemoryFacts,
            languageMode: languageModeRef.current,
          }),
          signal: controller.signal,
        });

        const rawBody = await res.text();
        let payload: { reply?: string; language?: 'en' | 'ur'; error?: string } = {};
        try {
          payload = JSON.parse(rawBody);
        } catch {
          throw new Error(
            res.ok
              ? `Invalid server response: ${rawBody.slice(0, 120)}`
              : `Server error (${res.status}): ${rawBody.slice(0, 160) || res.statusText}`,
          );
        }

        if (!res.ok) {
          throw new Error(payload.error || `API error (${res.status}): ${res.statusText}`);
        }

        const reply = (payload.reply || '').trim();
        if (!reply) {
          throw new Error('Empty reply received from ULTRON.');
        }

        const replyLang: 'en' | 'ur' = payload.language === 'ur' ? 'ur' : 'en';

        const botMsg: ChatMessage = {
          id: makeId('bot'),
          role: 'assistant',
          text: reply,
          language: replyLang,
          timestamp: Date.now(),
        };

        setInterimText('');
        setMessages((prev) => [...prev, botMsg]);

        // Speak immediately with zero network delay (never waits on server TTS timeouts)
        voice.speak(reply, replyLang);

        // Save new long-term facts quietly in the background when not already explicitly saved
        if (!explicitFact) {
          saveMemoriesInBackground(text);
        }
      } catch (err) {
        const errName = (err as { name?: string })?.name;
        if (errName === 'AbortError' && !timedOut) {
          return;
        }
        const message = timedOut
          ? 'Request timed out after 15 seconds. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Unexpected error while contacting ULTRON.';

        console.error('[ULTRON /api/chat failed]', message, err);
        setInterimText('');
        setAssistantState('idle');
        setErrorMsg(message);
        setLastFailedPrompt(text);
      } finally {
        if (timeoutTimerRef.current) {
          window.clearTimeout(timeoutTimerRef.current);
          timeoutTimerRef.current = 0;
        }
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
      }
    },
    [cancelActiveChatRequest, flashNotice, saveMemoriesInBackground, voice],
  );

  const sendToUltronRef = useRef(sendToUltron);
  sendToUltronRef.current = sendToUltron;

  const handleRetry = () => {
    if (!lastFailedPrompt) return;
    voice.ensureAudioContext();
    void sendToUltron(lastFailedPrompt, true);
  };

  const handleTalk = () => {
    userInteractedRef.current = true;
    userStoppedRef.current = false;
    micBlockedRef.current = false;
    clearAutoListenTimer();
    setErrorMsg(null);
    setLastFailedPrompt(null);
    voice.ensureAudioContext();
    cancelActiveChatRequest();
    voice.startListening();
  };

  const handleStop = () => {
    userInteractedRef.current = true;
    userStoppedRef.current = true;
    clearAutoListenTimer();
    setErrorMsg(null);
    if (assistantState === 'listening' && voice.isRecorderActive()) {
      voice.stopListening(true);
      return;
    }
    cancelActiveChatRequest();
    voice.stopAll();
  };

  const handleToggleContinuous = () => {
    setContinuousMode((prev) => {
      const next = !prev;
      if (!next) {
        clearAutoListenTimer();
      } else {
        userStoppedRef.current = false;
      }
      flashNotice(next ? 'Continuous mode on' : 'Continuous mode off');
      return next;
    });
  };

  const handleCoreToggle = () => {
    if (assistantState === 'idle') {
      handleTalk();
    } else {
      handleStop();
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftText.trim();
    if (!cleaned) return;
    userInteractedRef.current = true;
    userStoppedRef.current = false;
    clearAutoListenTimer();
    voice.ensureAudioContext();
    cancelActiveChatRequest();
    setDraftText('');
    void sendToUltron(cleaned);
  };

  const handleReplayMessage = (message: ChatMessage) => {
    if (!message.text.trim()) return;
    setErrorMsg(null);
    voice.ensureAudioContext();
    voice.speak(message.text, message.language || 'en');
  };

  const handleAddMemory = (fact: string) => {
    setMemories((prev) => mergeUniqueMemories(prev, [fact]));
    flashNotice('Memory saved locally');
  };

  const handleDeleteMemory = (id: string) => {
    setMemories((prev) => prev.filter((item) => item.id !== id));
  };

  const handleConfirmClearMemory = () => {
    handleStop();
    clearAllMemoryStorage();
    setMemories([]);
    setLastFailedPrompt(null);
    setMessages([
      {
        id: makeId('bot'),
        role: 'assistant',
        text: 'Memory wipe kar di ADie. Clean slate, ab bolo naya kya yaad rakhna hai?',
        language: languageMode === 'en' ? 'en' : 'ur',
        timestamp: Date.now(),
      },
    ]);
    setConfirmClearOpen(false);
    flashNotice('Memory and history cleared');
  };

  const latestUserMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'user' && m.text.trim().length > 0);

  const latestAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.text.trim().length > 0);

  const displayCaption =
    assistantState === 'listening'
      ? interimText || 'Listening to you, ADie...'
      : assistantState === 'thinking'
        ? 'Thinking...'
        : latestAssistantMessage?.text || 'Online, ADie. Ready when you are.';

  const isBusy = assistantState !== 'idle';

  return (
    <div className="h-[100dvh] w-full overflow-hidden bg-[#070709] text-[#f2f2f5] grid grid-cols-1 lg:grid-cols-[1fr_380px] xl:grid-cols-[1fr_420px]">
      {/* Primary Voice Stage */}
      <div className="relative flex flex-col h-full min-h-0 overflow-hidden bg-[radial-gradient(circle_at_center,rgba(255,36,54,0.08)_0%,rgba(7,7,9,0)_62%)]">
        {/* Compact Top Header */}
        <header className="safe-top px-4 sm:px-6 pb-2 flex items-center justify-between gap-3 shrink-0 z-10">
          <span className="font-display text-lg sm:text-xl font-bold tracking-[0.22em] text-white whitespace-nowrap shrink-0">
            ULTRON
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {/* Language segmented selector */}
            <div
              role="group"
              aria-label="Language mode"
              className="flex items-center p-1 rounded-xl bg-[#121217] border border-white/8"
            >
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'en', label: 'EN' },
                  { id: 'ur', label: 'UR' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLanguageMode(opt.id)}
                  className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    languageMode === opt.id
                      ? 'bg-[#dc1428] text-white'
                      : 'text-[#9b9bab] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Add to Home Screen / Install PWA */}
            <InstallButton />

            {/* Mobile History & Memory toggle */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('history');
                setMobileSheetOpen(true);
              }}
              aria-label="Open history and memory"
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#121217] border border-white/8 text-[#d4d4df] hover:text-white transition-colors cursor-pointer"
            >
              <History className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Center Glowing Core & Live Caption */}
        <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 sm:px-8 gap-4 sm:gap-5 overflow-hidden">
          <UltronCore
            state={assistantState}
            audioLevelRef={voice.audioLevelRef}
            onToggle={handleCoreToggle}
          />

          <div className="w-full max-w-md text-center px-2">
            {latestUserMessage && assistantState !== 'listening' && (
              <p className="text-xs text-[#8f8f9e] truncate mb-1.5">
                ADie: {latestUserMessage.text}
              </p>
            )}
            <p
              aria-live="polite"
              className={`text-sm sm:text-base leading-relaxed min-h-[2.75rem] flex items-center justify-center ${
                assistantState === 'listening'
                  ? 'text-[#ffbcc2]'
                  : assistantState === 'thinking'
                    ? 'text-[#b9b9c7]'
                    : 'text-[#ededf2]'
              }`}
            >
              {displayCaption}
            </p>

            {errorMsg ? (
              <div
                role="alert"
                className="mt-2.5 mx-auto max-w-md rounded-xl border border-[#ff2436]/40 bg-[#1a0a0d] px-3.5 py-2.5 flex flex-col items-center gap-2"
              >
                <p className="text-xs leading-relaxed text-[#ff8a95]">{errorMsg}</p>
                {lastFailedPrompt && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-lg bg-[#dc1428] text-white text-xs font-medium hover:bg-[#ff2436] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-1.5 min-h-[1.25rem] flex items-center justify-center gap-2 text-xs text-[#8a8a99]">
                {savedNotice ? (
                  <span className="text-[#f09ca4]">{savedNotice}</span>
                ) : (
                  <>
                    <span>ADie</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {languageMode === 'auto'
                        ? 'Roman Urdu · English'
                        : languageMode === 'ur'
                          ? 'Roman Urdu'
                          : 'English'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{memories.length} saved</span>
                  </>
                )}
              </div>
            )}
          </div>
        </main>

        {/* Bottom Thumb-Zone Controls */}
        <footer className="safe-bottom px-4 sm:px-6 pt-2 shrink-0 w-full max-w-xl mx-auto space-y-2.5">
          {/* Continuous Conversation Toggle */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              role="switch"
              aria-checked={continuousMode}
              onClick={handleToggleContinuous}
              className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                continuousMode
                  ? 'bg-[#1a0b0e] border-[#ff2436]/45 text-[#ffd5d9]'
                  : 'bg-[#101015] border-white/10 text-[#9696a6] hover:text-white'
              }`}
            >
              <Repeat className={`w-3.5 h-3.5 shrink-0 ${continuousMode ? 'text-[#ff4554]' : ''}`} />
              <span>Continuous: {continuousMode ? 'On' : 'Off'}</span>
            </button>
          </div>

          {/* Quick Type Input */}
          <form onSubmit={handleSendText} className="flex items-center gap-2">
            <input
              type="text"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Message ULTRON in English or Roman Urdu..."
              className="flex-1 min-h-[46px] rounded-xl bg-[#111116] border border-white/10 px-4 text-sm text-[#f2f2f5] placeholder:text-[#787887] focus:outline-none focus:border-[#ff2436]/55 transition-colors"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={!draftText.trim() || assistantState === 'thinking'}
              className="min-h-[46px] min-w-[46px] flex items-center justify-center rounded-xl bg-[#191921] border border-white/10 text-[#f2f2f5] hover:bg-[#dc1428] hover:border-[#dc1428] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>

          {/* Primary Requested Actions: Talk · Stop · Clear Memory */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleTalk}
              disabled={assistantState === 'listening' || assistantState === 'thinking'}
              className={`min-h-[50px] px-3 rounded-xl font-medium text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                assistantState === 'listening'
                  ? 'bg-[#ff2436] text-white'
                  : 'bg-[#dc1428] text-white hover:bg-[#ff2436] disabled:opacity-50 disabled:cursor-not-allowed'
              }`}
            >
              <Mic className="w-4 h-4 shrink-0" />
              <span>Talk</span>
            </button>

            <button
              type="button"
              onClick={handleStop}
              disabled={!isBusy}
              className="min-h-[50px] px-3 rounded-xl bg-[#15151c] border border-white/12 text-[#f2f2f5] font-medium text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0 hover:bg-[#20202a] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>Stop</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="min-h-[50px] px-2.5 rounded-xl bg-[#111116] border border-white/10 text-[#d4a5aa] font-medium text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-[#ff2436]/12 hover:border-[#ff2436]/35 hover:text-white transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Clear Memory</span>
            </button>
          </div>
        </footer>
      </div>

      {/* Desktop Always-Visible History & Memory Panel */}
      <aside className="hidden lg:flex flex-col h-full min-h-0 border-l border-white/8 bg-[#0c0c10]">
        <SidePanel
          activeTab={activeTab}
          onTabChange={setActiveTab}
          messages={messages}
          memories={memories}
          onReplayMessage={handleReplayMessage}
          onAddMemory={handleAddMemory}
          onDeleteMemory={handleDeleteMemory}
          onRequestClearMemory={() => setConfirmClearOpen(true)}
        />
      </aside>

      {/* Mobile Bottom Sheet for History & Memory */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex flex-col justify-end bg-black/75"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="h-[78dvh] w-full rounded-t-3xl overflow-hidden border-t border-white/12 animate-sheet-up"
            onClick={(e) => e.stopPropagation()}
          >
            <SidePanel
              activeTab={activeTab}
              onTabChange={setActiveTab}
              messages={messages}
              memories={memories}
              onReplayMessage={handleReplayMessage}
              onAddMemory={handleAddMemory}
              onDeleteMemory={handleDeleteMemory}
              onRequestClearMemory={() => {
                setMobileSheetOpen(false);
                setConfirmClearOpen(true);
              }}
              onCloseMobile={() => setMobileSheetOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Non-blocking Clear Memory Confirmation Modal */}
      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-memory-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-black/80"
          onClick={() => setConfirmClearOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#111116] border border-white/12 p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h2
                id="clear-memory-title"
                className="font-display text-lg font-semibold text-white"
              >
                Clear ULTRON memory?
              </h2>
              <p className="text-sm text-[#9e9eae] mt-1.5 leading-relaxed">
                This permanently removes your saved facts ({memories.length}) and chat history (
                {messages.length}) from this device.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="min-h-[46px] rounded-xl bg-[#1a1a22] text-sm font-medium text-[#e4e4ee] hover:bg-[#24242f] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClearMemory}
                className="min-h-[46px] rounded-xl bg-[#dc1428] text-sm font-medium text-white hover:bg-[#ff2436] transition-colors cursor-pointer"
              >
                Clear Memory
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
