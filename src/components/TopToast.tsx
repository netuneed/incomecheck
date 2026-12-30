import { AlertCircle, CheckCircle2, RotateCcw, Sparkles, WifiOff } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import { haptic } from '../lib/nativeBridge';
import type { ToastKind } from '../types/finance';

export interface TopToastData {
  id: number;
  message: string;
  kind: ToastKind;
  offline?: boolean;
  undoActionId?: string;
}

interface TopToastProps {
  toast: TopToastData | null;
  undoLabel: string;
  dismissAria: string;
  hasSidebar?: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

function ToastLeadingIcon({ kind, offline }: { kind: ToastKind; offline?: boolean }) {
  if (kind === 'success') {
    return <CheckCircle2 size={18} strokeWidth={2.2} className="top-toast-icon is-success" aria-hidden="true" />;
  }
  if (kind === 'warn') {
    if (offline) {
      return <WifiOff size={17} strokeWidth={2.2} className="top-toast-icon is-warn" aria-hidden="true" />;
    }
    return <AlertCircle size={18} strokeWidth={2.2} className="top-toast-icon is-warn" aria-hidden="true" />;
  }
  return <Sparkles size={17} strokeWidth={2.1} className="top-toast-icon is-info" aria-hidden="true" />;
}

export function TopToast({
  toast,
  undoLabel,
  dismissAria,
  hasSidebar = false,
  onUndo,
  onDismiss
}: TopToastProps) {
  const prefersReduced = useReducedMotion();

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y < -20 || info.velocity.y < -160) {
      onDismiss();
    }
  };

  return (
    <div
      className={hasSidebar ? 'top-toast-anchor has-desktop-sidebar' : 'top-toast-anchor'}
      aria-live="polite"
      aria-atomic="true"
    >
      <AnimatePresence mode="wait">
        {toast ? (
          <motion.div
            key={toast.id}
            role="status"
            aria-label={toast.message}
            className={`top-toast-island is-${toast.kind}${toast.undoActionId ? ' has-undo' : ''}`}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -28, scale: 0.94 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -24, scale: 0.95 }}
            transition={
              prefersReduced
                ? { duration: 0.08 }
                : { type: 'spring', stiffness: 460, damping: 32, mass: 0.85 }
            }
            drag={prefersReduced ? false : 'y'}
            dragConstraints={{ top: -84, bottom: 6 }}
            dragElastic={{ top: 0.35, bottom: 0.1 }}
            dragSnapToOrigin
            onDragEnd={handleDragEnd}
            title={dismissAria}
          >
            <span className="top-toast-leading">
              <ToastLeadingIcon kind={toast.kind} offline={toast.offline} />
            </span>

            <span className="top-toast-message">{toast.message}</span>

            {toast.undoActionId ? (
              <motion.button
                type="button"
                className="top-toast-undo-btn"
                onClick={() => {
                  haptic('double');
                  onUndo();
                }}
                whileTap={prefersReduced ? undefined : { scale: 0.95 }}
              >
                <span className="top-toast-undo-pill">
                  <RotateCcw size={13} strokeWidth={2.3} aria-hidden="true" />
                  <span>{undoLabel}</span>
                </span>
              </motion.button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
