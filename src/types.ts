export type AssistantState = 'idle' | 'listening' | 'thinking' | 'speaking';

export type LanguageMode = 'auto' | 'en' | 'ur';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language?: 'en' | 'ur';
  timestamp: number;
}

export interface MemoryItem {
  id: string;
  fact: string;
  createdAt: number;
}

export interface ChatApiResponse {
  reply: string;
  language: 'en' | 'ur';
  newMemories: string[];
}

export interface TtsApiResponse {
  audioBase64: string;
  mimeType: string;
}

export interface TranscribeApiResponse {
  text: string;
}
