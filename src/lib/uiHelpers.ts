import { haptic } from './nativeBridge';

/**
 * Shared guard for Vaul `onPointerDownOutside` / `onInteractOutside` so tapping
 * the persistent 5-icon bottom bar, the unified fixed CTA layer, or the portaled
 * OLED date picker never dismisses the active drawer underneath.
 */
export function isPersistentDockOrPortalTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('.persistent-bottom-nav, .bottom-dock-wrap, .oled-date-portal-layer'))
  );
}

/**
 * Uses the native Web Share API (`navigator.share`) when available, ignoring user
 * dismissal (`AbortError`), and falls back cleanly to clipboard copy.
 */
export async function shareOrCopyReminder(
  text: string,
  title = 'IncomeCheck'
): Promise<'shared' | 'copied' | 'cancelled' | 'fallback'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      haptic('confirm');
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to clipboard copy when share is unsupported in current context
    }
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      haptic('confirm');
      return 'copied';
    }
  } catch {
    // ignore clipboard error
  }

  return 'fallback';
}
