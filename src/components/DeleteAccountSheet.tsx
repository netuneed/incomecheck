import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, ExternalLink, Trash2, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic, resolveApiUrl } from '../lib/nativeBridge';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface DeleteAccountSheetProps {
  open: boolean;
  username: string;
  isOnline: boolean;
  keyboardOpen: boolean;
  dict: CopyDictionary;
  onConfirmDelete: (input: { password?: string; confirmSession?: boolean }) => Promise<void>;
  onClose: () => void;
}

export function DeleteAccountSheet({
  open,
  username,
  isOnline,
  keyboardOpen,
  dict,
  onConfirmDelete,
  onClose
}: DeleteAccountSheetProps) {
  const prefersReduced = useReducedMotion();
  const submitLockRef = useRef(false);
  const [password, setPassword] = useState('');
  const [useSessionMode, setUseSessionMode] = useState(false);
  const [sessionConfirmed, setSessionConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      submitLockRef.current = false;
      setPassword('');
      setUseSessionMode(false);
      setSessionConfirmed(false);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);

    if (!useSessionMode) {
      if (!password.trim()) {
        haptic('error');
        setError(dict.deleteAccountConfirmRequired);
        return;
      }
    } else if (!sessionConfirmed) {
      haptic('error');
      setError(dict.deleteAccountConfirmRequired);
      return;
    }

    submitLockRef.current = true;
    haptic('delete');
    setBusy(true);
    try {
      await onConfirmDelete(
        useSessionMode ? { confirmSession: true } : { password }
      );
      onClose();
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : dict.errorDeleteAccountGeneric);
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay is-top-modal" />
        <Drawer.Content
          className={`vaul-content is-contact-disclaimer-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
        >
          <div className="vaul-handle-bar" aria-hidden="true" />
          <form className="contact-disclaimer-body" noValidate onSubmit={handleSubmit}>
            <div className="contact-disclaimer-head">
              <div className="delete-account-icon-badge" aria-hidden="true">
                <AlertTriangle size={22} strokeWidth={1.9} />
              </div>
              <button
                type="button"
                className="sheet-close-btn"
                aria-label={dict.closeLabel}
                onClick={() => {
                  haptic('tap');
                  onClose();
                }}
              >
                <X size={18} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>

            <Drawer.Title className="contact-disclaimer-title">
              {dict.deleteAccountSheetTitle}
            </Drawer.Title>

            <Drawer.Description className="contact-disclaimer-text">
              {dict.deleteAccountSheetWarning}
            </Drawer.Description>

            <p className="contact-disclaimer-subtext">@{username}</p>

            {!useSessionMode ? (
              <input
                type="password"
                className="text-input"
                autoComplete="current-password"
                placeholder={dict.deleteAccountPasswordPlaceholder}
                aria-label={dict.deleteAccountPasswordPlaceholder}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
              />
            ) : (
              <button
                type="button"
                role="checkbox"
                aria-checked={sessionConfirmed}
                className={
                  sessionConfirmed
                    ? 'delete-session-check-btn is-checked'
                    : 'delete-session-check-btn'
                }
                onClick={() => {
                  haptic('tap');
                  setSessionConfirmed((v) => !v);
                  if (error) setError(null);
                }}
              >
                <span className="delete-session-checkbox" aria-hidden="true">
                  {sessionConfirmed ? <Check size={14} strokeWidth={2.6} /> : null}
                </span>
                <span>{dict.deleteAccountConfirmSessionLabel}</span>
              </button>
            )}

            <button
              type="button"
              className="delete-mode-toggle-btn"
              onClick={() => {
                haptic('tap');
                setUseSessionMode((v) => !v);
                setError(null);
              }}
            >
              {useSessionMode
                ? dict.deleteAccountUsePasswordToggle
                : dict.deleteAccountNoPasswordToggle}
            </button>

            <div className="form-error-slot" role="alert" aria-live="polite">
              {error ? <p className="form-error">{error}</p> : null}
            </div>

            <div className="contact-disclaimer-actions">
              <motion.button
                type="submit"
                className="danger-action-btn"
                disabled={busy || !isOnline}
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
              >
                <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                <span>{dict.deleteAccountSubmitBtn}</span>
              </motion.button>

              <button
                type="button"
                className="secondary-action-btn"
                onClick={() => {
                  haptic('tap');
                  onClose();
                }}
              >
                {dict.settingsCancel}
              </button>

              <a
                href={resolveApiUrl('/delete-account')}
                target="_blank"
                rel="noopener noreferrer"
                className="delete-web-info-link"
                onClick={() => haptic('tap')}
              >
                <span>{dict.deleteAccountWebLink}</span>
                <ExternalLink size={13} strokeWidth={1.9} aria-hidden="true" />
              </a>
            </div>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
