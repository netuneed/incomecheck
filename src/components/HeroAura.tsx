import { useEffect, useRef } from 'react';
import type { HeroAnimationMode, ThemeId } from '../types/finance';

interface HeroAuraProps {
  mode: HeroAnimationMode;
  theme: ThemeId;
  pointerEnergy?: number;
  pointerX?: number;
  pulseSeq?: number;
  paused?: boolean;
}

const TARGET_FPS = 26;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
const IDLE_SLEEP_MS = 10_000;

interface CachedWaveGradients {
  axis: CanvasGradient;
  ribbons: Array<{
    stroke: CanvasGradient;
    glow: CanvasGradient | null;
  }>;
}

/**
 * Optimized Hero motion layer (26 FPS cap, zero ctx.shadowBlur, cached gradients,
 * auto-sleep after 10s idle, pauses on document.hidden or open sheets).
 */
export function HeroAura({
  mode,
  theme,
  pointerEnergy = 0,
  pointerX = 0.5,
  pulseSeq = 0,
  paused = false
}: HeroAuraProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({ energy: pointerEnergy, x: pointerX, phaseKick: 0 });
  const pausedRef = useRef(paused);
  const wakeFnRef = useRef<(() => void) | null>(null);

  pausedRef.current = paused;

  useEffect(() => {
    if (pointerEnergy > 0) {
      pointerRef.current.energy = Math.min(1.6, Math.max(pointerRef.current.energy, pointerEnergy));
      pointerRef.current.x = pointerX;
    }
    if (pulseSeq > 0) {
      wakeFnRef.current?.();
    }
  }, [pointerEnergy, pointerX, pulseSeq]);

  useEffect(() => {
    if (!paused) {
      wakeFnRef.current?.();
    }
  }, [paused]);

  useEffect(() => {
    if (mode === 'off') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;

    let width = 0;
    let height = 0;
    let waveGradients: CachedWaveGradients | null = null;
    let silkGradients: CanvasGradient[] = [];

    const buildWaveGradients = () => {
      const isSwiss = theme === 'swiss';
      const midY = height * 0.5;
      const axis = ctx.createLinearGradient(0, midY, width, midY);
      axis.addColorStop(0, 'rgba(230, 215, 168, 0)');
      axis.addColorStop(0.14, isSwiss ? 'rgba(239, 236, 228, 0.14)' : 'rgba(230, 215, 168, 0.18)');
      axis.addColorStop(0.5, isSwiss ? 'rgba(239, 236, 228, 0.36)' : 'rgba(230, 215, 168, 0.36)');
      axis.addColorStop(0.86, isSwiss ? 'rgba(239, 236, 228, 0.14)' : 'rgba(230, 215, 168, 0.18)');
      axis.addColorStop(1, 'rgba(230, 215, 168, 0)');

      const ribbonSpecs = isSwiss
        ? [
            {
              colors: [
                'rgba(255, 85, 0, 0)',
                'rgba(255, 85, 0, 0.72)',
                'rgba(239, 236, 228, 0.92)',
                'rgba(255, 85, 0, 0.72)',
                'rgba(255, 85, 0, 0)'
              ],
              glow: [
                'rgba(255, 85, 0, 0)',
                'rgba(255, 85, 0, 0.14)',
                'rgba(255, 85, 0, 0.24)',
                'rgba(255, 85, 0, 0.14)',
                'rgba(255, 85, 0, 0)'
              ]
            },
            {
              colors: [
                'rgba(239, 236, 228, 0)',
                'rgba(239, 236, 228, 0.36)',
                'rgba(239, 236, 228, 0.54)',
                'rgba(239, 236, 228, 0.36)',
                'rgba(239, 236, 228, 0)'
              ],
              glow: null
            }
          ]
        : [
            {
              colors: [
                'rgba(230, 215, 168, 0)',
                'rgba(230, 215, 168, 0.65)',
                'rgba(255, 251, 240, 0.98)',
                'rgba(230, 215, 168, 0.65)',
                'rgba(230, 215, 168, 0)'
              ],
              glow: [
                'rgba(230, 215, 168, 0)',
                'rgba(230, 215, 168, 0.12)',
                'rgba(230, 215, 168, 0.24)',
                'rgba(230, 215, 168, 0.12)',
                'rgba(230, 215, 168, 0)'
              ]
            },
            {
              colors: [
                'rgba(255, 255, 255, 0)',
                'rgba(230, 215, 168, 0.3)',
                'rgba(255, 255, 255, 0.62)',
                'rgba(230, 215, 168, 0.3)',
                'rgba(255, 255, 255, 0)'
              ],
              glow: [
                'rgba(138, 185, 158, 0)',
                'rgba(138, 185, 158, 0.08)',
                'rgba(138, 185, 158, 0.14)',
                'rgba(138, 185, 158, 0.08)',
                'rgba(138, 185, 158, 0)'
              ]
            },
            {
              colors: [
                'rgba(230, 215, 168, 0)',
                'rgba(230, 215, 168, 0.16)',
                'rgba(255, 255, 255, 0.3)',
                'rgba(230, 215, 168, 0.16)',
                'rgba(230, 215, 168, 0)'
              ],
              glow: null
            }
          ];

      const ribbons = ribbonSpecs.map((spec) => {
        const stroke = ctx.createLinearGradient(0, 0, width, 0);
        stroke.addColorStop(0, spec.colors[0]);
        stroke.addColorStop(0.1, spec.colors[1]);
        stroke.addColorStop(0.5, spec.colors[2]);
        stroke.addColorStop(0.9, spec.colors[3]);
        stroke.addColorStop(1, spec.colors[4]);

        let glow: CanvasGradient | null = null;
        if (spec.glow) {
          glow = ctx.createLinearGradient(0, 0, width, 0);
          glow.addColorStop(0, spec.glow[0]);
          glow.addColorStop(0.14, spec.glow[1]);
          glow.addColorStop(0.5, spec.glow[2]);
          glow.addColorStop(0.86, spec.glow[3]);
          glow.addColorStop(1, spec.glow[4]);
        }
        return { stroke, glow };
      });

      waveGradients = { axis, ribbons };
    };

    const buildSilkGradients = () => {
      const isSwiss = theme === 'swiss';
      const strands = 7;
      const grads: CanvasGradient[] = [];
      for (let i = 0; i < strands; i += 1) {
        const ratio = i / (strands - 1);
        const grad = ctx.createLinearGradient(0, 0, width, height);
        if (isSwiss) {
          grad.addColorStop(0, 'rgba(239, 236, 228, 0)');
          grad.addColorStop(0.5, `rgba(255, 85, 0, ${(0.08 + ratio * 0.09).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(239, 236, 228, 0)');
        } else {
          grad.addColorStop(0, 'rgba(223, 159, 202, 0)');
          grad.addColorStop(0.32, `rgba(223, 159, 202, ${(0.09 + (1 - ratio) * 0.1).toFixed(3)})`);
          grad.addColorStop(0.62, `rgba(212, 131, 120, ${(0.08 + ratio * 0.09).toFixed(3)})`);
          grad.addColorStop(0.84, `rgba(138, 185, 158, ${(0.09 + ratio * 0.08).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(138, 185, 158, 0)');
        }
        grads.push(grad);
      }
      silkGradients = grads;
    };

    const rebuildGradients = () => {
      if (width <= 0 || height <= 0) return;
      if (mode === 'waves') buildWaveGradients();
      if (mode === 'silk') buildSilkGradients();
    };

    let rafId = 0;
    let disposed = false;
    let phaseTime = 0;
    let lastDrawTime = performance.now();
    let lastActivityAt = lastDrawTime;

    const drawWaves = (t: number, dt: number) => {
      if (!waveGradients) buildWaveGradients();
      if (!waveGradients) return;

      ctx.clearRect(0, 0, width, height);
      const isSwiss = theme === 'swiss';
      const energy = pointerRef.current.energy;
      const focusX = pointerRef.current.x;

      pointerRef.current.phaseKick += energy * dt * 2.0;
      pointerRef.current.energy *= Math.exp(-3.2 * dt);
      if (pointerRef.current.energy < 0.004) {
        pointerRef.current.energy = 0;
      }

      const boost = 1 + energy * 0.52;
      const phaseExtra = pointerRef.current.phaseKick;
      const midY = height * 0.5;
      const baseScale = Math.min(1, height / 64);

      const ribbons = isSwiss
        ? [
            { amp: 20 * baseScale * boost, cycles: 3.3, speed: 0.9, phase: 0.2 + phaseExtra, lineWidth: 1.5 + energy * 0.45, hasGlow: energy > 0.08 },
            { amp: 16 * baseScale * boost, cycles: 2.8, speed: -0.7, phase: 2.0 - phaseExtra * 0.75, lineWidth: 1.1 + energy * 0.2, hasGlow: false }
          ]
        : [
            { amp: 21 * baseScale * boost, cycles: 3.35, speed: 0.85, phase: 0.35 + phaseExtra, lineWidth: 1.65 + energy * 0.55, hasGlow: true },
            { amp: 18.5 * baseScale * boost, cycles: 2.95, speed: -0.68, phase: 2.45 - phaseExtra * 0.72, lineWidth: 1.15 + energy * 0.32, hasGlow: energy > 0.1 },
            { amp: 11 * baseScale * boost, cycles: 3.85, speed: 0.48, phase: 4.1 + phaseExtra * 0.45, lineWidth: 0.85 + energy * 0.2, hasGlow: false }
          ];

      // Subtle central horizon filament (cached gradient, zero shadowBlur)
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.strokeStyle = waveGradients.axis;
      ctx.lineWidth = 0.85 + energy * 0.3;
      ctx.stroke();

      const maxSafeAmp = Math.max(5, midY - 4.5);
      const step = 4;

      for (let i = 0; i < ribbons.length; i += 1) {
        const r = ribbons[i];
        const grads = waveGradients.ribbons[i];
        if (!grads) continue;

        ctx.beginPath();
        for (let x = 0; x <= width; x += step) {
          const u = x / width;
          const envelope = Math.pow(Math.sin(u * Math.PI), 0.72);
          const pointerProximity = energy > 0 ? Math.exp(-Math.pow((u - focusX) * 3.8, 2)) * energy : 0;
          const clampedAmp = Math.min(maxSafeAmp, r.amp + pointerProximity * 8.0 * baseScale);
          const wave =
            Math.sin(u * Math.PI * 2 * r.cycles + t * r.speed + r.phase) *
            clampedAmp *
            envelope;
          const y = midY + wave;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        // Soft wide low-alpha underlay replaces expensive ctx.shadowBlur (0 GPU blur cost)
        if (r.hasGlow && grads.glow) {
          ctx.strokeStyle = grads.glow;
          ctx.lineWidth = r.lineWidth * (3.2 + energy * 0.8);
          ctx.stroke();
        }

        ctx.strokeStyle = grads.stroke;
        ctx.lineWidth = r.lineWidth;
        ctx.stroke();
      }
    };

    const drawAurora = (t: number, dt: number) => {
      ctx.clearRect(0, 0, width, height);
      const isSwiss = theme === 'swiss';
      const energy = pointerRef.current.energy;
      pointerRef.current.energy *= Math.exp(-2.8 * dt);
      if (pointerRef.current.energy < 0.004) pointerRef.current.energy = 0;
      const alphaBoost = 1 + energy * 0.32;

      const bands = isSwiss
        ? [
            { cx: 0.3 + Math.sin(t * 0.35) * 0.16, cy: 0.52, rx: width * 0.44, rgb: '255, 85, 0', a: 0.2 * alphaBoost },
            { cx: 0.72 + Math.cos(t * 0.28) * 0.15, cy: 0.58, rx: width * 0.36, rgb: '239, 236, 228', a: 0.1 * alphaBoost }
          ]
        : [
            { cx: 0.26 + Math.sin(t * 0.32) * 0.16, cy: 0.5, rx: width * 0.44, rgb: '223, 159, 202', a: 0.24 * alphaBoost },
            { cx: 0.54 + Math.cos(t * 0.25 + 1.1) * 0.18, cy: 0.46, rx: width * 0.4, rgb: '212, 131, 120', a: 0.2 * alphaBoost },
            { cx: 0.76 + Math.sin(t * 0.28 + 2.4) * 0.14, cy: 0.56, rx: width * 0.38, rgb: '138, 185, 158', a: 0.22 * alphaBoost }
          ];

      for (const b of bands) {
        const x = width * b.cx;
        const y = height * b.cy;
        const clampedA = Math.min(0.42, b.a);
        const grad = ctx.createRadialGradient(x, y, 0, x, y, b.rx);
        grad.addColorStop(0, `rgba(${b.rgb}, ${clampedA.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${b.rgb}, ${(clampedA * 0.3).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }
    };

    const drawSilk = (t: number, dt: number) => {
      if (silkGradients.length === 0) buildSilkGradients();
      ctx.clearRect(0, 0, width, height);
      const energy = pointerRef.current.energy;
      pointerRef.current.energy *= Math.exp(-2.8 * dt);
      if (pointerRef.current.energy < 0.004) pointerRef.current.energy = 0;

      const strands = silkGradients.length;
      const ampMul = 1 + energy * 0.38;

      for (let i = 0; i < strands; i += 1) {
        const ratio = strands > 1 ? i / (strands - 1) : 0;
        ctx.beginPath();
        const baseY = height * (0.24 + ratio * 0.56);
        for (let x = 0; x <= width; x += 8) {
          const u = x / width;
          const fade = Math.sin(u * Math.PI);
          const fold =
            Math.sin(u * 4.4 + t * 0.45 + ratio * 2.3) * 14 * ampMul * fade +
            Math.cos(u * 2.6 - t * 0.34 + ratio * 1.4) * 9 * ampMul * fade;
          const y = baseY + fold;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = silkGradients[i];
        ctx.lineWidth = 3.0 - ratio * 1.0;
        ctx.stroke();
      }
    };

    const drawCurrentFrame = (dt: number) => {
      if (width <= 0 || height <= 0) return;
      if (mode === 'waves') {
        drawWaves(phaseTime, dt);
      } else if (mode === 'aurora') {
        drawAurora(phaseTime, dt);
      } else if (mode === 'silk') {
        drawSilk(phaseTime, dt);
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const renderLoop = (now: number) => {
      if (disposed) {
        rafId = 0;
        return;
      }
      if (document.visibilityState === 'hidden' || pausedRef.current) {
        rafId = 0;
        return;
      }

      const elapsedSinceDraw = now - lastDrawTime;
      if (elapsedSinceDraw >= FRAME_INTERVAL_MS) {
        const dt = Math.min(0.08, elapsedSinceDraw / 1000);
        lastDrawTime = now;
        if (!reducedMotion) {
          phaseTime += dt;
        }
        drawCurrentFrame(reducedMotion ? 0 : dt);
      }

      if (reducedMotion) {
        rafId = 0;
        return;
      }

      // Auto-sleep after 10 seconds of inactivity once any pulse energy has settled
      const idleDuration = now - lastActivityAt;
      if (idleDuration >= IDLE_SLEEP_MS && pointerRef.current.energy <= 0.004) {
        rafId = 0;
        return;
      }

      rafId = window.requestAnimationFrame(renderLoop);
    };

    const startOrWake = () => {
      if (disposed) return;
      const now = performance.now();
      lastActivityAt = now;
      if (document.visibilityState === 'hidden' || pausedRef.current) {
        stopLoop();
        return;
      }
      if (reducedMotion) {
        drawCurrentFrame(0);
        return;
      }
      if (rafId === 0) {
        lastDrawTime = now - FRAME_INTERVAL_MS;
        rafId = window.requestAnimationFrame(renderLoop);
      }
    };

    wakeFnRef.current = startOrWake;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const nextW = Math.floor(width * dpr);
      const nextH = Math.floor(height * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rebuildGradients();
      drawCurrentFrame(0);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else if (!pausedRef.current) {
        startOrWake();
      }
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      if (reducedMotion) {
        stopLoop();
        drawCurrentFrame(0);
      } else {
        startOrWake();
      }
    };

    const onGlobalWake = () => {
      if (!pausedRef.current && document.visibilityState !== 'hidden') {
        startOrWake();
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    motionQuery.addEventListener('change', onMotionChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', onGlobalWake, { passive: true });

    startOrWake();

    return () => {
      disposed = true;
      wakeFnRef.current = null;
      stopLoop();
      ro.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', onGlobalWake);
    };
  }, [mode, theme]);

  if (mode === 'off') {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      className={mode === 'waves' ? 'hero-waves-canvas' : 'hero-aura-canvas'}
      aria-hidden="true"
    />
  );
}
