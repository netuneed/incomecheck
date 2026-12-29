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

/**
 * Continuous low-overhead Hero motion layer (~28 FPS cap, zero ctx.shadowBlur,
 * smooth multi-pass Gaussian velvet glow via cached CanvasGradients, pauses ONLY
 * when tab is hidden, a sheet/menu is open, or prefers-reduced-motion: reduce is active).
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
      const isSwiss = theme === 'swiss';
      const midY = height * 0.5;

      // Smooth S-curve horizontal dissolve so waves vanish into pure #000000 well before viewport margins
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
      axis.addColorStop(0, 'rgba(230, 215, 168, 0)');
      axis.addColorStop(0.06, 'rgba(230, 215, 168, 0)');
      axis.addColorStop(0.18, isSwiss ? 'rgba(239, 236, 228, 0.14)' : 'rgba(230, 215, 168, 0.2)');
      axis.addColorStop(0.5, isSwiss ? 'rgba(239, 236, 228, 0.36)' : 'rgba(255, 247, 224, 0.44)');
      axis.addColorStop(0.82, isSwiss ? 'rgba(239, 236, 228, 0.14)' : 'rgba(230, 215, 168, 0.2)');
      axis.addColorStop(0.94, 'rgba(230, 215, 168, 0)');
      axis.addColorStop(1, 'rgba(230, 215, 168, 0)');

      const axisGlow = ctx.createLinearGradient(0, midY, width, midY);
      axisGlow.addColorStop(0, 'rgba(230, 215, 168, 0)');
      axisGlow.addColorStop(0.08, 'rgba(230, 215, 168, 0)');
      axisGlow.addColorStop(0.24, isSwiss ? 'rgba(255, 85, 0, 0.45)' : 'rgba(230, 215, 168, 0.55)');
      axisGlow.addColorStop(0.5, isSwiss ? 'rgba(255, 118, 42, 0.85)' : 'rgba(255, 247, 224, 0.92)');
      axisGlow.addColorStop(0.76, isSwiss ? 'rgba(255, 85, 0, 0.45)' : 'rgba(230, 215, 168, 0.55)');
      axisGlow.addColorStop(0.92, 'rgba(230, 215, 168, 0)');
      axisGlow.addColorStop(1, 'rgba(230, 215, 168, 0)');

      const ribbons = isSwiss
        ? [
            {
              stroke: makeSmoothGrad('255, 85, 0', '255, 85, 0', '239, 236, 228', '255, 85, 0', 0.96, 0.78),
              glow: makeSmoothGrad('255, 85, 0', '255, 85, 0', '255, 128, 56', '255, 85, 0', 1.0, 0.65)
            },
            {
              stroke: makeSmoothGrad('239, 236, 228', '239, 236, 228', '239, 236, 228', '239, 236, 228', 0.6, 0.36),
              glow: null
            }
          ]
        : [
            {
              // Ribbon 1: crisp champagne-gold filament + full-strength cached glow gradient modulated via globalAlpha
              stroke: makeSmoothGrad('230, 215, 168', '234, 216, 158', '255, 252, 238', '234, 216, 158', 0.98, 0.78),
              glow: makeSmoothGrad('230, 215, 168', '232, 214, 158', '255, 247, 224', '232, 214, 158', 1.0, 0.62)
            },
            {
              // Ribbon 2: counter-flowing delicate pearl ribbon with subtle champagne-mint glow shimmer
              stroke: makeSmoothGrad('230, 215, 168', '200, 222, 206', '255, 252, 242', '230, 215, 168', 0.78, 0.48),
              glow: makeSmoothGrad('230, 215, 168', '156, 202, 178', '248, 242, 218', '224, 212, 172', 1.0, 0.62)
            },
            {
              // Ribbon 3: whisper-fine warm silk filament weaving gently across the center
              stroke: makeSmoothGrad('230, 215, 168', '230, 215, 168', '248, 238, 208', '230, 215, 168', 0.48, 0.26),
              glow: makeSmoothGrad('230, 215, 168', '230, 215, 168', '248, 236, 198', '230, 215, 168', 0.9, 0.52)
            }
          ];

      waveGradients = { axis, axisGlow, ribbons };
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
              // Ribbon 1: fine luminous gold core with smooth 5-pass exponential Gaussian falloff (zero banding)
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
              // Ribbon 2: delicate counter-flowing champagne-mint filament with soft feathered mist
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
              // Ribbon 3: whisper-fine silk filament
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

      // Subtle central horizon filament with feathered champagne mist (zero shadowBlur)
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.strokeStyle = waveGradients.axisGlow;
      ctx.globalAlpha = 0.03;
      ctx.lineWidth = 7.0 + energy * 1.4;
      ctx.stroke();
      ctx.globalAlpha = 0.065;
      ctx.lineWidth = 3.2 + energy * 0.7;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = waveGradients.axis;
      ctx.lineWidth = 0.8 + energy * 0.22;
      ctx.stroke();

      // Generous vertical padding so even the 15.5px outer mist never clips against canvas edges
      const safePad = Math.max(10, Math.min(14, height * 0.2));
      const maxSafeAmp = Math.max(5, midY - safePad);
      const sampleCount = waveXs.length;
      const glowEnergyMul = 1 + energy * 0.22;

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

        // Smooth multi-pass exponential glow on cached gradient (zero ctx.shadowBlur, zero tube banding)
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
      // Pace ticks via setTimeout so 120Hz Android displays do not wake RenderThread/Viz at 120 FPS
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
      drawCurrentFrame(reducedMotion ? 0 : dt);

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
        drawCurrentFrame(0);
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

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    motionQuery.addEventListener('change', onMotionChange);
    document.addEventListener('visibilitychange', onVisibilityChange);

    startOrWake();

    return () => {
      disposed = true;
      wakeFnRef.current = null;
      stopLoop();
      ro.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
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
