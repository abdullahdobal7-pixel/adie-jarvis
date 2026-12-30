import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const GEMINI_KEY = process.env.API_KEY || process.env.GEMINI_API_KEY || '';

// Fastest available flash model (no thinking overhead at thinking_level: "minimal")
const CHAT_MODEL = 'gemini-3.5-flash-lite';
const API_TIMEOUT_MS = 15000;

// Shared Gemini client for fast unary text replies and background memory extraction
const ai = new GoogleGenAI({
  apiKey: GEMINI_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for TTS and audio transcription
const audioAi = new GoogleGenAI({
  apiKey: GEMINI_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface IncomingHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

interface ChatRequestBody {
  message?: string;
  history?: IncomingHistoryItem[];
  memory?: string[];
  languageMode?: 'auto' | 'en' | 'ur';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function getApiErrorPayload(error: unknown): { status: number; message: string } {
  const err = error as { status?: number; code?: number; message?: string };
  const rawMessage = err?.message || 'Unexpected Gemini API error.';
  const status =
    typeof err?.status === 'number'
      ? err.status
      : typeof err?.code === 'number'
        ? err.code
        : 500;

  if (rawMessage.includes('timed out')) {
    return { status: 504, message: rawMessage };
  }
  if (
    status === 403 ||
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('API_KEY_INVALID')
  ) {
    return {
      status: status === 403 ? 403 : 400,
      message: `Gemini API key error (${status}): Check Settings > Secrets. ${rawMessage}`,
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: `Gemini quota/rate limit (429): ${rawMessage}`,
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: rawMessage,
  };
}

function detectLanguage(text: string, mode: 'auto' | 'en' | 'ur'): 'en' | 'ur' {
  if (mode === 'ur') return 'ur';
  if (mode === 'en') return 'en';
  return /\b(kya|hai|hain|hoon|mein|aap|tum|kaise|batao|karo|karna|theek|salam|walaikum|accha|bhai|nahi|yaar|mera|meri|mere|bohat|aur|ko|ka|ki|ke|se|par|haan|ji)\b/i.test(
    text,
  )
    ? 'ur'
    : 'en';
}

function buildSystemInstruction(memories: string[], languageMode: 'auto' | 'en' | 'ur'): string {
  const memoryBlock =
    memories.length > 0
      ? memories.map((m, idx) => `${idx + 1}. ${m}`).join('\n')
      : 'Abhi kuch save nahi hai.';

  const languageRule =
    languageMode === 'en'
      ? 'Reply in crisp, natural English with slight loyal attitude.'
      : 'Always reply in smooth Roman Urdu mixed with natural English (Latin script ONLY — NEVER Arabic/Urdu script).';

  return [
    'You are ULTRON, ADie\'s loyal personal AI assistant.',
    'STRICT identity rule: NEVER say you are Gemini, Google, or a language model. You are ONLY ULTRON, built for ADie.',
    'Name rule: ALWAYS call the user "ADie". NEVER call the user "sir", "boss", or "user".',
    'Tone: Loyal personal assistant with thoda sharp attitude, witty confidence, zero cringe, always respectful to ADie.',
    'Length rule: STRICTLY 1 to 2 short, direct, fast lines. No long lectures, no markdown, no bullets, no asterisks, no emojis. Plain spoken text only.',
    languageRule,
    '',
    'Memory rules:',
    '- When ADie says "yaad kar lo", "yaad rakh lo", or "yaad rakho" with a task or fact, confirm briefly with attitude that it is locked in memory.',
    '- When ADie asks "kya yaad hai" (or asks what you remember), list the saved memories below concisely in Roman Urdu/English. If none are saved, tell ADie honestly nothing is saved yet.',
    '',
    'ADie\'s saved tasks and facts (use naturally when relevant):',
    memoryBlock,
  ].join('\n');
}

const app = express();
app.use(express.json({ limit: '12mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    model: CHAT_MODEL,
    hasApiKey: Boolean(process.env.API_KEY || process.env.GEMINI_API_KEY),
  });
});

// Fast non-streaming chat endpoint with 15s hard timeout
app.post('/api/chat', async (req: Request, res: Response) => {
  if (!GEMINI_KEY) {
    res.status(500).json({
      error: 'Gemini API key is missing (API_KEY / GEMINI_API_KEY). Check Settings > Secrets.',
    });
    return;
  }

  const body = req.body as ChatRequestBody;
  const userMessage = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!userMessage) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  const rawHistory = Array.isArray(body.history)
    ? body.history
        .filter(
          (item) =>
            item &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0,
        )
        .slice(-8)
    : [];

  const firstUserIdx = rawHistory.findIndex((item) => item.role === 'user');
  const history = firstUserIdx >= 0 ? rawHistory.slice(firstUserIdx) : [];

  const memory = Array.isArray(body.memory)
    ? body.memory
        .filter((m) => typeof m === 'string' && m.trim().length > 0)
        .slice(-25)
    : [];

  const languageMode: 'auto' | 'en' | 'ur' =
    body.languageMode === 'en' || body.languageMode === 'ur' ? body.languageMode : 'auto';

  const conversationInput = [
    ...history.map((item) =>
      item.role === 'user'
        ? {
            type: 'user_input' as const,
            content: [{ type: 'text' as const, text: item.text.trim() }],
          }
        : {
            type: 'model_output' as const,
            content: [{ type: 'text' as const, text: item.text.trim() }],
          },
    ),
    {
      type: 'user_input' as const,
      content: [{ type: 'text' as const, text: userMessage }],
    },
  ];

  const startedAt = Date.now();
  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: CHAT_MODEL,
        input: conversationInput,
        system_instruction: buildSystemInstruction(memory, languageMode),
        generation_config: {
          thinking_level: 'minimal',
          max_output_tokens: 150,
        },
        store: false,
      }),
      API_TIMEOUT_MS,
      'Gemini chat request',
    );

    const reply = (interaction.output_text || '').replace(/[*_`#]/g, '').trim();
    if (!reply) {
      res.status(502).json({ error: 'Gemini returned an empty reply.' });
      return;
    }

    const language = detectLanguage(reply, languageMode);
    console.log(`[ULTRON /api/chat] OK in ${Date.now() - startedAt}ms (${CHAT_MODEL})`);
    res.json({ reply, language });
  } catch (error) {
    const payload = getApiErrorPayload(error);
    console.error(`[ULTRON /api/chat] Error after ${Date.now() - startedAt}ms:`, payload.message);
    if (!res.headersSent) {
      res.status(payload.status).json({ error: payload.message });
    }
  }
});

// Background memory extraction (never blocks chat reply)
app.post('/api/memory', async (req: Request, res: Response) => {
  if (!GEMINI_KEY) {
    res.json({ newMemories: [] });
    return;
  }

  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const existing = Array.isArray(req.body?.memory)
    ? req.body.memory.filter((m: unknown): m is string => typeof m === 'string').slice(-25)
    : [];

  if (!message || message.length < 8) {
    res.json({ newMemories: [] });
    return;
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: CHAT_MODEL,
        input: `Existing memories:\n${existing.join('\n') || 'None'}\n\nLatest user message:\n"${message}"`,
        system_instruction:
          'Extract ONLY durable personal facts, preferences, routines, or goals about ADie. Short third-person facts (e.g. "ADie lives in Lahore"). Skip greetings and questions. Return empty array if none.',
        generation_config: {
          thinking_level: 'minimal',
          max_output_tokens: 150,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              newMemories: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['newMemories'],
          },
        },
        store: false,
      }),
      API_TIMEOUT_MS,
      'Memory extraction',
    );

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      newMemories?: unknown;
    };
    const newMemories = Array.isArray(parsed.newMemories)
      ? parsed.newMemories
          .filter((item): item is string => typeof item === 'string' && item.trim().length >= 4)
          .map((item) => item.trim().slice(0, 140))
          .slice(0, 3)
      : [];

    res.json({ newMemories });
  } catch (error) {
    console.error('[ULTRON /api/memory] Error:', error instanceof Error ? error.message : error);
    res.json({ newMemories: [] });
  }
});

// Text-to-speech endpoint powered by Gemini 3.8 Flash Lite TTS with 15s timeout
app.post('/api/tts', async (req: Request, res: Response) => {
  if (!GEMINI_KEY) {
    res.status(500).json({
      error: 'Gemini API key is missing (API_KEY / GEMINI_API_KEY). Check Settings > Secrets.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const language = req.body?.language === 'ur' ? 'ur' : 'en';

  if (!text) {
    res.status(400).json({ error: 'Text is required for speech synthesis.' });
    return;
  }

  try {
    const interaction = await withTimeout(
      audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: text.slice(0, 500),
            annotations: [
              {
                type: 'speech_metadata',
                style:
                  language === 'ur'
                    ? 'Calm, deep, crisp AI assistant voice speaking clear Roman Urdu and English briskly.'
                    : 'Calm, deep, crisp AI assistant voice. Brisk, confident, clear diction.',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              voice: 'Charon',
            },
          ],
        },
        store: false,
      }),
      API_TIMEOUT_MS,
      'Gemini TTS request',
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No audio was returned by TTS.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (error) {
    const payload = getApiErrorPayload(error);
    console.error('[ULTRON /api/tts] Error:', payload.message);
    if (!res.headersSent) {
      res.status(payload.status).json({ error: payload.message });
    }
  }
});

// Fallback audio transcription for browsers without Web Speech API
app.post('/api/transcribe', async (req: Request, res: Response) => {
  if (!GEMINI_KEY) {
    res.status(500).json({
      error: 'Gemini API key is missing (API_KEY / GEMINI_API_KEY). Check Settings > Secrets.',
    });
    return;
  }

  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
  const mimeType =
    typeof req.body?.mimeType === 'string' && req.body.mimeType.startsWith('audio/')
      ? req.body.mimeType.split(';')[0]
      : 'audio/webm';

  if (!audioBase64) {
    res.status(400).json({ error: 'Audio data is required.' });
    return;
  }

  try {
    const interaction = await withTimeout(
      audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe this spoken audio accurately. If Urdu or Hindi mixed with English, write cleanly in Roman Urdu (Latin script) or English. Return only the spoken words.',
          },
        ],
        store: false,
      }),
      API_TIMEOUT_MS,
      'Audio transcription',
    );

    res.json({ text: (interaction.output_text || '').trim() });
  } catch (error) {
    const payload = getApiErrorPayload(error);
    console.error('[ULTRON /api/transcribe] Error:', payload.message);
    if (!res.headersSent) {
      res.status(payload.status).json({ error: payload.message });
    }
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const clientDir = fs.existsSync(path.resolve(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, 'dist');
    app.use(express.static(clientDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ULTRON server listening on http://localhost:${PORT} (${CHAT_MODEL})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ULTRON server:', err);
  process.exit(1);
});
