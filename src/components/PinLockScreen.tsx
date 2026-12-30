import { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Fingerprint, Lock, LogOut } from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { fetchPasskeyLoginOptions, verifyPasskeyLogin } from '../lib/api';
import { haptic } from '../lib/nativeBridge';
import { getPinLockoutRemainingMs, verifyPinForUser } from '../lib/pinCrypto';
import type { AuthUser } from '../types/finance';
import { AuraRipple } from './AuraRipple';

interface PinLockScreenProps {
  user: AuthUser;
  isOnline: boolean;
  hasPasskey: boolean;
  offlinePendingCount?: number;
  dict: CopyDictionary;
  onUnlocked: () => void;
  onLogout: () => void;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const KEY_SPRING = { type: 'spring' as const, stiffness: 480, damping: 22 };
const DOT_SPRING = { type: 'spring' as const, stiffness: 520, damping: 20 };

export function PinLockScreen({
  user,
  isOnline,
  hasPasskey,
  offlinePendingCount = 0,
  dict,
  onUnlocked,
  onLogout
}: PinLockScreenProps) {
  const prefersReduced = useReducedMotion();
  const [digits, setDigits] = useState('');
  const digitsRef = useRef('');
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorFlash, setErrorFlash] = useState(false);
  const [shakeCount, setShakeCount] = useState(0);
  const [checking, setChecking] = useState(false);
  const [lockSeconds, setLockSeconds] = useState(() =>
    Math.ceil(getPinLockoutRemainingMs(user.id) / 1000)
  );
  const flashTimerRef = useRef<number | null>(null);

  const canPasskeyUnlock =
    isOnline && hasPasskey && typeof window !== 'undefined' && browserSupportsWebAuthn();

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const rem = Math.ceil(getPinLockoutRemainingMs(user.id) / 1000);
      setLockSeconds(rem);
      if (rem <= 0) setError(null);
    }, 500);
    return () => window.clearInterval(timer);
  }, [lockSeconds, user.id]);

  const triggerErrorFlash = useCallback(() => {
    setErrorFlash(true);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setErrorFlash(false);
      flashTimerRef.current = null;
    }, 480);
  }, []);

  const submitPin = useCallback(
    async (pinValue: string) => {
      setChecking(true);
      try {
        const res = await verifyPinForUser(user.id, pinValue);
        if (res.ok) {
          digitsRef.current = '';
          setDigits('');
          setError(null);
          haptic('confirm');
          onUnlocked();
          return;
        }
        digitsRef.current = '';
        setDigits('');
        setShakeCount((c) => c + 1);
        triggerErrorFlash();
        if (res.lockedMs > 0) {
          haptic('warning');
          const secs = Math.ceil(res.lockedMs / 1000);
          setLockSeconds(secs);
          setError(dict.pinLockoutError(secs));
        } else {
          haptic('error');
          setError(dict.pinWrongError);
        }
      } finally {
        setChecking(false);
      }
    },
    [dict, onUnlocked, triggerErrorFlash, user.id]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (checking || lockSeconds > 0) return;
      if (digitsRef.current.length >= 4) return;
      haptic('tap');
      setError(null);
      setErrorFlash(false);
      const next = digitsRef.current + digit;
      digitsRef.current = next;
      setDigits(next);
      if (next.length === 4) {
        void submitPin(next);
      }
    },
    [checking, lockSeconds, submitPin]
  );

  const handleBackspace = useCallback(() => {
    if (checking) return;
    haptic('tap');
    const next = digitsRef.current.slice(0, -1);
    digitsRef.current = next;
    setDigits(next);
  }, [checking]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        digitsRef.current = '';
        setDigits('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleBackspace, handleDigit]);

  const handlePasskeyUnlock = async () => {
    setError(null);
    haptic('tap');
    setChecking(true);
    try {
      const { challengeId, options } = await fetchPasskeyLoginOptions();
      const assertion = await startAuthentication({ optionsJSON: options });
      const res = await verifyPasskeyLogin({ challengeId, response: assertion });
      if (res.verified && res.user.id === user.id) {
        haptic('confirm');
        onUnlocked();
      } else {
        setShakeCount((c) => c + 1);
        triggerErrorFlash();
        haptic('error');
        setError(dict.pinWrongError);
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'NotAllowedError')) {
        haptic('error');
        setError(err instanceof Error ? err.message : dict.pinWrongError);
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="app-viewport">
      <main className="pin-frame">
        <motion.div
          className="pin-header"
          initial={prefersReduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.34, ease: [0.23, 1, 0.32, 1] }}
        >
          <motion.div
            className="pin-lock-icon"
            aria-hidden="true"
            animate={
              errorFlash && !prefersReduced
                ? { scale: [1, 1.12, 0.94, 1] }
                : { scale: 1 }
            }
            transition={{ duration: 0.34 }}
          >
            <Lock size={26} strokeWidth={1.85} />
          </motion.div>
          <h1 className="pin-title">{dict.pinEnterTitle}</h1>
          <p className="pin-user-label">
            {user.displayName} (@{user.username})
          </p>

          <motion.div
            key={shakeCount}
            className="pin-dots"
            role="status"
            aria-label={`${digits.length} / 4`}
            animate={
              shakeCount > 0 && !prefersReduced
                ? { x: [0, -12, 12, -8, 8, -3, 0] }
                : { x: 0 }
            }
            transition={{ duration: 0.36, ease: [0.23, 1, 0.32, 1] }}
          >
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < digits.length;
              const dotClass = errorFlash
                ? 'pin-dot is-error'
                : filled
                  ? 'pin-dot is-filled'
                  : 'pin-dot';
              return (
                <motion.span
                  key={idx}
                  className={dotClass}
                  initial={false}
                  animate={
                    prefersReduced
                      ? undefined
                      : errorFlash
                        ? { scale: [1, 1.24, 0.96, 1] }
                        : filled
                          ? { scale: [0.6, 1.24, 1.08] }
                          : { scale: 1 }
                  }
                  transition={errorFlash ? { duration: 0.34 } : DOT_SPRING}
                />
              );
            })}
          </motion.div>

          <p className="pin-error-slot" role="alert">
            {lockSeconds > 0 ? dict.pinLockoutError(lockSeconds) : (error ?? '')}
          </p>
        </motion.div>

        <motion.div
          className="pin-keypad"
          role="group"
          aria-label={dict.pinEnterTitle}
          initial={prefersReduced ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, delay: 0.06, ease: [0.23, 1, 0.32, 1] }}
        >
          {DIGITS.map((digit) => (
            <motion.button
              key={digit}
              type="button"
              className="pin-key tabular"
              disabled={checking || lockSeconds > 0}
              onClick={() => handleDigit(digit)}
              whileTap={prefersReduced ? undefined : { scale: 0.9 }}
              transition={KEY_SPRING}
            >
              <AuraRipple tone="pin" />
              <span className="pin-key-glyph">{digit}</span>
            </motion.button>
          ))}

          {canPasskeyUnlock ? (
            <motion.button
              type="button"
              className="pin-key pin-key-action"
              disabled={checking}
              onClick={() => void handlePasskeyUnlock()}
              aria-label={dict.pinUnlockPasskey}
              whileTap={prefersReduced ? undefined : { scale: 0.9 }}
              transition={KEY_SPRING}
            >
              <AuraRipple tone="pin" />
              <Fingerprint size={24} strokeWidth={2} aria-hidden="true" />
            </motion.button>
          ) : (
            <div className="pin-key-spacer" aria-hidden="true" />
          )}

          <motion.button
            type="button"
            className="pin-key tabular"
            disabled={checking || lockSeconds > 0}
            onClick={() => handleDigit('0')}
            whileTap={prefersReduced ? undefined : { scale: 0.9 }}
            transition={KEY_SPRING}
          >
            <AuraRipple tone="pin" />
            <span className="pin-key-glyph">0</span>
          </motion.button>

          <motion.button
            type="button"
            className="pin-key pin-key-action"
            disabled={checking || digits.length === 0}
            onClick={handleBackspace}
            aria-label={dict.pinBackspaceAria}
            whileTap={prefersReduced ? undefined : { scale: 0.9 }}
            transition={KEY_SPRING}
          >
            <AuraRipple tone="pin" />
            <Delete size={22} strokeWidth={2} aria-hidden="true" />
          </motion.button>
        </motion.div>

        <div className="pin-footer">
          {confirmLogout ? (
            <div className="pin-logout-confirm">
              <p className="form-error">{dict.settingsLogoutOfflineWarn(offlinePendingCount)}</p>
              <div className="two-col-grid">
                <button
                  type="button"
                  className="secondary-action-btn"
                  onClick={() => {
                    haptic('tap');
                    setConfirmLogout(false);
                  }}
                >
                  {dict.settingsCancel}
                </button>
                <button
                  type="button"
                  className="danger-action-btn"
                  onClick={() => {
                    haptic('delete');
                    onLogout();
                  }}
                >
                  {dict.settingsLogoutConfirm}
                </button>
              </div>
            </div>
          ) : (
            <motion.button
              type="button"
              className="pin-logout-btn"
              onClick={() => {
                if (offlinePendingCount > 0) {
                  haptic('warning');
                  setConfirmLogout(true);
                  return;
                }
                haptic('delete');
                onLogout();
              }}
              whileTap={prefersReduced ? undefined : { scale: 0.95 }}
              transition={KEY_SPRING}
            >
              <AuraRipple tone="ghost" />
              <LogOut size={16} strokeWidth={2} aria-hidden="true" />
              <span>{dict.pinLogoutButton}</span>
            </motion.button>
          )}
        </div>
      </main>
    </div>
  );
}
