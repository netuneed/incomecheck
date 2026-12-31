import { useEffect, useRef } from 'react';
import type { AuraPaletteId, MonoAccentId, ThemeId } from '../types/finance';

interface HeroAuraProps {
  theme: ThemeId;
  auraPalette?: AuraPaletteId;
  monoAccent?: MonoAccentId;
  pointerEnergy?: number;
  pointerX?: number;
  pulseSeq?: number;
  paused?: boolean;
}

const TARGET_FPS = 28;
const FRAME_INTERVAL_MS = Math.round(1000 / TARGET_FPS);

interface CachedWaveGradients {
  axis: CanvasGradient;
  axisGlow: CanvasGradient;
  ribbons: Array<{
    stroke: CanvasGradient;
    glow: CanvasGradient | null;
  }>;
}

interface WaveColorTokens {
  primaryRgb: string;
  secondaryRgb: string;
  tertiaryRgb: string;
  coreRgb: string;
  axisRgb: string;
  glowAlphaMul: number;
}

function readWaveColorTokens(theme: ThemeId): WaveColorTokens {
  const fallback: WaveColorTokens =
    theme === 'swiss'
      ? {
          primaryRgb: '255, 85, 0',
          secondaryRgb: '239, 236, 228',
          tertiaryRgb: '239, 236, 228',
          coreRgb: '255, 138, 66',
          axisRgb: '239, 236, 228',
          glowAlphaMul: 0.9
        }
      : theme === 'white'
        ? {
            primaryRgb: '45, 114, 86',
            secondaryRgb: '154, 78, 128',
            tertiaryRgb: '64, 110, 212',
            coreRgb: '34, 92, 68',
            axisRgb: '48, 86, 70',
            glowAlphaMul: 0.72
          }
        : {
            primaryRgb: '230, 215, 168',
            secondaryRgb: '156, 202, 178',
            tertiaryRgb: '248, 238, 208',
            coreRgb: '255, 249, 230',
            axisRgb: '230, 215, 168',
            glowAlphaMul: 1
          };

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return fallback;
  }

  const cs = window.getComputedStyle(document.documentElement);
  const pick = (name: string, fb: string) => {
    const val = cs.getPropertyValue(name).trim();
    return val || fb;
  };
  const parsedMul = Number.parseFloat(cs.getPropertyValue('--wave-glow-mul').trim());

  return {
    primaryRgb: pick('--wave-rgb-a', fallback.primaryRgb),
    secondaryRgb: pick('--wave-rgb-b', fallback.secondaryRgb),
    tertiaryRgb: pick('--wave-rgb-c', fallback.tertiaryRgb),
    coreRgb: pick('--wave-rgb-core', fallback.coreRgb),
    axisRgb: pick('--wave-rgb-axis', fallback.axisRgb),
    glowAlphaMul: Number.isFinite(parsedMul) && parsedMul > 0 ? parsedMul : fallback.glowAlphaMul
  };
}

/**
 * Continuous low-overhead Hero Waves layer (~28 FPS cap, zero ctx.shadowBlur,
 * smooth multi-pass Gaussian velvet glow via cached CanvasGradients).
 * Automatically adapts colors to Aura Dark, White, Warm Swiss Dark, and Mono Accent tokens.
 * Pauses ONLY when tab is hidden, a sheet/menu is open, or prefers-reduced-motion: reduce is active.
 */
export function HeroAura({
  theme,
  auraPalette = 'multi',
  monoAccent = 'rose',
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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;

    let width = 0;
    let height = 0;
    let waveGradients: CachedWaveGradients | null = null;
    let waveTokens: WaveColorTokens = readWaveColorTokens(theme);
    let waveXs: Float32Array = new Float32Array(0);
    let waveUs: Float32Array = new Float32Array(0);
    let waveEnvelopes: Float32Array = new Float32Array(0);

    const WAVE_STEP = 6;

    const buildWaveLut = () => {
      const count = Math.ceil(width / WAVE_STEP) + 1;
      const xs = new Float32Array(count);
      const us = new Float32Array(count);
      const envs = new Float32Array(count);
      for (let idx = 0; idx < count; idx += 1) {
        const x = Math.min(width, idx * WAVE_STEP);
        const u = width > 0 ? x / width : 0;
        xs[idx] = x;
        us[idx] = u;
        envs[idx] = Math.pow(Math.sin(u * Math.PI), 0.7);
      }
      waveXs = xs;
      waveUs = us;
      waveEnvelopes = envs;
    };

    const buildWaveGradients = () => {
      waveTokens = readWaveColorTokens(theme);
      const isSwiss = theme === 'swiss';
      const isWhite = theme === 'white';
      const midY = height * 0.5;
      const { primaryRgb, secondaryRgb, tertiaryRgb, coreRgb, axisRgb } = waveTokens;

      const makeSmoothGrad = (
        edgeRgb: string,
        shoulderRgb: string,
        centerRgb: string,
        rightShoulderRgb: string,
        maxAlpha: number,
        shoulderAlpha: number
      ) => {
        const g = ctx.createLinearGradient(0, 0, width, 0);
        g.addColorStop(0, `rgba(${edgeRgb}, 0)`);
        g.addColorStop(0.045, `rgba(${edgeRgb}, 0)`);
        g.addColorStop(0.11, `rgba(${shoulderRgb}, ${(shoulderAlpha * 0.24).toFixed(3)})`);
        g.addColorStop(0.22, `rgba(${shoulderRgb}, ${shoulderAlpha.toFixed(3)})`);
        g.addColorStop(0.5, `rgba(${centerRgb}, ${maxAlpha.toFixed(3)})`);
        g.addColorStop(0.78, `rgba(${rightShoulderRgb}, ${shoulderAlpha.toFixed(3)})`);
        g.addColorStop(0.89, `rgba(${rightShoulderRgb}, ${(shoulderAlpha * 0.24).toFixed(3)})`);
        g.addColorStop(0.955, `rgba(${edgeRgb}, 0)`);
        g.addColorStop(1, `rgba(${edgeRgb}, 0)`);
        return g;
      };

      const axis = ctx.createLinearGradient(0, midY, width, midY);
      axis.addColorStop(0, `rgba(${axisRgb}, 0)`);
      axis.addColorStop(0.06, `rgba(${axisRgb}, 0)`);
      axis.addColorStop(0.18, `rgba(${axisRgb}, ${isWhite ? '0.16' : isSwiss ? '0.14' : '0.2'})`);
      axis.addColorStop(0.5, `rgba(${coreRgb}, ${isWhite ? '0.32' : isSwiss ? '0.36' : '0.44'})`);
      axis.addColorStop(0.82, `rgba(${axisRgb}, ${isWhite ? '0.16' : isSwiss ? '0.14' : '0.2'})`);
      axis.addColorStop(0.94, `rgba(${axisRgb}, 0)`);
      axis.addColorStop(1, `rgba(${axisRgb}, 0)`);

      const axisGlow = ctx.createLinearGradient(0, midY, width, midY);
      axisGlow.addColorStop(0, `rgba(${primaryRgb}, 0)`);
      axisGlow.addColorStop(0.08, `rgba(${primaryRgb}, 0)`);
      axisGlow.addColorStop(0.24, `rgba(${primaryRgb}, ${isWhite ? '0.34' : '0.52'})`);
      axisGlow.addColorStop(0.5, `rgba(${coreRgb}, ${isWhite ? '0.58' : '0.9'})`);
      axisGlow.addColorStop(0.76, `rgba(${primaryRgb}, ${isWhite ? '0.34' : '0.52'})`);
      axisGlow.addColorStop(0.92, `rgba(${primaryRgb}, 0)`);
      axisGlow.addColorStop(1, `rgba(${primaryRgb}, 0)`);

      const ribbons = isSwiss
        ? [
            {
              stroke: makeSmoothGrad(primaryRgb, primaryRgb, secondaryRgb, primaryRgb, 0.96, 0.78),
              glow: makeSmoothGrad(primaryRgb, primaryRgb, coreRgb, primaryRgb, 1.0, 0.65)
            },
            {
              stroke: makeSmoothGrad(secondaryRgb, secondaryRgb, secondaryRgb, secondaryRgb, 0.6, 0.36),
              glow: null
            }
          ]
        : [
            {
              stroke: makeSmoothGrad(
                primaryRgb,
                primaryRgb,
                coreRgb,
                primaryRgb,
                isWhite ? 0.9 : 0.98,
                isWhite ? 0.7 : 0.78
              ),
              glow: makeSmoothGrad(primaryRgb, primaryRgb, coreRgb, primaryRgb, 1.0, 0.62)
            },
            {
              stroke: makeSmoothGrad(
                primaryRgb,
                secondaryRgb,
                isWhite ? secondaryRgb : coreRgb,
                primaryRgb,
                isWhite ? 0.72 : 0.78,
                isWhite ? 0.46 : 0.48
              ),
              glow: makeSmoothGrad(primaryRgb, secondaryRgb, coreRgb, primaryRgb, 1.0, 0.62)
            },
            {
              stroke: makeSmoothGrad(
                tertiaryRgb,
                tertiaryRgb,
                isWhite ? tertiaryRgb : coreRgb,
                tertiaryRgb,
                isWhite ? 0.48 : 0.48,
                isWhite ? 0.28 : 0.26
              ),
              glow: makeSmoothGrad(tertiaryRgb, tertiaryRgb, coreRgb, tertiaryRgb, 0.9, 0.52)
            }
          ];

      waveGradients = { axis, axisGlow, ribbons };
    };

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let phaseTime = 0;
    let lastDrawTime = performance.now();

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

      const breath = 1 + Math.sin(t * 0.72) * 0.075;
      const boost = (1 + energy * 0.48) * breath;
      const phaseExtra = pointerRef.current.phaseKick;
      const midY = height * 0.5;
      const baseScale = Math.min(1, height / 64);

      const ribbons = isSwiss
        ? [
            {
              amp: 20 * baseScale * boost,
              cycles: 3.25,
              speed: 0.95,
              phase: 0.25 + phaseExtra,
              lineWidth: 1.55 + energy * 0.36,
              glowLayers: [
                [13.5, 0.025],
                [9.2, 0.04],
                [5.8, 0.068],
                [3.4, 0.12]
              ] as Array<[number, number]>
            },
            {
              amp: 15 * baseScale * boost,
              cycles: 2.8,
              speed: -0.74,
              phase: 2.05 - phaseExtra * 0.75,
              lineWidth: 1.1 + energy * 0.2,
              glowLayers: [] as Array<[number, number]>
            }
          ]
        : [
            {
              amp: 20.5 * baseScale * boost,
              cycles: 3.3,
              speed: 0.92,
              phase: 0.35 + phaseExtra,
              lineWidth: 1.48 + energy * 0.36,
              glowLayers: [
                [15.5, 0.026],
                [11.0, 0.042],
                [7.4, 0.068],
                [4.6, 0.115],
                [2.6, 0.21]
              ] as Array<[number, number]>
            },
            {
              amp: 17.5 * baseScale * boost,
              cycles: 2.9,
              speed: -0.74,
              phase: 2.45 - phaseExtra * 0.72,
              lineWidth: 1.18 + energy * 0.26,
              glowLayers: [
                [13.0, 0.02],
                [9.0, 0.032],
                [5.8, 0.052],
                [3.5, 0.092],
                [2.1, 0.17]
              ] as Array<[number, number]>
            },
            {
              amp: 11.2 * baseScale * boost,
              cycles: 3.8,
              speed: 0.54,
              phase: 4.15 + phaseExtra * 0.45,
              lineWidth: 0.85 + energy * 0.18,
              glowLayers: [
                [5.4, 0.026],
                [2.8, 0.055]
              ] as Array<[number, number]>
            }
          ];

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const glowMul = waveTokens.glowAlphaMul;

      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.strokeStyle = waveGradients.axisGlow;
      ctx.globalAlpha = 0.03 * glowMul;
      ctx.lineWidth = 7.0 + energy * 1.4;
      ctx.stroke();
      ctx.globalAlpha = 0.065 * glowMul;
      ctx.lineWidth = 3.2 + energy * 0.7;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = waveGradients.axis;
      ctx.lineWidth = 0.8 + energy * 0.22;
      ctx.stroke();

      const safePad = Math.max(10, Math.min(14, height * 0.2));
      const maxSafeAmp = Math.max(5, midY - safePad);
      const sampleCount = waveXs.length;
      const glowEnergyMul = (1 + energy * 0.22) * glowMul;

      for (let i = 0; i < ribbons.length; i += 1) {
        const r = ribbons[i];
        const grads = waveGradients.ribbons[i];
        if (!grads) continue;

        const freq1 = Math.PI * 2 * r.cycles;
        const phase1 = t * r.speed + r.phase;
        const freq2 = Math.PI * 2 * (r.cycles * 0.56);
        const phase2 = -t * r.speed * 0.52 + r.phase * 1.35;

        ctx.beginPath();
        for (let idx = 0; idx < sampleCount; idx += 1) {
          const x = waveXs[idx];
          const u = waveUs[idx];
          const envelope = waveEnvelopes[idx];
          const pointerProximity =
            energy > 0 ? Math.exp(-Math.pow((u - focusX) * 3.8, 2)) * energy : 0;
          const clampedAmp = Math.min(maxSafeAmp, r.amp + pointerProximity * 7.0 * baseScale);
          const primaryWave = Math.sin(u * freq1 + phase1);
          const harmonicWave = Math.sin(u * freq2 + phase2);
          const wave = (primaryWave * 0.86 + harmonicWave * 0.14) * clampedAmp * envelope;
          const y = midY + wave;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        if (grads.glow && r.glowLayers.length > 0) {
          ctx.strokeStyle = grads.glow;
          for (let gIdx = 0; gIdx < r.glowLayers.length; gIdx += 1) {
            const [gWidth, gAlpha] = r.glowLayers[gIdx];
            ctx.globalAlpha = Math.min(0.42, gAlpha * glowEnergyMul);
            ctx.lineWidth = gWidth + energy * 1.4;
            ctx.stroke();
          }
        }

        ctx.globalAlpha = 1;
        ctx.strokeStyle = grads.stroke;
        ctx.lineWidth = r.lineWidth;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (timerId !== 0) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const scheduleNextFrame = () => {
      if (disposed || reducedMotion || document.visibilityState === 'hidden' || pausedRef.current) {
        return;
      }
      timerId = window.setTimeout(() => {
        timerId = 0;
        if (disposed || reducedMotion || document.visibilityState === 'hidden' || pausedRef.current) {
          return;
        }
        rafId = window.requestAnimationFrame(renderLoop);
      }, FRAME_INTERVAL_MS);
    };

    const renderLoop = (now: number) => {
      rafId = 0;
      if (disposed || document.visibilityState === 'hidden' || pausedRef.current) {
        return;
      }

      const elapsedSinceDraw = now - lastDrawTime;
      const dt = Math.min(0.08, Math.max(0.016, elapsedSinceDraw / 1000));
      lastDrawTime = now;
      if (!reducedMotion) {
        phaseTime += dt;
      }
      drawWaves(phaseTime, reducedMotion ? 0 : dt);

      if (!reducedMotion) {
        scheduleNextFrame();
      }
    };

    const startOrWake = () => {
      if (disposed) return;
      const now = performance.now();
      if (document.visibilityState === 'hidden' || pausedRef.current) {
        stopLoop();
        return;
      }
      if (reducedMotion) {
        drawWaves(phaseTime, 0);
        return;
      }
      if (rafId === 0 && timerId === 0) {
        lastDrawTime = now - FRAME_INTERVAL_MS;
        rafId = window.requestAnimationFrame(renderLoop);
      }
    };

    wakeFnRef.current = startOrWake;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const nextW = Math.floor(width * dpr);
      const nextH = Math.floor(height * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildWaveLut();
      buildWaveGradients();
      drawWaves(phaseTime, 0);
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
        drawWaves(phaseTime, 0);
      } else {
        startOrWake();
      }
    };

    resize();
    // Wait one animation frame after DOM attribute updates so CSS tokens are committed
    const tokenSyncRaf = window.requestAnimationFrame(() => {
      if (!disposed && width > 0 && height > 0) {
        buildWaveGradients();
        drawWaves(phaseTime, 0);
      }
    });
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    motionQuery.addEventListener('change', onMotionChange);
    document.addEventListener('visibilitychange', onVisibilityChange);

    startOrWake();

    return () => {
      disposed = true;
      wakeFnRef.current = null;
      window.cancelAnimationFrame(tokenSyncRaf);
      stopLoop();
      ro.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [theme, auraPalette, monoAccent]);

  return <canvas ref={canvasRef} className="hero-waves-canvas" aria-hidden="true" />;
}
