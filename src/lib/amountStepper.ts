export const ADAPTIVE_STEP_THRESHOLD = 5000;
export const ADAPTIVE_STEP_SMALL = 500;
export const ADAPTIVE_STEP_LARGE = 1000;

/**
 * Adaptive stepper rule (v0.9.6):
 * - Below 5 000 ₽: step is 500 ₽
 * - At or above 5 000 ₽: step is 1 000 ₽
 * - Exception on boundary for decrement: pressing `-` on exactly 5 000 ₽ steps down to 4 500 ₽
 *   (not 4 000 ₽), while `+` from 4 500 ₽ gives 5 000 ₽ and `+` from 5 000 ₽ gives 6 000 ₽.
 * - Minimum value is clamped at 0.
 */
export function getAdaptiveStep(currentAmount: number, direction: 'up' | 'down'): number {
  const safe = Number.isFinite(currentAmount) && currentAmount > 0 ? Math.round(currentAmount) : 0;
  if (direction === 'down') {
    return safe <= ADAPTIVE_STEP_THRESHOLD ? ADAPTIVE_STEP_SMALL : ADAPTIVE_STEP_LARGE;
  }
  return safe < ADAPTIVE_STEP_THRESHOLD ? ADAPTIVE_STEP_SMALL : ADAPTIVE_STEP_LARGE;
}

export function stepAmount(currentAmount: number, direction: 'up' | 'down'): number {
  const safe = Number.isFinite(currentAmount) && currentAmount > 0 ? Math.round(currentAmount) : 0;
  const step = getAdaptiveStep(safe, direction);
  if (direction === 'down') {
    return Math.max(0, safe - step);
  }
  return Math.min(100_000_000, safe + step);
}
