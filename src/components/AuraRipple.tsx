import { useEffect, useRef, useState } from 'react';

export type AuraRippleTone = 'cta' | 'receive' | 'expenses' | 'waiting' | 'pin' | 'ghost';

interface RippleWave {
  id: number;
  x: number;
  y: number;
  size: number;
}

interface AuraRippleProps {
  tone?: AuraRippleTone;
  onPulse?: (relX: number) => void;
}

/**
 * Point-of-touch luminous radial ripple (Aura Dark v6).
 * Attaches passively to its positioned parent element and renders a clipped
 * radial glow wave at the exact pointer contact coordinate, replacing the
 * default Android WebView blue tap highlight.
 */
export function AuraRipple({ tone = 'ghost', onPulse }: AuraRippleProps) {
  const layerRef = useRef<HTMLSpanElement | null>(null);
  const nextIdRef = useRef(1);
  const timersRef = useRef<number[]>([]);
  const onPulseRef = useRef(onPulse);
  onPulseRef.current = onPulse;
  const [ripples, setRipples] = useState<RippleWave[]>([]);

  useEffect(() => {
    const layer = layerRef.current;
    const host = layer?.parentElement;
    if (!host) return;

    const spawnAt = (x: number, y: number, rect: DOMRect) => {
      const relX = rect.width > 0 ? Math.min(1, Math.max(0, x / rect.width)) : 0.5;
      onPulseRef.current?.(relX);

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }

      const maxDx = Math.max(x, rect.width - x);
      const maxDy = Math.max(y, rect.height - y);
      const diameter = Math.max(56, Math.hypot(maxDx, maxDy) * 2.25);
      const id = nextIdRef.current++;

      setRipples((prev) => [...prev.slice(-3), { id, x, y, size: diameter }]);

      const timer = window.setTimeout(() => {
        setRipples((prev) => prev.filter((item) => item.id !== id));
        timersRef.current = timersRef.current.filter((t) => t !== timer);
      }, 600);
      timersRef.current.push(timer);
    };

    const isHostDisabled = () =>
      host.matches(':disabled') || host.getAttribute('aria-disabled') === 'true';

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button > 0 || isHostDisabled()) return;
      const rect = host.getBoundingClientRect();
      spawnAt(e.clientX - rect.left, e.clientY - rect.top, rect);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat || isHostDisabled()) return;
      const rect = host.getBoundingClientRect();
      spawnAt(rect.width * 0.5, rect.height * 0.5, rect);
    };

    host.addEventListener('pointerdown', handlePointerDown, { passive: true });
    host.addEventListener('keydown', handleKeyDown);

    return () => {
      host.removeEventListener('pointerdown', handlePointerDown);
      host.removeEventListener('keydown', handleKeyDown);
      for (const t of timersRef.current) {
        window.clearTimeout(t);
      }
      timersRef.current = [];
    };
  }, []);

  return (
    <span
      ref={layerRef}
      className={`aura-ripple-layer is-${tone}`}
      aria-hidden="true"
    >
      {ripples.map((wave) => (
        <span
          key={wave.id}
          className="aura-ripple-wave"
          style={{
            left: `${wave.x}px`,
            top: `${wave.y}px`,
            width: `${wave.size}px`,
            height: `${wave.size}px`
          }}
        />
      ))}
    </span>
  );
}
