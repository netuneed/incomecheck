import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
  type ReactNode
} from 'react';

interface Spark {
  x: number;
  y: number;
  angle: number;
  startTime: number;
  color: string;
  radiusMul: number;
  sizeMul: number;
}

interface ClickSparkProps {
  sparkColor?: string;
  secondaryColor?: string;
  sparkSize?: number;
  sparkRadius?: number;
  sparkCount?: number;
  duration?: number;
  className?: string;
  onSpark?: (relX: number) => void;
  children: ReactNode;
}

/**
 * Zero-idle-cost ClickSpark micro-interaction:
 * - Zero ResizeObserver instances
 * - Zero canvas backing store while idle (width/height = 0 until tap, freed when burst ends)
 * - Zero ctx.shadowBlur (uses lightweight two-stroke glow)
 * - Zero RAF while idle
 */
export function ClickSpark({
  sparkColor,
  secondaryColor,
  sparkSize = 12,
  sparkRadius = 46,
  sparkCount = 10,
  duration = 460,
  className,
  onSpark,
  children
}: ClickSparkProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparksRef = useRef<Spark[]>([]);
  const rafRef = useRef<number | null>(null);
  const lastSpawnAtRef = useRef<number>(0);

  const pad = Math.ceil(sparkRadius + sparkSize + 12);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      sparksRef.current = [];
    };
  }, []);

  const prepareCanvasOnDemand = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const nextW = Math.max(1, Math.round(rect.width * dpr));
    const nextH = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { canvas, rect, dpr };
  }, []);

  const drawFrame = useCallback(
    (timestamp: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafRef.current = null;
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafRef.current = null;
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

      sparksRef.current = sparksRef.current.filter((spark) => {
        const elapsed = timestamp - spark.startTime;
        if (elapsed >= duration) return false;

        const progress = elapsed / duration;
        const eased = 1 - Math.pow(1 - progress, 3);
        const targetRadius = sparkRadius * spark.radiusMul;
        const distance = 6 + eased * targetRadius;
        const lineLength = sparkSize * spark.sizeMul * (1 - progress * 0.85);
        const alpha = Math.max(0, Math.pow(1 - progress, 1.35));

        const cos = Math.cos(spark.angle);
        const sin = Math.sin(spark.angle);
        const x1 = spark.x + distance * cos;
        const y1 = spark.y + distance * sin;
        const x2 = spark.x + (distance + lineLength) * cos;
        const y2 = spark.y + (distance + lineLength) * sin;
        const baseW = Math.max(1.2, 2.3 * (1 - progress * 0.45));

        ctx.strokeStyle = spark.color;
        ctx.fillStyle = spark.color;
        ctx.lineCap = 'round';

        // Lightweight glow pass without shadowBlur
        ctx.globalAlpha = alpha * 0.24;
        ctx.lineWidth = baseW * 2.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Crisp core spark
        ctx.globalAlpha = alpha;
        ctx.lineWidth = baseW;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        if (progress < 0.72) {
          ctx.beginPath();
          ctx.arc(x2, y2, Math.max(0.9, 1.7 * (1 - progress)), 0, Math.PI * 2);
          ctx.fill();
        }

        return true;
      });

      ctx.globalAlpha = 1;

      if (sparksRef.current.length > 0) {
        rafRef.current = window.requestAnimationFrame(drawFrame);
      } else {
        rafRef.current = null;
        // Release GPU backing buffer when idle
        canvas.width = 0;
        canvas.height = 0;
      }
    },
    [duration, sparkRadius, sparkSize]
  );

  const spawnSparks = useCallback(
    (clientX: number, clientY: number, target: EventTarget | null) => {
      const targetEl = target instanceof HTMLElement ? target : null;
      const hostButton = targetEl?.closest('button');
      if (hostButton && (hostButton.disabled || hostButton.getAttribute('aria-disabled') === 'true')) {
        return;
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const parent = canvas.parentElement;
      if (parent && onSpark) {
        const pRect = parent.getBoundingClientRect();
        const relX =
          pRect.width > 0 ? Math.min(1, Math.max(0, (clientX - pRect.left) / pRect.width)) : 0.5;
        onSpark(relX);
      }

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

      const ready = prepareCanvasOnDemand();
      if (!ready) return;

      const x = clientX - ready.rect.left;
      const y = clientY - ready.rect.top;
      const now = performance.now();
      lastSpawnAtRef.current = now;

      const rootStyle = window.getComputedStyle(document.documentElement);
      const isSwiss = document.documentElement.getAttribute('data-theme') === 'swiss';
      const resolvedPrimary =
        sparkColor ??
        (rootStyle.getPropertyValue('--spark-primary').trim() || (isSwiss ? '#FF5500' : '#8AB99E'));
      const resolvedSecondary =
        secondaryColor ??
        (rootStyle.getPropertyValue('--spark-secondary').trim() || (isSwiss ? '#EFECE4' : '#E6D7A8'));

      for (let i = 0; i < sparkCount; i += 1) {
        const isSecondary = i % 3 === 1;
        sparksRef.current.push({
          x,
          y,
          angle: (2 * Math.PI * i) / sparkCount + (Math.random() - 0.5) * 0.24,
          startTime: now,
          color: isSecondary ? resolvedSecondary : resolvedPrimary,
          radiusMul: isSecondary ? 0.84 + Math.random() * 0.22 : 0.94 + Math.random() * 0.22,
          sizeMul: isSecondary ? 0.85 : 1.05
        });
      }

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(drawFrame);
      }
    },
    [drawFrame, onSpark, prepareCanvasOnDemand, secondaryColor, sparkColor, sparkCount]
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    spawnSparks(e.clientX, e.clientY, e.target);
  };

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (performance.now() - lastSpawnAtRef.current < 320) return;
    const canvas = canvasRef.current;
    const rect = canvas?.parentElement?.getBoundingClientRect();
    const cx = e.clientX || (rect ? rect.left + rect.width * 0.5 : 0);
    const cy = e.clientY || (rect ? rect.top + rect.height * 0.5 : 0);
    spawnSparks(cx, cy, e.target);
  };

  return (
    <div
      className={className ? `click-spark-wrap ${className}` : 'click-spark-wrap'}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
    >
      <canvas
        ref={canvasRef}
        width={0}
        height={0}
        className="click-spark-canvas"
        style={{
          inset: `-${pad}px`,
          width: `calc(100% + ${pad * 2}px)`,
          height: `calc(100% + ${pad * 2}px)`
        }}
        aria-hidden="true"
      />
      {children}
    </div>
  );
}
