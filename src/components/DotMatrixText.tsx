import { useEffect, useId, useMemo, useRef, useState } from 'react';
export {
  formatDotInputDisplay,
  mapDisplayIndexToRawIndex,
  mapRawCaretToDisplayIndex
} from '../lib/caretMap';

const STEP = 10;
const RADIUS = 3.9;
const CHAR_GAP = 14;
const SPACE_WIDTH = 26;
const GLYPH_ROWS = 7;

const GLINT_DURATION_MS = 1700;
const GLINT_INTERVAL_MS = 8500;

// Crisp 7-row circular dot-matrix glyphs matching Aura Dark v6 reference
const GLYPHS: Record<string, readonly string[]> = {
  '0': [
    '.###.',
    '#...#',
    '#...#',
    '#...#',
    '#...#',
    '#...#',
    '.###.'
  ],
  '1': [
    '.#.',
    '##.',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '###'
  ],
  '2': [
    '.###.',
    '#...#',
    '....#',
    '...#.',
    '..#..',
    '.#...',
    '#####'
  ],
  '3': [
    '.###.',
    '#...#',
    '....#',
    '..##.',
    '....#',
    '#...#',
    '.###.'
  ],
  '4': [
    '...#.',
    '..##.',
    '.#.#.',
    '#..#.',
    '#####',
    '...#.',
    '...#.'
  ],
  '5': [
    '#####',
    '#....',
    '####.',
    '....#',
    '....#',
    '#...#',
    '.###.'
  ],
  '6': [
    '.###.',
    '#...#',
    '#....',
    '####.',
    '#...#',
    '#...#',
    '.###.'
  ],
  '7': [
    '#####',
    '....#',
    '...#.',
    '..#..',
    '.#...',
    '.#...',
    '.#...'
  ],
  '8': [
    '.###.',
    '#...#',
    '#...#',
    '.###.',
    '#...#',
    '#...#',
    '.###.'
  ],
  '9': [
    '.###.',
    '#...#',
    '#...#',
    '.####',
    '....#',
    '#...#',
    '.###.'
  ],
  '+': [
    '.....',
    '..#..',
    '..#..',
    '#####',
    '..#..',
    '..#..',
    '.....'
  ],
  '-': [
    '....',
    '....',
    '....',
    '####',
    '....',
    '....',
    '....'
  ],
  '₽': [
    '.###.',
    '.#..#',
    '.#..#',
    '####.',
    '.#...',
    '####.',
    '.#...'
  ],
  '.': [
    '.',
    '.',
    '.',
    '.',
    '.',
    '.',
    '#'
  ],
  ',': [
    '..',
    '..',
    '..',
    '..',
    '..',
    '.#',
    '#.'
  ],
  'I': [
    '###',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '.#.',
    '###'
  ],
  'C': [
    '.###.',
    '#...#',
    '#....',
    '#....',
    '#....',
    '#...#',
    '.###.'
  ],
  'n': [
    '....',
    '....',
    '###.',
    '#..#',
    '#..#',
    '#..#',
    '#..#'
  ],
  'c': [
    '....',
    '....',
    '.###',
    '#...',
    '#...',
    '#...',
    '.###'
  ],
  'o': [
    '....',
    '....',
    '.##.',
    '#..#',
    '#..#',
    '#..#',
    '.##.'
  ],
  'm': [
    '.....',
    '.....',
    '##.##',
    '#.#.#',
    '#.#.#',
    '#...#',
    '#...#'
  ],
  'e': [
    '....',
    '....',
    '.##.',
    '#..#',
    '####',
    '#...',
    '.###'
  ],
  'h': [
    '#...',
    '#...',
    '###.',
    '#..#',
    '#..#',
    '#..#',
    '#..#'
  ],
  'k': [
    '#...',
    '#...',
    '#..#',
    '#.#.',
    '##..',
    '#.#.',
    '#..#'
  ]
};

interface DotPoint {
  cx: number;
  cy: number;
}

interface DotMatrixLayout {
  dots: DotPoint[];
  width: number;
  height: number;
  charBoundaries: number[];
}

function layoutDotMatrix(text: string): DotMatrixLayout {
  const dots: DotPoint[] = [];
  const charBoundaries: number[] = [];
  let cursorX = 4;
  const padY = 4;
  let hasGlyph = false;

  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === ' ' || ch === '\u00A0' || ch === '\u202F') {
      charBoundaries.push(cursorX + 4);
      cursorX += SPACE_WIDTH;
      hasGlyph = false;
      continue;
    }

    const bitmap = GLYPHS[ch];
    if (!bitmap) {
      charBoundaries.push(cursorX);
      cursorX += SPACE_WIDTH * 0.7;
      hasGlyph = false;
      continue;
    }

    if (hasGlyph) {
      cursorX += CHAR_GAP;
    }

    charBoundaries.push(cursorX - (hasGlyph ? CHAR_GAP * 0.48 : 3));

    const cols = bitmap[0]?.length ?? 5;
    for (let row = 0; row < bitmap.length; row += 1) {
      const line = bitmap[row];
      for (let col = 0; col < line.length; col += 1) {
        if (line[col] === '#') {
          dots.push({
            cx: cursorX + col * STEP + STEP / 2,
            cy: padY + row * STEP + STEP / 2
          });
        }
      }
    }

    cursorX += cols * STEP;
    hasGlyph = true;
  }

  charBoundaries.push(cursorX + 3);

  return {
    dots,
    width: Math.max(10, cursorX + 4),
    height: GLYPH_ROWS * STEP + padY * 2,
    charBoundaries
  };
}

/**
 * Fires a calm champagne glint across the SVG dots once every ~6.8s while visible,
 * then unmounts the SMIL animation during the resting phase so the SVG stays static
 * (near-zero battery/CPU impact on mobile). Automatically pauses on hidden tab,
 * open sheets, or prefers-reduced-motion: reduce.
 */
function usePeriodicDotGlint(enabled: boolean, paused: boolean): {
  glintActive: boolean;
  glintCycle: number;
  motionPaused: boolean;
} {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [docHidden, setDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [glintCycle, setGlintCycle] = useState(0);
  const [glintActive, setGlintActive] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMotion = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    const onVis = () => setDocHidden(document.visibilityState === 'hidden');
    mq.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      mq.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const motionPaused = reducedMotion || docHidden || paused;

  useEffect(() => {
    if (!enabled || motionPaused) {
      setGlintActive(false);
      return;
    }

    let endTimer: number | null = null;
    const triggerSweep = () => {
      setGlintCycle((c) => c + 1);
      setGlintActive(true);
      if (endTimer !== null) window.clearTimeout(endTimer);
      endTimer = window.setTimeout(() => {
        setGlintActive(false);
        endTimer = null;
      }, GLINT_DURATION_MS);
    };

    const initialTimer = window.setTimeout(triggerSweep, 550);
    const intervalId = window.setInterval(triggerSweep, GLINT_INTERVAL_MS);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      if (endTimer !== null) window.clearTimeout(endTimer);
    };
  }, [enabled, motionPaused]);

  return { glintActive, glintCycle, motionPaused };
}

export function formatDotAmount(value: number): string {
  const rounded = Math.round(value);
  const absStr = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const prefix = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${prefix}${absStr} ₽`;
}

interface DotMatrixTextProps {
  text: string;
  className?: string;
  heightEm?: number;
  shimmer?: boolean;
  paused?: boolean;
  showCaret?: boolean;
  caretDisplayIndex?: number;
  onSelectDisplayIndex?: (displayIndex: number) => void;
}

export function DotMatrixText({
  text,
  className,
  heightEm,
  shimmer = false,
  paused = false,
  showCaret = false,
  caretDisplayIndex,
  onSelectDisplayIndex
}: DotMatrixTextProps) {
  const { dots, width, height, charBoundaries } = useMemo(() => layoutDotMatrix(text), [text]);
  const aspectRatio = width / height;
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { glintActive, glintCycle, motionPaused } = usePeriodicDotGlint(shimmer, paused);
  const shimmerId = `dotShimmer_${rawId}_${glintCycle}`;

  const numericEnd = text.endsWith(' ₽') ? text.length - 2 : text.length;
  const resolvedCaretIdx =
    caretDisplayIndex !== undefined
      ? Math.min(numericEnd, Math.max(0, caretDisplayIndex))
      : numericEnd;
  const caretX =
    charBoundaries[resolvedCaretIdx] ?? charBoundaries[charBoundaries.length - 1] ?? width - 4;

  const svgStyle =
    heightEm !== undefined
      ? { height: `${heightEm}em`, aspectRatio: `${aspectRatio}` }
      : { aspectRatio: `${aspectRatio}` };

  const wrapClass = [
    'dot-matrix-wrap',
    'has-dot-halo',
    motionPaused ? 'is-motion-paused' : '',
    className ?? ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={wrapClass}>
      <span className="sr-only">{text}</span>
      <svg
        className="dot-matrix-svg"
        viewBox={`0 0 ${width} ${height}`}
        style={svgStyle}
        fill={glintActive ? `url(#${shimmerId})` : 'currentColor'}
        aria-hidden="true"
        onPointerDown={
          onSelectDisplayIndex
            ? (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (rect.width <= 0) return;
                const svgX = ((e.clientX - rect.left) / rect.width) * width;
                let bestIdx = 0;
                let bestDist = Infinity;
                for (let idx = 0; idx <= numericEnd; idx += 1) {
                  const bx = charBoundaries[idx];
                  if (bx === undefined) continue;
                  const dist = Math.abs(svgX - bx);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = idx;
                  }
                }
                onSelectDisplayIndex(bestIdx);
              }
            : undefined
        }
      >
        {glintActive ? (
          <defs>
            <linearGradient id={shimmerId} x1="-45%" y1="0%" x2="145%" y2="0%">
              <stop offset="0%" stopColor="#F5F5F8" />
              <stop offset="36%" stopColor="#FFFFFF" />
              <stop offset="50%" stopColor="#F0E0B2" />
              <stop offset="64%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#F5F5F8" />
              <animateTransform
                attributeName="gradientTransform"
                type="translate"
                from="-0.95 0"
                to="0.95 0"
                dur="1.65s"
                repeatCount="1"
                fill="freeze"
              />
            </linearGradient>
          </defs>
        ) : null}
        {dots.map((pt, i) => (
          <circle key={i} cx={pt.cx} cy={pt.cy} r={RADIUS} />
        ))}
        {showCaret ? (
          <rect
            className="dot-matrix-caret"
            x={Math.max(1, Math.min(width - 5, caretX - 2))}
            y={2}
            width={4}
            height={height - 4}
            rx={2}
          />
        ) : null}
      </svg>
    </span>
  );
}

interface DotMatrixAmountProps {
  value: number;
  className?: string;
  shimmer?: boolean;
  paused?: boolean;
}

export function DotMatrixAmount({
  value,
  className,
  shimmer = true,
  paused = false
}: DotMatrixAmountProps) {
  const target = Math.round(value);
  const [displayVal, setDisplayVal] = useState(target);
  const currentRef = useRef(target);
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { glintActive, glintCycle, motionPaused } = usePeriodicDotGlint(shimmer, paused);
  const shimmerId = `dotAmtShimmer_${rawId}_${glintCycle}`;

  useEffect(() => {
    const startVal = currentRef.current;
    if (startVal === target) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      currentRef.current = target;
      setDisplayVal(target);
      return;
    }

    const duration = 360;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      // Cubic ease-out matching --ease-out feel
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(startVal + (target - startVal) * eased);
      currentRef.current = next;
      setDisplayVal(next);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
        setDisplayVal(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target]);

  const visualText = formatDotAmount(displayVal);
  const accessibleText = formatDotAmount(target);
  const { dots, width, height } = useMemo(() => layoutDotMatrix(visualText), [visualText]);
  const aspectRatio = width / height;

  const wrapClass = [
    'dot-matrix-wrap',
    'has-dot-halo',
    motionPaused ? 'is-motion-paused' : '',
    className ?? ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={wrapClass}>
      <span className="sr-only">{accessibleText}</span>
      <svg
        className="dot-matrix-svg"
        viewBox={`0 0 ${width} ${height}`}
        style={{ aspectRatio: `${aspectRatio}` }}
        fill={glintActive ? `url(#${shimmerId})` : 'currentColor'}
        aria-hidden="true"
      >
        {glintActive ? (
          <defs>
            <linearGradient id={shimmerId} x1="-45%" y1="0%" x2="145%" y2="0%">
              <stop offset="0%" stopColor="#F5F5F8" />
              <stop offset="36%" stopColor="#FFFFFF" />
              <stop offset="50%" stopColor="#F0E0B2" />
              <stop offset="64%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#F5F5F8" />
              <animateTransform
                attributeName="gradientTransform"
                type="translate"
                from="-0.95 0"
                to="0.95 0"
                dur="1.65s"
                repeatCount="1"
                fill="freeze"
              />
            </linearGradient>
          </defs>
        ) : null}
        {dots.map((pt, i) => (
          <circle key={i} cx={pt.cx} cy={pt.cy} r={RADIUS} />
        ))}
      </svg>
    </span>
  );
}
