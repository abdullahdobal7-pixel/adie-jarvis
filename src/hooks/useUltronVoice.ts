import { useCallback, useEffect, useRef } from 'react';
import type { AssistantState, LanguageMode, TranscribeApiResponse } from '../types';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      length: number;
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function pickBestVoice(language: 'en' | 'ur'): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  // Prefer natural deep male / assistant-grade voices across Android, iOS, macOS, Windows
  const deepMale =
    voices.find((v) =>
      language === 'ur'
        ? /rishi|prabhat|google.*india.*male|en-in/i.test(`${v.name} ${v.lang}`)
        : /google uk english male|daniel|aaron|oliver|david|mark|alex|fred/i.test(v.name),
    ) ||
    voices.find((v) => /google uk english male|daniel|david|mark|rishi/i.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(language === 'ur' ? 'en-in' : 'en-us')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
    voices[0];

  return deepMale || null;
}

interface UseUltronVoiceOptions {
  languageMode: LanguageMode;
  onTranscriptFinal: (text: string) => void;
  onInterimText: (text: string) => void;
  onStateChange: (state: AssistantState) => void;
  onError: (message: string) => void;
  onSpeechComplete?: () => void;
  onPermissionDenied?: (message: string) => void;
}

export function useUltronVoice({
  languageMode,
  onTranscriptFinal,
  onInterimText,
  onStateChange,
  onError,
  onSpeechComplete,
  onPermissionDenied,
}: UseUltronVoiceOptions) {
  const audioLevelRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number>(0);
  const synthIntervalRef = useRef<number>(0);
  const speechSafetyTimerRef = useRef<number>(0);
  const speechPulseTimerRef = useRef<number>(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const isStoppingRef = useRef<boolean>(false);
  const latestTranscriptRef = useRef<string>('');
  const playbackTokenRef = useRef<number>(0);
  const unlockedRef = useRef<boolean>(false);

  const callbacksRef = useRef({
    onTranscriptFinal,
    onInterimText,
    onStateChange,
    onError,
    onSpeechComplete,
    onPermissionDenied,
  });
  callbacksRef.current = {
    onTranscriptFinal,
    onInterimText,
    onStateChange,
    onError,
    onSpeechComplete,
    onPermissionDenied,
  };

  const languageModeRef = useRef<LanguageMode>(languageMode);
  languageModeRef.current = languageMode;

  // Preload available speech synthesis voices so first reply is instant
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.getVoices();
    const onVoicesChanged = () => {
      window.speechSynthesis.getVoices();
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', onVoicesChanged);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', onVoicesChanged);
    };
  }, []);

  // Unlock mobile SpeechSynthesis + AudioContext inside a direct user tap gesture
  const ensureAudioContext = useCallback(() => {
    if (typeof window === 'undefined') return null;

    if ('speechSynthesis' in window && !unlockedRef.current) {
      unlockedRef.current = true;
      try {
        const primer = new SpeechSynthesisUtterance('');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {
        // Ignore primer errors
      }
    }

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const stopMetering = useCallback(() => {
    if (meterRafRef.current) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = 0;
    }
    if (synthIntervalRef.current) {
      window.clearInterval(synthIntervalRef.current);
      synthIntervalRef.current = 0;
    }
    if (speechPulseTimerRef.current) {
      window.clearInterval(speechPulseTimerRef.current);
      speechPulseTimerRef.current = 0;
    }
    if (speechSafetyTimerRef.current) {
      window.clearTimeout(speechSafetyTimerRef.current);
      speechSafetyTimerRef.current = 0;
    }
    audioLevelRef.current = 0;
  }, []);

  const stopMediaStream = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    playbackTokenRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // Ignore cancel errors
      }
    }
    stopMetering();
  }, [stopMetering]);

  const stopListening = useCallback(
    (submitRecorded = false) => {
      if (recognitionRef.current) {
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        try {
          if (submitRecorded) {
            rec.stop();
          } else {
            isStoppingRef.current = true;
            rec.abort();
          }
        } catch {
          // Ignore stop errors
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        isStoppingRef.current = !submitRecorded;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          stopMediaStream();
        }
      } else {
        stopMediaStream();
      }
      stopMetering();
    },
    [stopMediaStream, stopMetering],
  );

  const stopAll = useCallback(() => {
    isStoppingRef.current = true;
    stopPlayback();
    stopListening(false);
    latestTranscriptRef.current = '';
    callbacksRef.current.onInterimText('');
    callbacksRef.current.onStateChange('idle');
  }, [stopPlayback, stopListening]);

  const stopAllRef = useRef(stopAll);
  stopAllRef.current = stopAll;

  const startAnalyzerLoop = useCallback((analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / data.length);
      audioLevelRef.current = Math.min(1, rms * 4.2);
      meterRafRef.current = requestAnimationFrame(tick);
    };
    meterRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Instant zero-latency speech using device TTS with word-boundary pulsing & safety timeout
  const speak = useCallback(
    (text: string, language: 'en' | 'ur' = 'en') => {
      const cleaned = text.trim();
      if (!cleaned) {
        callbacksRef.current.onStateChange('idle');
        return;
      }

      stopPlayback();
      const token = playbackTokenRef.current;

      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        callbacksRef.current.onStateChange('idle');
        return;
      }

      const startSpeaking = () => {
        if (playbackTokenRef.current !== token) return;

        const utterance = new SpeechSynthesisUtterance(cleaned);
        utterance.rate = 1.04;
        utterance.pitch = 0.86;
        utterance.lang = language === 'ur' ? 'en-IN' : 'en-US';
        utterance.volume = 1;

        const chosen = pickBestVoice(language);
        if (chosen) {
          utterance.voice = chosen;
        }

        let finished = false;
        const finish = (completedNaturally = false) => {
          if (finished || playbackTokenRef.current !== token) return;
          finished = true;
          stopMetering();
          callbacksRef.current.onStateChange('idle');
          if (completedNaturally) {
            callbacksRef.current.onSpeechComplete?.();
          }
        };

        let boundaryBoost = 0;
        let phase = 0;

        utterance.onstart = () => {
          if (playbackTokenRef.current !== token) return;
          callbacksRef.current.onStateChange('speaking');
          synthIntervalRef.current = window.setInterval(() => {
            phase += 0.45;
            boundaryBoost *= 0.72;
            const wave = 0.34 + Math.abs(Math.sin(phase)) * 0.36;
            audioLevelRef.current = Math.min(1, wave + boundaryBoost);
          }, 60);
        };

        // Pulse sharply on every spoken word boundary
        utterance.onboundary = () => {
          boundaryBoost = 0.42;
        };

        utterance.onend = () => finish(true);
        utterance.onerror = (ev) => {
          const canceled = ev.error === 'interrupted' || ev.error === 'canceled';
          if (!canceled) {
            console.warn('[ULTRON TTS] speechSynthesis warning:', ev.error);
          }
          finish(!canceled);
        };

        callbacksRef.current.onStateChange('speaking');

        // Safety timer so Android Chrome can never leave ULTRON stuck on "Speaking"
        const maxDurationMs = Math.max(4500, Math.min(18000, cleaned.length * 105));
        speechSafetyTimerRef.current = window.setTimeout(() => finish(true), maxDurationMs);

        try {
          window.speechSynthesis.resume();
          window.speechSynthesis.speak(utterance);
        } catch {
          finish(false);
        }
      };

      // Small tick avoids Chrome swallowing utterances right after cancel()
      window.setTimeout(startSpeaking, 35);
    },
    [stopMetering, stopPlayback],
  );

  const startMediaRecorderFallback = useCallback(async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        callbacksRef.current.onError(
          'Microphone is not supported in this browser. You can type below.',
        );
        callbacksRef.current.onStateChange('idle');
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordedChunksRef.current = [];
      isStoppingRef.current = false;

      const ctx = ensureAudioContext();
      if (ctx) {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        source.connect(analyser);
        startAnalyzerLoop(analyser);
      }

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stopMetering();
        stopMediaStream();
        const shouldSend = !isStoppingRef.current;
        isStoppingRef.current = false;
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];

        if (!shouldSend || chunks.length === 0) {
          callbacksRef.current.onInterimText('');
          callbacksRef.current.onStateChange('idle');
          return;
        }

        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        callbacksRef.current.onInterimText('Thinking...');
        callbacksRef.current.onStateChange('thinking');

        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 15000);

        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, mimeType: blob.type || 'audio/webm' }),
            signal: controller.signal,
          });
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            throw new Error(payload.error || `Transcription failed (HTTP ${res.status}).`);
          }
          const data = (await res.json()) as TranscribeApiResponse;
          const text = (data.text || '').trim();
          if (text) {
            callbacksRef.current.onTranscriptFinal(text);
          } else {
            callbacksRef.current.onInterimText('');
            callbacksRef.current.onError('I did not catch that, ADie. Please try again.');
            callbacksRef.current.onStateChange('idle');
          }
        } catch (err) {
          callbacksRef.current.onInterimText('');
          callbacksRef.current.onError(
            err instanceof Error ? err.message : 'Transcription timed out or failed.',
          );
          callbacksRef.current.onStateChange('idle');
        } finally {
          window.clearTimeout(timer);
        }
      };

      callbacksRef.current.onInterimText('Listening... tap Stop when finished');
      callbacksRef.current.onStateChange('listening');
      recorder.start();
    } catch (err) {
      const domErr = err as { name?: string; message?: string };
      const isDenied =
        domErr?.name === 'NotAllowedError' ||
        domErr?.name === 'PermissionDeniedError' ||
        /permission|denied|not allowed/i.test(domErr?.message || '');
      if (isDenied) {
        const msg =
          'Mic permission is blocked in your browser or preview window. Allow microphone access or type your message below.';
        if (callbacksRef.current.onPermissionDenied) {
          callbacksRef.current.onPermissionDenied(msg);
        } else {
          callbacksRef.current.onError(msg);
        }
      } else {
        callbacksRef.current.onError(
          domErr?.message
            ? `Microphone unavailable: ${domErr.message}. You can type below.`
            : 'Microphone unavailable. You can type below.',
        );
      }
      callbacksRef.current.onStateChange('idle');
    }
  }, [ensureAudioContext, startAnalyzerLoop, stopMediaStream, stopMetering]);

  const startListening = useCallback(() => {
    ensureAudioContext();
    stopPlayback();
    stopListening(false);
    isStoppingRef.current = false;
    latestTranscriptRef.current = '';
    callbacksRef.current.onInterimText('');

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      void startMediaRecorderFallback();
      return;
    }

    try {
      const recognition = new Ctor();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = languageModeRef.current === 'en' ? 'en-US' : 'en-IN';

      let phase = 0;
      speechPulseTimerRef.current = window.setInterval(() => {
        phase += 0.3;
        audioLevelRef.current = 0.16 + Math.abs(Math.sin(phase)) * 0.18;
      }, 75);

      recognition.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let i = 0; i < event.results.length; i++) {
          const transcript = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalText += transcript;
          } else {
            interim += transcript;
          }
        }
        const combined = (finalText || interim).trim();
        latestTranscriptRef.current = combined;
        callbacksRef.current.onInterimText(combined);
        if (combined) {
          audioLevelRef.current = Math.min(0.95, 0.38 + (combined.length % 5) * 0.11);
        }
      };

      recognition.onerror = (event) => {
        if (event.error === 'aborted' || isStoppingRef.current) return;
        stopMetering();
        recognitionRef.current = null;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          const msg =
            'Mic permission is blocked in your browser or preview window. Allow microphone access or type your message below.';
          if (callbacksRef.current.onPermissionDenied) {
            callbacksRef.current.onPermissionDenied(msg);
          } else {
            callbacksRef.current.onError(msg);
          }
          callbacksRef.current.onStateChange('idle');
          return;
        }
        if (event.error === 'no-speech') {
          callbacksRef.current.onInterimText('');
          callbacksRef.current.onStateChange('idle');
          return;
        }
        void startMediaRecorderFallback();
      };

      recognition.onend = () => {
        stopMetering();
        recognitionRef.current = null;
        const text = latestTranscriptRef.current.trim();
        latestTranscriptRef.current = '';
        const aborted = isStoppingRef.current;
        isStoppingRef.current = false;

        if (aborted) {
          callbacksRef.current.onInterimText('');
          callbacksRef.current.onStateChange('idle');
          return;
        }

        if (text) {
          callbacksRef.current.onInterimText('Thinking...');
          callbacksRef.current.onStateChange('thinking');
          callbacksRef.current.onTranscriptFinal(text);
        } else {
          callbacksRef.current.onInterimText('');
          callbacksRef.current.onStateChange('idle');
        }
      };

      callbacksRef.current.onStateChange('listening');
      recognition.start();
    } catch {
      stopMetering();
      void startMediaRecorderFallback();
    }
  }, [ensureAudioContext, startMediaRecorderFallback, stopListening, stopMetering, stopPlayback]);

  // Empty dependency array: ONLY tear down audio/mic on actual unmount
  useEffect(() => {
    return () => {
      stopAllRef.current();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  return {
    audioLevelRef,
    ensureAudioContext,
    startListening,
    stopListening,
    stopAll,
    speak,
    isRecorderActive: () =>
      Boolean(mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording'),
  };
}
