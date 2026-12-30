import { useEffect, useRef } from 'react';
import type { AssistantState } from '../types';

interface UltronCoreProps {
  state: AssistantState;
  audioLevelRef: React.MutableRefObject<number>;
  onToggle: () => void;
}

const STATE_LABELS: Record<AssistantState, string> = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking...',
  speaking: 'Speaking',
};

const STATE_SUBTEXT: Record<AssistantState, string> = {
  idle: 'Tap core or press Talk',
  listening: 'Speak now, ADie',
  thinking: 'Thinking...',
  speaking: 'Tap core to stop',
};

export function UltronCore({ state, audioLevelRef, onToggle }: UltronCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AssistantState>(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let animId = 0;
    let time = 0;
    let smoothLevel = 0;
    let width = 0;
    let height = 0;
    const barCount = 40;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      width = rect.width;
      height = rect.height;
      // Cap DPR at 1.5 for crisp visuals without draining mobile GPUs
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let lastFrame = performance.now();

    const draw = (now: number) => {
      animId = requestAnimationFrame(draw);

      const currentState = stateRef.current;
      const minDelta = currentState === 'idle' ? 33 : 16; // ~30fps idle, 60fps active
      const elapsed = now - lastFrame;
      if (elapsed < minDelta) return;

      const dt = Math.min(elapsed / 1000, 0.05);
      lastFrame = now;

      if (!width || !height) return;

      const cx = width / 2;
      const cy = height / 2;
      const baseRadius = Math.min(width, height) * 0.275;

      const targetLevel = Math.max(0, Math.min(1, audioLevelRef.current));
      const smoothing = targetLevel > smoothLevel ? 0.36 : 0.16;
      smoothLevel += (targetLevel - smoothLevel) * smoothing;

      const speedMult =
        currentState === 'thinking'
          ? 2.4
          : currentState === 'speaking'
            ? 1.6 + smoothLevel * 1.1
            : currentState === 'listening'
              ? 1.25 + smoothLevel * 0.7
              : 0.4;
      time += prefersReducedMotion ? dt * 0.12 : dt * speedMult;

      ctx.clearRect(0, 0, width, height);

      const breath = prefersReducedMotion
        ? 0
        : currentState === 'speaking'
          ? Math.sin(time * 4.2) * 0.025 + smoothLevel * 0.11
          : currentState === 'listening'
            ? Math.sin(time * 2.8) * 0.02 + smoothLevel * 0.08
            : currentState === 'thinking'
              ? Math.sin(time * 3.5) * 0.022
              : Math.sin(time * 1.8) * 0.014;

      const coreRadius = baseRadius * (1 + breath);

      // 1. Cheap GPU-friendly radial glow bloom (no slow shadowBlur!)
      const bloomRadius =
        baseRadius *
        (currentState === 'speaking'
          ? 2.0 + smoothLevel * 0.4
          : currentState === 'listening'
            ? 1.8 + smoothLevel * 0.25
            : 1.55);
      const bloomAlpha =
        currentState === 'speaking'
          ? 0.4 + smoothLevel * 0.28
          : currentState === 'listening'
            ? 0.3 + smoothLevel * 0.2
            : currentState === 'thinking'
              ? 0.26
              : 0.18;

      const bloom = ctx.createRadialGradient(cx, cy, coreRadius * 0.3, cx, cy, bloomRadius);
      bloom.addColorStop(0, `rgba(255, 36, 54, ${bloomAlpha})`);
      bloom.addColorStop(0.5, `rgba(180, 12, 30, ${bloomAlpha * 0.38})`);
      bloom.addColorStop(1, 'rgba(7, 7, 9, 0)');
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(cx, cy, bloomRadius, 0, Math.PI * 2);
      ctx.fill();

      // 2. Single lightweight outer orbit ring
      ctx.strokeStyle =
        currentState === 'idle' ? 'rgba(255, 255, 255, 0.09)' : 'rgba(255, 48, 66, 0.26)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius * 1.46, 0, Math.PI * 2);
      ctx.stroke();

      // 3. Lightweight radial bars (40 bars, zero extra allocations)
      const tickBaseR = baseRadius * 1.24;
      ctx.lineCap = 'round';
      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        let energy = 0.06;
        if (currentState === 'speaking') {
          energy =
            (0.14 + smoothLevel * 0.82) *
            (0.45 + 0.55 * Math.abs(Math.sin(i * 0.45 + time * 3.8)));
        } else if (currentState === 'listening') {
          energy =
            (0.08 + smoothLevel * 0.72) *
            (0.4 + 0.6 * Math.abs(Math.sin(i * 0.38 + time * 2.5)));
        } else if (currentState === 'thinking') {
          const sweep = Math.max(0, Math.sin(angle - time * 2.2));
          energy = 0.1 + sweep * sweep * 0.42;
        }

        const len = 3 + energy * (baseRadius * 0.3);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        ctx.strokeStyle =
          currentState === 'idle'
            ? 'rgba(255, 40, 56, 0.26)'
            : `rgba(255, 46, 62, ${0.38 + energy * 0.6})`;
        ctx.lineWidth = i % 5 === 0 ? 2 : 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + cos * tickBaseR, cy + sin * tickBaseR);
        ctx.lineTo(cx + cos * (tickBaseR + len), cy + sin * (tickBaseR + len));
        ctx.stroke();
      }

      // 4. Clean rotating segmented reactor ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(time * 0.55);
      ctx.strokeStyle =
        currentState === 'idle' ? 'rgba(255, 42, 60, 0.48)' : 'rgba(255, 62, 76, 0.9)';
      ctx.lineWidth = 2;
      for (let s = 0; s < 3; s++) {
        const start = s * ((Math.PI * 2) / 3) + 0.2;
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius * 1.14, start, start + Math.PI * 0.42);
        ctx.stroke();
      }
      ctx.restore();

      // 5. Outer soft halo stroke + sharp glowing crimson core ring
      ctx.strokeStyle = `rgba(255, 36, 54, ${currentState === 'speaking' ? 0.38 : 0.2})`;
      ctx.lineWidth = currentState === 'speaking' ? 10 : 7;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle =
        currentState === 'speaking'
          ? '#ff4d5c'
          : currentState === 'listening'
            ? '#ff3344'
            : '#e6192d';
      ctx.lineWidth = currentState === 'speaking' ? 3.5 + smoothLevel * 1.8 : 3;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.stroke();

      // 6. Inner luminous plasma disc
      const innerGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius * 0.94);
      const hotCenter =
        currentState === 'speaking'
          ? 0.92
          : currentState === 'listening'
            ? 0.78
            : currentState === 'thinking'
              ? 0.68
              : 0.52;
      innerGrad.addColorStop(0, `rgba(255, 225, 225, ${hotCenter})`);
      innerGrad.addColorStop(0.22, `rgba(255, 38, 56, ${hotCenter})`);
      innerGrad.addColorStop(0.55, 'rgba(155, 10, 24, 0.78)');
      innerGrad.addColorStop(1, 'rgba(10, 10, 14, 0.96)');

      ctx.fillStyle = innerGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 0.93, 0, Math.PI * 2);
      ctx.fill();
    };

    animId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
    };
  }, [audioLevelRef]);

  return (
    <div className="flex flex-col items-center justify-center select-none">
      <button
        type="button"
        onClick={onToggle}
        aria-label={
          state === 'listening' || state === 'speaking'
            ? 'Stop ULTRON'
            : 'Talk to ULTRON'
        }
        className="group relative flex items-center justify-center w-[268px] h-[268px] sm:w-[310px] sm:h-[310px] lg:w-[350px] lg:h-[350px] rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff2436] focus-visible:ring-offset-4 focus-visible:ring-offset-[#070709] cursor-pointer active:scale-[0.98] transition-transform duration-150"
      >
        <canvas ref={canvasRef} className="w-full h-full pointer-events-none" />
      </button>

      <div className="mt-2 flex flex-col items-center gap-1 text-center">
        <span
          className={`font-display text-sm font-semibold tracking-[0.2em] uppercase transition-colors duration-150 ${
            state === 'idle' ? 'text-[#c9c9d4]' : 'text-[#ff4554]'
          }`}
        >
          {STATE_LABELS[state]}
        </span>
        <span className="text-xs text-[#8f8f9e]">{STATE_SUBTEXT[state]}</span>
      </div>
    </div>
  );
}
