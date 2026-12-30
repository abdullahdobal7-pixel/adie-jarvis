import { useState } from 'react';
import { Plus, Trash2, Volume2, X } from 'lucide-react';
import type { ChatMessage, MemoryItem } from '../types';

interface SidePanelProps {
  activeTab: 'history' | 'memory';
  onTabChange: (tab: 'history' | 'memory') => void;
  messages: ChatMessage[];
  memories: MemoryItem[];
  onReplayMessage: (message: ChatMessage) => void;
  onAddMemory: (fact: string) => void;
  onDeleteMemory: (id: string) => void;
  onRequestClearMemory: () => void;
  onCloseMobile?: () => void;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function SidePanel({
  activeTab,
  onTabChange,
  messages,
  memories,
  onReplayMessage,
  onAddMemory,
  onDeleteMemory,
  onRequestClearMemory,
  onCloseMobile,
}: SidePanelProps) {
  const [newFact, setNewFact] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFact.trim();
    if (!cleaned) return;
    onAddMemory(cleaned);
    setNewFact('');
  };

  return (
    <div className="flex flex-col h-full bg-[#0c0c10]">
      {/* Drag handle on mobile sheet */}
      {onCloseMobile && (
        <div className="flex justify-center pt-2.5 pb-1 lg:hidden">
          <div className="w-10 h-1 rounded-full bg-white/15" />
        </div>
      )}

      {/* Header with segmented History / Memory tabs */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/8">
        <div
          role="tablist"
          aria-label="Assistant panels"
          className="flex items-center gap-1 p-1 rounded-xl bg-[#14141a]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => onTabChange('history')}
            className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-[#dc1428] text-white'
                : 'text-[#9e9eae] hover:text-white'
            }`}
          >
            History ({messages.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'memory'}
            onClick={() => onTabChange('memory')}
            className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'memory'
                ? 'bg-[#dc1428] text-white'
                : 'text-[#9e9eae] hover:text-white'
            }`}
          >
            Memory ({memories.length})
          </button>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close panel"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#a0a0b0] hover:text-white hover:bg-white/6 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto ultron-scroll px-4 py-4">
        {activeTab === 'history' ? (
          messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
              <p className="text-sm font-medium text-[#d4d4de]">No conversations yet</p>
              <p className="text-xs text-[#8f8f9e] mt-1">
                Tap Talk and say hello to ULTRON in English or Roman Urdu.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1 px-1 text-[11px] text-[#8a8a99]">
                    <span className="font-medium text-[#c4c4d0]">
                      {msg.role === 'user' ? 'ADie' : 'ULTRON'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatTime(msg.timestamp)}</span>
                    {msg.role === 'assistant' && msg.language && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.language === 'ur' ? 'Roman Urdu' : 'English'}</span>
                      </>
                    )}
                  </div>

                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#1a1a22] text-[#f2f2f5] rounded-tr-md'
                        : 'bg-[#130a0c] text-[#f5f2f3] border border-[#ff2436]/20 rounded-tl-md'
                    }`}
                  >
                    <p>{msg.text}</p>
                    {msg.role === 'assistant' && (
                      <div className="mt-2 pt-2 border-t border-white/6 flex justify-end">
                        <button
                          type="button"
                          onClick={() => onReplayMessage(msg)}
                          className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg text-xs text-[#d6a2a7] hover:text-white hover:bg-[#ff2436]/15 transition-colors cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Replay</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="space-y-4">
            <form onSubmit={handleAdd} className="flex items-center gap-2">
              <input
                type="text"
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
                placeholder="Save a fact about ADie..."
                maxLength={140}
                className="flex-1 min-h-[44px] rounded-xl bg-[#14141a] border border-white/10 px-3.5 text-sm text-[#f2f2f5] placeholder:text-[#7c7c8c] focus:outline-none focus:border-[#ff2436]/60 transition-colors"
              />
              <button
                type="submit"
                aria-label="Add memory"
                disabled={!newFact.trim()}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#dc1428] text-white hover:bg-[#ff2436] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            {memories.length === 0 ? (
              <div className="py-10 text-center px-4">
                <p className="text-sm font-medium text-[#d4d4de]">Memory is empty</p>
                <p className="text-xs text-[#8f8f9e] mt-1.5 leading-relaxed">
                  Tell ULTRON your preferences, goals, or routines — facts are saved locally on
                  this device automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/7 border-t border-b border-white/7">
                {memories.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-[#ebeaf0] leading-snug">{item.fact}</p>
                      <p className="text-[11px] text-[#838394] mt-1 font-mono-tabular">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteMemory(item.id)}
                      aria-label={`Remove memory: ${item.fact}`}
                      className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-lg text-[#8c8c9c] hover:text-[#ff4554] hover:bg-[#ff2436]/10 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {memories.length > 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onRequestClearMemory}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 text-xs font-medium text-[#e09ca2] hover:bg-[#ff2436]/10 hover:border-[#ff2436]/30 transition-colors cursor-pointer"
                >
                  Clear All Memory
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
