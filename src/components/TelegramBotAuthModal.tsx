import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, X, XCircle } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import {
  exchangeTelegramBotLink,
  exchangeTelegramBotLogin,
  pollTelegramBotAuth,
  startTelegramBotAuth
} from '../lib/api';
import {
  createPkcePair,
  getClientDeviceLabel,
  haptic,
  isNativePlatform,
  openTelegramBotDeepLink,
  subscribeNativeAppResume
} from '../lib/nativeBridge';
import { useIsDesktop } from '../lib/useIsDesktop';
import type { AuthUser, TelegramLinkInfo } from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { QrCodeSvg } from './QrCodeSvg';
import { TelegramIcon } from './TelegramLoginButton';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const POLL_INTERVAL_MS = 2000;

type FlowPhase = 'starting' | 'pending' | 'exchanging' | 'done' | 'cancelled' | 'expired' | 'error';

interface ActiveChallenge {
  stateToken: string;
  pkceVerifier: string;
  deepLink: string;
  botUsername: string;
  expiresAt: string;
}

interface TelegramBotAuthModalProps {
  open: boolean;
  mode: 'login' | 'link';
  botUsername: string | null;
  inviteCode?: string;
  dict: CopyDictionary;
  onLoginSuccess?: (res: {
    user: AuthUser;
    passkeyCount: number;
    telegramLink: TelegramLinkInfo | null;
  }) => void;
  onLinkSuccess?: (link: TelegramLinkInfo) => void;
  onError?: (message: string) => void;
  onClose: () => void;
}

export function TelegramBotAuthModal({
  open,
  mode,
  botUsername,
  inviteCode,
  dict,
  onLoginSuccess,
  onLinkSuccess,
  onError,
  onClose
}: TelegramBotAuthModalProps) {
  const prefersReduced = useReducedMotion();
  const isDesktop = useIsDesktop();
  const native = isNativePlatform();

  const [phase, setPhase] = useState<FlowPhase>('starting');
  const [challenge, setChallenge] = useState<ActiveChallenge | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(300);

  const challengeRef = useRef<ActiveChallenge | null>(null);
  const exchangingRef = useRef(false);
  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);

  challengeRef.current = challenge;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const launchChallenge = useCallback(async () => {
    exchangingRef.current = false;
    pollInFlightRef.current = false;
    setPhase('starting');
    setErrorMessage(null);
    setChallenge(null);

    try {
      const pkce = await createPkcePair();
      const started = await startTelegramBotAuth({
        pkceChallenge: pkce.challenge,
        mode,
        deviceLabel: getClientDeviceLabel(),
        inviteCode: mode === 'login' && inviteCode?.trim() ? inviteCode.trim() : undefined
      });
      if (!mountedRef.current) return;

      const next: ActiveChallenge = {
        stateToken: started.stateToken,
        pkceVerifier: pkce.verifier,
        deepLink: started.deepLink,
        botUsername: started.botUsername || botUsername || 'IncomeCheckAppBot',
        expiresAt: started.expiresAt
      };
      challengeRef.current = next;
      setChallenge(next);
      setSecondsLeft(
        Math.max(1, Math.round((new Date(started.expiresAt).getTime() - Date.now()) / 1000))
      );
      setPhase('pending');

      if (native) {
        void openTelegramBotDeepLink(next.botUsername, next.stateToken);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : dict.tgBotErrorGeneric;
      setErrorMessage(msg);
      setPhase('error');
      haptic('error');
    }
  }, [botUsername, dict.tgBotErrorGeneric, inviteCode, mode, native]);

  const completeExchange = useCallback(
    async (active: ActiveChallenge) => {
      if (exchangingRef.current) return;
      exchangingRef.current = true;
      setPhase('exchanging');
      try {
        if (mode === 'link') {
          const res = await exchangeTelegramBotLink({
            stateToken: active.stateToken,
            pkceVerifier: active.pkceVerifier
          });
          if (!mountedRef.current) return;
          setPhase('done');
          haptic('confirm');
          onLinkSuccess?.(res.telegramLink);
          onClose();
        } else {
          const res = await exchangeTelegramBotLogin({
            stateToken: active.stateToken,
            pkceVerifier: active.pkceVerifier,
            inviteCode: inviteCode?.trim() || undefined
          });
          if (!mountedRef.current) return;
          setPhase('done');
          haptic('confirm');
          onLoginSuccess?.({
            user: res.user,
            passkeyCount: res.passkeyCount,
            telegramLink: res.telegramLink
          });
          onClose();
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : dict.tgBotErrorGeneric;
        setErrorMessage(msg);
        setPhase('error');
        haptic('error');
        onError?.(msg);
      } finally {
        exchangingRef.current = false;
      }
    },
    [dict.tgBotErrorGeneric, inviteCode, mode, onClose, onError, onLinkSuccess, onLoginSuccess]
  );

  const pollOnce = useCallback(async () => {
    const active = challengeRef.current;
    if (!active || exchangingRef.current || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    try {
      const res = await pollTelegramBotAuth(active.stateToken);
      if (!mountedRef.current) return;
      if (res.status === 'confirmed') {
        await completeExchange(active);
      } else if (res.status === 'cancelled') {
        setPhase('cancelled');
        haptic('warning');
      } else if (res.status === 'expired') {
        setPhase('expired');
      }
    } catch {
      // Transient network hiccup while switching apps: keep polling cleanly
    } finally {
      pollInFlightRef.current = false;
    }
  }, [completeExchange]);

  useEffect(() => {
    if (!open) {
      challengeRef.current = null;
      exchangingRef.current = false;
      pollInFlightRef.current = false;
      setChallenge(null);
      setErrorMessage(null);
      return;
    }
    void launchChallenge();
  }, [open, launchChallenge]);

  // Poll every 2s + immediate poll on visibility / focus / Android appStateChange
  useEffect(() => {
    if (!open || phase !== 'pending' || !challenge) return;

    const intervalId = window.setInterval(() => {
      void pollOnce();
    }, POLL_INTERVAL_MS);

    const countdownId = window.setInterval(() => {
      const left = Math.max(
        0,
        Math.round((new Date(challenge.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(left);
      if (left <= 0) {
        setPhase('expired');
      }
    }, 1000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const unsubResume = subscribeNativeAppResume(() => {
      void pollOnce();
    });

    return () => {
      window.clearInterval(intervalId);
      window.clearInterval(countdownId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      unsubResume();
    };
  }, [open, phase, challenge, pollOnce]);

  const activeBot = challenge?.botUsername || botUsername || 'IncomeCheckAppBot';
  const titleText =
    mode === 'link' ? dict.tgBotLinkTitle(activeBot) : dict.tgBotLoginTitle(activeBot);
  const minutes = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');

  const handleOpenTelegram = () => {
    if (!challenge) return;
    haptic('tap');
    void openTelegramBotDeepLink(challenge.botUsername, challenge.stateToken);
  };

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      shouldScaleBackground={!isDesktop}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay is-top-modal" />
        <Drawer.Content className="vaul-content is-tg-bot-sheet">
          <div className="vaul-handle-bar" aria-hidden="true" />
          <div className="tg-bot-sheet-body">
            <div className="contact-disclaimer-head">
              <div className="tg-bot-icon-badge" aria-hidden="true">
                <TelegramIcon size={22} />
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

            <Drawer.Title className="tg-bot-title">{titleText}</Drawer.Title>
            <Drawer.Description className="tg-bot-subtitle">
              {native ? dict.tgBotNativeHint : dict.tgBotWebQrHint}
            </Drawer.Description>

            {phase === 'starting' ? (
              <div className="tg-bot-status-box">
                <RefreshCw size={18} strokeWidth={2} className="spin-icon" aria-hidden="true" />
                <span>{dict.tgBotStartingStatus}</span>
              </div>
            ) : null}

            {phase === 'pending' && challenge ? (
              <>
                {!native ? (
                  <div className="tg-bot-qr-stage">
                    <QrCodeSvg
                      value={challenge.deepLink}
                      size={204}
                      label={`QR @${challenge.botUsername}`}
                    />
                  </div>
                ) : null}

                <div className="tg-bot-status-box is-waiting" role="status" aria-live="polite">
                  <span className="tg-bot-pulse-dot" aria-hidden="true" />
                  <span>{dict.tgBotWaitingStatus}</span>
                  <span className="tg-bot-timer tabular">
                    {minutes}:{secs}
                  </span>
                </div>

                <div className="tg-bot-actions">
                  {native ? (
                    <motion.button
                      type="button"
                      className="primary-submit-btn"
                      whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                      transition={TACTILE_SPRING}
                      onClick={handleOpenTelegram}
                    >
                      <AuraRipple tone="cta" />
                      <TelegramIcon size={18} tone="inherit" />
                      <span>{dict.tgBotOpenAgainBtn}</span>
                    </motion.button>
                  ) : (
                    <motion.a
                      href={challenge.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="primary-submit-btn tg-bot-link-btn"
                      whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                      transition={TACTILE_SPRING}
                      onClick={() => haptic('tap')}
                    >
                      <AuraRipple tone="cta" />
                      <TelegramIcon size={18} tone="inherit" />
                      <span>{dict.tgBotOpenDesktopBtn}</span>
                      <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                    </motion.a>
                  )}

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
                </div>
              </>
            ) : null}

            {phase === 'exchanging' || phase === 'done' ? (
              <div className="tg-bot-status-box is-confirmed" role="status" aria-live="polite">
                <CheckCircle2 size={19} strokeWidth={2.1} aria-hidden="true" />
                <span>{dict.tgBotConfirmedStatus}</span>
              </div>
            ) : null}

            {phase === 'cancelled' || phase === 'expired' || phase === 'error' ? (
              <>
                <div className="tg-bot-status-box is-error" role="alert" aria-live="polite">
                  <XCircle size={19} strokeWidth={2.1} aria-hidden="true" />
                  <span>
                    {phase === 'cancelled'
                      ? dict.tgBotCancelledStatus
                      : phase === 'expired'
                        ? dict.tgBotExpiredStatus
                        : errorMessage || dict.tgBotErrorGeneric}
                  </span>
                </div>

                <div className="tg-bot-actions">
                  <motion.button
                    type="button"
                    className="primary-submit-btn"
                    whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                    transition={TACTILE_SPRING}
                    onClick={() => {
                      haptic('tap');
                      void launchChallenge();
                    }}
                  >
                    <AuraRipple tone="cta" />
                    <RefreshCw size={16} strokeWidth={2.2} aria-hidden="true" />
                    <span>{dict.retryLabel}</span>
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
                </div>
              </>
            ) : null}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
