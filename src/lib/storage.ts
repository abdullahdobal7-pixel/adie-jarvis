import type { ChatMessage, LanguageMode, MemoryItem } from '../types';

const HISTORY_KEY = 'ultron_chat_history_v1';
const MEMORY_KEY = 'ultron_memory_v1';
const LANG_KEY = 'ultron_language_mode_v1';

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome-initial',
  role: 'assistant',
  text: 'Online hoon ADie, late nahi hua. Bolo kya scene hai?',
  language: 'ur',
  timestamp: Date.now(),
};

export function loadHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [WELCOME_MESSAGE];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [WELCOME_MESSAGE];
    return parsed.filter(
      (m): m is ChatMessage =>
        m &&
        typeof m.id === 'string' &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.text === 'string' &&
        typeof m.timestamp === 'number',
    );
  } catch {
    return [WELCOME_MESSAGE];
  }
}

export function saveHistory(messages: ChatMessage[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-80)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadMemories(): MemoryItem[] {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MemoryItem =>
        item &&
        typeof item.id === 'string' &&
        typeof item.fact === 'string' &&
        typeof item.createdAt === 'number',
    );
  } catch {
    return [];
  }
}

export function saveMemories(items: MemoryItem[]): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(items.slice(-60)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAllMemoryStorage(): void {
  try {
    localStorage.removeItem(MEMORY_KEY);
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadLanguageMode(): LanguageMode {
  try {
    const raw = localStorage.getItem(LANG_KEY);
    if (raw === 'en' || raw === 'ur' || raw === 'auto') return raw;
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveLanguageMode(mode: LanguageMode): void {
  try {
    localStorage.setItem(LANG_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

const CONTINUOUS_KEY = 'ultron_continuous_mode_v1';

export function loadContinuousMode(): boolean {
  try {
    const raw = localStorage.getItem(CONTINUOUS_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveContinuousMode(enabled: boolean): void {
  try {
    localStorage.setItem(CONTINUOUS_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function mergeUniqueMemories(
  existing: MemoryItem[],
  incomingFacts: string[],
): MemoryItem[] {
  if (incomingFacts.length === 0) return existing;
  const seen = new Set(existing.map((m) => m.fact.toLowerCase().trim()));
  const next = [...existing];
  for (const raw of incomingFacts) {
    const cleaned = raw.trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    next.push({
      id: makeId('mem'),
      fact: cleaned,
      createdAt: Date.now(),
    });
  }
  return next;
}
