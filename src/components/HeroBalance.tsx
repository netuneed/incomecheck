import { useEffect, useRef, useState, type PointerEvent } from 'react';
import NumberFlow from '@number-flow/react';
import type { CopyDictionary } from '../i18n/dictionary';
import type { HeroAnimationMode, ThemeId } from '../types/finance';
import { DotMatrixAmount } from './DotMatrixText';
import { HeroAura } from './HeroAura';

export interface HeroWavePulse {
  seq: number;
  energy: number;
  x?: number;
}

interface HeroBalanceProps {
  receivedTotal: number;
  pendingTotal: number;
  theme: ThemeId;
  heroAnimation: HeroAnimationMode;
  dict: CopyDictionary;
  externalPulse?: HeroWavePulse;
  paused?: boolean;
}

const HERO_SPIN_TIMING = { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
const HERO_TRANSFORM_TIMING = { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };

export function HeroBalance({
  receivedTotal,
  pendingTotal,
  theme,
  heroAnimation,
  dict,
  externalPulse,
  paused = false
}: HeroBalanceProps) {
  const [wavePulse, setWavePulse] = useState({ seq: 0, energy: 0, x: 0.5 });
  const lastMoveAtRef = useRef(0);

  useEffect(() => {
    if (!externalPulse || externalPulse.seq === 0) return;
    setWavePulse((prev) => ({
      seq: prev.seq + 1,
      energy: externalPulse.energy,
      x: externalPulse.x ?? 0.5
    }));
  }, [externalPulse]);

  const handlePointerInteract = (e: PointerEvent<HTMLElement>) => {
    if (e.type === 'pointermove') {
      if (e.pointerType === 'touch') return;
      const now = performance.now();
      if (now - lastMoveAtRef.current < 160) return;
      lastMoveAtRef.current = now;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX =
      rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0.5;
    setWavePulse((prev) => ({
      seq: prev.seq + 1,
      energy: e.type === 'pointerdown' ? 1.15 : 0.45,
      x: relX
    }));
  };

  return (
    <section
      className="hero-zone"
      aria-label="Monthly balance"
      onPointerMove={handlePointerInteract}
      onPointerDown={handlePointerInteract}
    >
      {heroAnimation === 'aurora' || heroAnimation === 'silk' ? (
        <HeroAura
          mode={heroAnimation}
          theme={theme}
          pointerEnergy={wavePulse.energy}
          pointerX={wavePulse.x}
          pulseSeq={wavePulse.seq}
          paused={paused}
        />
      ) : null}

      <div className="hero-content">
        <h1 className="hero-amount tabular">
          {theme === 'aura' ? (
            <DotMatrixAmount value={receivedTotal} className="hero-dot-amount" shimmer paused={paused} />
          ) : (
            <>
              <NumberFlow
                value={Math.round(receivedTotal)}
                locales={dict.locale}
                format={{ useGrouping: true, maximumFractionDigits: 0 }}
                prefix={receivedTotal > 0 ? '+' : undefined}
                spinTiming={HERO_SPIN_TIMING}
                transformTiming={HERO_TRANSFORM_TIMING}
                respectMotionPreference
                className="hero-number-flow"
              />
              <span>₽</span>
            </>
          )}
        </h1>

        <p className="hero-pending-line tabular">
          {pendingTotal > 0 ? (
            <>
              <span className="hero-pending-prefix">{dict.expectedMorePrefix} </span>
              <span className="hero-pending-value">
                <NumberFlow
                  value={Math.round(pendingTotal)}
                  locales={dict.locale}
                  format={{ useGrouping: true, maximumFractionDigits: 0 }}
                  prefix="+"
                  suffix=" ₽"
                  spinTiming={HERO_SPIN_TIMING}
                  transformTiming={HERO_TRANSFORM_TIMING}
                  respectMotionPreference
                />
              </span>
            </>
          ) : (
            <span className="hero-pending-prefix">{dict.allPaidUp}</span>
          )}
        </p>
      </div>

      {heroAnimation === 'waves' ? (
        <div className="hero-waves-band">
          <HeroAura
            mode="waves"
            theme={theme}
            pointerEnergy={wavePulse.energy}
            pointerX={wavePulse.x}
            pulseSeq={wavePulse.seq}
            paused={paused}
          />
        </div>
      ) : (
        <div className="hero-waves-spacer" aria-hidden="true" />
      )}
    </section>
  );
}
