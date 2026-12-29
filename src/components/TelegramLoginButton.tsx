import { useEffect, useId, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { TelegramWidgetUser } from '../types/finance';
import { AuraRipple } from './AuraRipple';

interface TelegramLoginButtonProps {
  enabled: boolean;
  botUsername: string | null;
  label: string;
  disabledHint?: string;
  busy?: boolean;
  compact?: boolean;
  onAuth: (user: TelegramWidgetUser) => void;
  onUnavailable?: () => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

export function TelegramIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="telegram-icon-svg"
    >
      <path
        d="M20.665 3.717 2.935 10.554c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434Z"
        fill="currentColor"
      />
    </svg>
  );
}

declare global {
  interface Window {
    [key: `__icTelegramAuth_${string}`]: ((user: TelegramWidgetUser) => void) | undefined;
  }
}

export function TelegramLoginButton({
  enabled,
  botUsername,
  label,
  disabledHint,
  busy = false,
  compact = false,
  onAuth,
  onUnavailable
}: TelegramLoginButtonProps) {
  const prefersReduced = useReducedMotion();
  const widgetHostRef = useRef<HTMLDivElement | null>(null);
  const onAuthRef = useRef(onAuth);
  onAuthRef.current = onAuth;
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');

  useEffect(() => {
    if (!enabled || !botUsername) return;
    const host = widgetHostRef.current;
    if (!host) return;

    const cbName = `__icTelegramAuth_${rawId}` as `__icTelegramAuth_${string}`;
    window[cbName] = (user: TelegramWidgetUser) => {
      onAuthRef.current(user);
    };

    host.replaceChildren();
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.setAttribute('data-telegram-login', botUsername);
    script.setAttribute('data-size', compact ? 'medium' : 'large');
    script.setAttribute('data-radius', '20');
    script.setAttribute('data-request-access', 'write');
    script.setAttribute('data-onauth', `${cbName}(user)`);
    host.appendChild(script);

    return () => {
      delete window[cbName];
      host.replaceChildren();
    };
  }, [enabled, botUsername, compact, rawId]);

  if (!enabled || !botUsername) {
    const canTapUnavailable = Boolean(onUnavailable) && !busy;
    return (
      <div className={compact ? 'telegram-auth-wrap is-compact' : 'telegram-auth-wrap'}>
        <motion.button
          type="button"
          className={
            compact
              ? canTapUnavailable
                ? 'telegram-action-btn is-compact'
                : 'telegram-action-btn is-compact is-pending'
              : canTapUnavailable
                ? 'telegram-action-btn'
                : 'telegram-action-btn is-pending'
          }
          disabled={!canTapUnavailable}
          aria-disabled={!canTapUnavailable ? 'true' : undefined}
          onClick={canTapUnavailable ? onUnavailable : undefined}
          whileTap={canTapUnavailable && !prefersReduced ? { scale: 0.965 } : undefined}
          transition={TACTILE_SPRING}
        >
          {canTapUnavailable ? <AuraRipple tone="ghost" /> : null}
          <TelegramIcon size={compact ? 15 : 18} />
          <span>{label}</span>
        </motion.button>
        {disabledHint ? <p className="telegram-setup-hint">{disabledHint}</p> : null}
      </div>
    );
  }

  return (
    <div className={compact ? 'telegram-auth-wrap is-compact' : 'telegram-auth-wrap'}>
      <div
        className={busy ? 'telegram-widget-shell is-busy' : 'telegram-widget-shell'}
        aria-label={label}
      >
        <div ref={widgetHostRef} className="telegram-widget-host" />
      </div>
    </div>
  );
}
