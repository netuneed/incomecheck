import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  Fingerprint,
  KeyRound,
  ShieldCheck,
  Ticket,
  UserPlus,
  X
} from 'lucide-react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import {
  fetchPasskeyLoginOptions,
  loginAccount,
  registerAccount,
  verifyPasskeyLogin
} from '../lib/api';
import { useAndroidBack } from '../lib/androidBackStack';
import { haptic, resolveApiUrl } from '../lib/nativeBridge';
import type {
  AuthUser,
  LangMode,
  RegistrationMode,
  TelegramConfig,
  TelegramLinkInfo,
  ToastKind,
  UserPrefs
} from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText } from './DotMatrixText';
import { HeroAura } from './HeroAura';
import { ShinyText } from './ShinyText';
import { TelegramBotAuthModal } from './TelegramBotAuthModal';
import { TelegramLoginButton } from './TelegramLoginButton';

interface AuthScreenProps {
  needsOwnerSetup: boolean;
  registrationMode: RegistrationMode;
  telegramConfig: TelegramConfig;
  initialInviteCode: string;
  prefs: UserPrefs;
  dict: CopyDictionary;
  offlineHint?: string | null;
  onUpdatePrefs: (patch: Partial<UserPrefs>) => void;
  onToast: (message: string, kind?: ToastKind) => void;
  onAuthenticated: (
    user: AuthUser,
    passkeyCount: number,
    telegramLink?: TelegramLinkInfo | null
  ) => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const STAGE_EASE = [0.23, 1, 0.32, 1] as const;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

function isInviteRelatedError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('приглаш') || lower.includes('invite');
}

export function AuthScreen({
  needsOwnerSetup,
  registrationMode,
  telegramConfig,
  initialInviteCode,
  prefs,
  dict,
  offlineHint,
  onUpdatePrefs,
  onToast,
  onAuthenticated
}: AuthScreenProps) {
  const prefersReduced = useReducedMotion();
  const canRegister = needsOwnerSetup || registrationMode !== 'closed';
  const [mode, setMode] = useState<'login' | 'register'>(() =>
    needsOwnerSetup || Boolean(initialInviteCode) ? 'register' : 'login'
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [honeypot, setHoneypot] = useState('');
  const [inviteFieldOpen, setInviteFieldOpen] = useState<boolean>(() => Boolean(initialInviteCode));
  const [busy, setBusy] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [telegramModalOpen, setTelegramModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [wavePulse, setWavePulse] = useState({ seq: 0, energy: 0, x: 0.5 });
  const lastTypePulseRef = useRef(0);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const inviteInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);
  const passkeyLockRef = useRef(false);
  const inviteFocusTimerRef = useRef<number | null>(null);

  useAndroidBack(langMenuOpen, () => {
    haptic('tap');
    setLangMenuOpen(false);
  });
  useAndroidBack(telegramModalOpen, () => {
    haptic('tap');
    setTelegramModalOpen(false);
  });

  const supportsPasskeys = typeof window !== 'undefined' && browserSupportsWebAuthn();

  const triggerWave = useCallback((energy: number, x = 0.5) => {
    setWavePulse((prev) => ({ seq: prev.seq + 1, energy, x }));
  }, []);

  const triggerTypingWave = useCallback(() => {
    const now = performance.now();
    if (now - lastTypePulseRef.current < 340) return;
    lastTypePulseRef.current = now;
    triggerWave(0.42, 0.32 + Math.random() * 0.36);
  }, [triggerWave]);

  useEffect(() => {
    if (needsOwnerSetup) {
      setMode('register');
      setInviteFieldOpen(false);
    } else if (initialInviteCode) {
      setInviteCode(initialInviteCode);
      setInviteFieldOpen(true);
      setMode('register');
    } else if (registrationMode === 'closed') {
      setMode('login');
    }
  }, [needsOwnerSetup, initialInviteCode, registrationMode]);

  const revealInviteField = useCallback((shouldFocus = true) => {
    setInviteFieldOpen(true);
    if (shouldFocus) {
      if (inviteFocusTimerRef.current !== null) {
        window.clearTimeout(inviteFocusTimerRef.current);
      }
      inviteFocusTimerRef.current = window.setTimeout(() => {
        inviteInputRef.current?.focus({ preventScroll: true });
        inviteFocusTimerRef.current = null;
      }, 60);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (inviteFocusTimerRef.current !== null) {
        window.clearTimeout(inviteFocusTimerRef.current);
      }
    };
  }, []);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);
    triggerWave(1.35, 0.5);

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      haptic('error');
      setError(dict.authErrorUsernameRequired);
      return;
    }
    if (!password) {
      haptic('error');
      setError(dict.authErrorPasswordRequired);
      return;
    }

    submitLockRef.current = true;
    setBusy(true);
    try {
      const res = await loginAccount({ username: trimmedUser, password });
      haptic('confirm');
      onAuthenticated(res.user, res.passkeyCount);
    } catch (err) {
      haptic('error');
      setError(err instanceof Error ? err.message : 'Ошибка входа');
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setError(null);
    triggerWave(1.35, 0.5);

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      haptic('error');
      setError(dict.authErrorUsernameRequired);
      return;
    }
    if (!USERNAME_PATTERN.test(trimmedUser)) {
      haptic('error');
      setError(dict.authErrorUsernameInvalid);
      return;
    }
    if (!password) {
      haptic('error');
      setError(dict.authErrorPasswordRequired);
      return;
    }
    if (password.length < 8) {
      haptic('error');
      setError(dict.authErrorPasswordShort);
      return;
    }

    submitLockRef.current = true;
    setBusy(true);
    try {
      const res = await registerAccount({
        username: trimmedUser,
        password,
        inviteCode: !needsOwnerSetup && inviteCode.trim() ? inviteCode.trim() : undefined,
        website: honeypot || undefined
      });
      haptic('confirm');
      onAuthenticated(res.user, 0, null);
    } catch (err) {
      haptic('error');
      const message = err instanceof Error ? err.message : 'Ошибка регистрации';
      if (!needsOwnerSetup && isInviteRelatedError(message)) {
        revealInviteField(true);
      }
      setError(message);
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  const handlePasskeyLogin = async () => {
    if (passkeyLockRef.current || submitLockRef.current) return;
    passkeyLockRef.current = true;
    setError(null);
    haptic('tap');
    triggerWave(1.15, 0.5);
    setPasskeyBusy(true);
    try {
      const { challengeId, options } = await fetchPasskeyLoginOptions();
      const assertion = await startAuthentication({ optionsJSON: options });
      const verified = await verifyPasskeyLogin({ challengeId, response: assertion });
      haptic('confirm');
      onAuthenticated(verified.user, verified.passkeyCount);
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setError(null);
      } else {
        haptic('error');
        setError(err instanceof Error ? err.message : 'Не удалось войти по Passkey');
      }
    } finally {
      passkeyLockRef.current = false;
      setPasskeyBusy(false);
    }
  };

  const handleTelegramUnavailable = () => {
    haptic('warning');
    triggerWave(0.85, 0.5);
    onToast(dict.authTelegramUnavailableToast, 'info');
  };

  const handleTelegramStart = () => {
    setError(null);
    haptic('tap');
    triggerWave(1.15, 0.5);
    setTelegramModalOpen(true);
  };

  const handleTelegramBotError = (message: string) => {
    if (!needsOwnerSetup && isInviteRelatedError(message)) {
      setTelegramModalOpen(false);
      setMode('register');
      revealInviteField(true);
      setError(message);
    }
  };

  useEffect(() => {
    if (!langMenuOpen) return;
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLangMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [langMenuOpen]);

  const selectLang = (nextLang: LangMode) => {
    haptic('tab');
    triggerWave(0.85, 0.85);
    onUpdatePrefs({ lang: nextLang });
    setLangMenuOpen(false);
  };

  const langOptions: Array<{ id: LangMode; label: string }> = [
    { id: 'hybrid', label: dict.langHybrid },
    { id: 'ru', label: dict.langRu },
    { id: 'en', label: dict.langEn }
  ];

  const switchMode = (nextMode: 'login' | 'register') => {
    haptic('tab');
    triggerWave(1.25, 0.5);
    setMode(nextMode);
    setError(null);
  };

  const langBadge =
    prefs.lang === 'hybrid' ? 'EN / RU' : prefs.lang === 'ru' ? 'RU' : 'EN';

  const anyBusy = busy || passkeyBusy || telegramModalOpen;
  const sparkPrimary = prefs.theme === 'swiss' ? '#FF5500' : '#8AB99E';
  const sparkSecondary = prefs.theme === 'swiss' ? '#EFECE4' : '#E6D7A8';

  const viewKey = !needsOwnerSetup && mode === 'login' ? 'login' : 'register';
  const activeErrorMessage = error ?? offlineHint ?? null;

  return (
    <div className="app-viewport">
      <main className="auth-frame">
        <motion.header
          className="auth-top-bar"
          initial={prefersReduced ? false : { opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: STAGE_EASE }}
        >
          <div className="auth-lang-menu-wrap" ref={langMenuRef}>
            <motion.button
              type="button"
              className={langMenuOpen ? 'auth-util-btn is-open' : 'auth-util-btn'}
              onClick={() => {
                haptic('tap');
                setLangMenuOpen((v) => !v);
              }}
              whileTap={prefersReduced ? undefined : { scale: 0.93 }}
              transition={TACTILE_SPRING}
              aria-label={dict.languageLabel}
              aria-expanded={langMenuOpen}
              aria-haspopup="menu"
            >
              <AuraRipple tone="ghost" />
              <span>{langBadge}</span>
              <ChevronDown
                size={14}
                strokeWidth={1.9}
                className={langMenuOpen ? 'month-label-caret is-open' : 'month-label-caret'}
                aria-hidden="true"
              />
            </motion.button>

            <AnimatePresence>
              {langMenuOpen ? (
                <motion.div
                  className="auth-lang-dropdown"
                  role="menu"
                  aria-label={dict.languageLabel}
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.96 }}
                  animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.96 }}
                  transition={{ duration: prefersReduced ? 0.05 : 0.2, ease: STAGE_EASE }}
                >
                  {langOptions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={prefs.lang === item.id}
                      className={
                        prefs.lang === item.id ? 'auth-lang-option is-active' : 'auth-lang-option'
                      }
                      onClick={() => selectLang(item.id)}
                    >
                      <span>{item.label}</span>
                      {prefs.lang === item.id ? (
                        <Check size={15} strokeWidth={2.2} aria-hidden="true" />
                      ) : null}
                    </button>
                  ))}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </motion.header>

        <div className="auth-center-wrap">
          <div className="auth-center-inner">
            <section className="auth-hero" aria-label="IncomeCheck">
              <motion.h1
                className="auth-brand-title"
                initial={prefersReduced ? false : { opacity: 0, y: 10, filter: 'blur(6px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ duration: 0.42, delay: 0.04, ease: STAGE_EASE }}
              >
                {prefs.theme === 'aura' ? (
                  <DotMatrixText
                    text="IncomeCheck"
                    className="auth-dot-brand"
                    shimmer
                    paused={langMenuOpen}
                  />
                ) : (
                  'IncomeCheck'
                )}
              </motion.h1>

              <motion.p
                className="auth-brand-subtitle"
                initial={prefersReduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.36, delay: 0.1, ease: STAGE_EASE }}
              >
                <ShinyText text={dict.authSubtitle} />
              </motion.p>

              {prefs.heroAnimation !== 'off' ? (
                <motion.div
                  className="hero-waves-band auth-waves-band"
                  aria-hidden="true"
                  initial={prefersReduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.45, delay: 0.14, ease: STAGE_EASE }}
                >
                  <HeroAura
                    mode="waves"
                    theme={prefs.theme}
                    pointerEnergy={wavePulse.energy}
                    pointerX={wavePulse.x}
                    pulseSeq={wavePulse.seq}
                    paused={langMenuOpen}
                  />
                </motion.div>
              ) : null}
            </section>

            <motion.section
              className="auth-stage"
              initial={prefersReduced ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.36, delay: 0.16, ease: STAGE_EASE }}
            >
              <AnimatePresence mode="wait" initial={false}>
                {viewKey === 'login' ? (
                  <motion.div
                    key="auth-login"
                    className="auth-form-stack"
                    initial={
                      prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(7px)' }
                    }
                    animate={
                      prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' }
                    }
                    exit={
                      prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10, filter: 'blur(6px)' }
                    }
                    transition={{ duration: 0.28, ease: STAGE_EASE }}
                  >
                    <h2 className="auth-stage-title">{dict.authLoginTitle}</h2>

                    <form
                      className="auth-form"
                      method="post"
                      action="/api/auth/login"
                      noValidate
                      onSubmit={handleLoginSubmit}
                    >
                      <div className="auth-fields-stack">
                        <div className="auth-field">
                          <label className="sr-only" htmlFor="auth-login-username">
                            {dict.authUsernameLabel}
                          </label>
                          <input
                            id="auth-login-username"
                            name="username"
                            type="text"
                            className="auth-input"
                            autoComplete="username webauthn"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder={dict.authUsernamePlaceholder}
                            value={username}
                            onFocus={() => triggerWave(0.85, 0.38)}
                            onChange={(e) => {
                              setUsername(e.target.value);
                              if (error) setError(null);
                              triggerTypingWave();
                            }}
                          />
                        </div>

                        <div className="auth-field">
                          <label className="sr-only" htmlFor="auth-login-password">
                            {dict.authPasswordLabel}
                          </label>
                          <input
                            id="auth-login-password"
                            name="password"
                            type="password"
                            className="auth-input"
                            autoComplete="current-password"
                            placeholder={dict.authPasswordLoginPlaceholder}
                            value={password}
                            onFocus={() => triggerWave(0.85, 0.62)}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              if (error) setError(null);
                              triggerTypingWave();
                            }}
                          />
                        </div>
                      </div>

                      <div className="form-error-slot auth-error-slot" role="alert" aria-live="polite">
                        {activeErrorMessage ? (
                          <motion.p
                            key={activeErrorMessage}
                            className="form-error auth-form-error"
                            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -3 }}
                            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                            transition={{ duration: 0.16, ease: STAGE_EASE }}
                          >
                            {activeErrorMessage}
                          </motion.p>
                        ) : null}
                      </div>

                      <ClickSpark
                        sparkColor={sparkPrimary}
                        secondaryColor={sparkSecondary}
                        sparkCount={10}
                        sparkRadius={48}
                        sparkSize={12}
                        duration={480}
                        className="full-width-spark auth-submit-wrap"
                        onSpark={(relX) => triggerWave(1.4, relX)}
                      >
                        <motion.button
                          type="submit"
                          className="primary-submit-btn auth-submit-btn"
                          disabled={anyBusy}
                          onPointerDown={() => haptic('tap')}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <AuraRipple tone="cta" />
                          <KeyRound size={17} strokeWidth={2.2} aria-hidden="true" />
                          <span>{dict.authLoginSubmit}</span>
                        </motion.button>
                      </ClickSpark>

                      <p className="auth-pw-hint">
                        <ShieldCheck
                          size={13}
                          strokeWidth={1.9}
                          className="auth-pw-hint-icon"
                          aria-hidden="true"
                        />
                        <span>{dict.authPasswordManagerHint}</span>
                      </p>
                    </form>

                    <div className="auth-alt-actions">
                      {supportsPasskeys ? (
                        <motion.button
                          type="button"
                          className="auth-ghost-btn"
                          disabled={anyBusy}
                          onClick={() => void handlePasskeyLogin()}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <AuraRipple tone="ghost" onPulse={(x) => triggerWave(0.85, x)} />
                          <Fingerprint size={18} strokeWidth={2} aria-hidden="true" />
                          <span>{dict.authPasskeyButton}</span>
                        </motion.button>
                      ) : null}

                      <TelegramLoginButton
                        enabled={telegramConfig.enabled}
                        botUsername={telegramConfig.botUsername}
                        label={dict.authTelegramButton}
                        busy={telegramModalOpen}
                        onStart={handleTelegramStart}
                        onUnavailable={handleTelegramUnavailable}
                      />
                    </div>

                    {canRegister ? (
                      <motion.button
                        type="button"
                        className="auth-mode-switch-btn"
                        onClick={() => switchMode('register')}
                        whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                        transition={TACTILE_SPRING}
                      >
                        <AuraRipple tone="ghost" />
                        <span className="auth-mode-switch-prefix">
                          {dict.authSwitchToRegisterPrefix}
                        </span>
                        <span className="auth-mode-switch-action">
                          {dict.authSwitchToRegisterAction}
                        </span>
                      </motion.button>
                    ) : null}
                  </motion.div>
                ) : (
                  <motion.div
                    key="auth-register"
                    className="auth-form-stack"
                    initial={
                      prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(7px)' }
                    }
                    animate={
                      prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' }
                    }
                    exit={
                      prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10, filter: 'blur(6px)' }
                    }
                    transition={{ duration: 0.28, ease: STAGE_EASE }}
                  >
                    <h2 className="auth-stage-title">
                      {needsOwnerSetup ? dict.authOwnerSetupTitle : dict.authRegisterTitle}
                    </h2>

                    <form
                      className="auth-form"
                      method="post"
                      action="/api/auth/register"
                      noValidate
                      onSubmit={handleRegisterSubmit}
                    >
                      <div className="auth-fields-stack">
                        <div className="auth-field">
                          <label className="sr-only" htmlFor="auth-reg-username">
                            {dict.authUsernameLabel}
                          </label>
                          <input
                            id="auth-reg-username"
                            name="username"
                            type="text"
                            className="auth-input"
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder={dict.authUsernamePlaceholder}
                            value={username}
                            onFocus={() => triggerWave(0.85, 0.42)}
                            onChange={(e) => {
                              setUsername(e.target.value);
                              if (error) setError(null);
                              triggerTypingWave();
                            }}
                          />
                        </div>

                        <div className="auth-field">
                          <label className="sr-only" htmlFor="auth-reg-password">
                            {dict.authPasswordLabel}
                          </label>
                          <input
                            id="auth-reg-password"
                            name="password"
                            type="password"
                            className="auth-input"
                            autoComplete="new-password"
                            placeholder={dict.authPasswordPlaceholder}
                            value={password}
                            onFocus={() => triggerWave(0.85, 0.58)}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              if (error) setError(null);
                              triggerTypingWave();
                            }}
                          />
                        </div>

                        <div className="hp-trap-field" aria-hidden="true">
                          <label htmlFor="auth-reg-website">Website</label>
                          <input
                            id="auth-reg-website"
                            name="website"
                            type="text"
                            tabIndex={-1}
                            autoComplete="off"
                            value={honeypot}
                            onChange={(e) => setHoneypot(e.target.value)}
                          />
                        </div>

                        {/* Fixed-height 50px invite slot: shows unobtrusive link by default and morphs into input with ZERO button shift */}
                        {!needsOwnerSetup ? (
                          <div className="auth-invite-slot">
                            {inviteFieldOpen ? (
                              <motion.div
                                key="invite-input"
                                className="auth-field auth-invite-input-wrap"
                                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
                                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                                transition={{ duration: 0.18, ease: STAGE_EASE }}
                              >
                                <label className="sr-only" htmlFor="auth-reg-invite">
                                  {dict.authInviteLabel}
                                </label>
                                <input
                                  ref={inviteInputRef}
                                  id="auth-reg-invite"
                                  name="inviteCode"
                                  type="text"
                                  className="auth-input auth-invite-input tabular"
                                  autoComplete="one-time-code"
                                  autoCapitalize="characters"
                                  spellCheck={false}
                                  placeholder={dict.authInvitePlaceholder}
                                  value={inviteCode}
                                  onFocus={() => triggerWave(0.85, 0.5)}
                                  onChange={(e) => {
                                    setInviteCode(e.target.value.toUpperCase());
                                    if (error) setError(null);
                                    triggerTypingWave();
                                  }}
                                />
                                {!initialInviteCode ? (
                                  <button
                                    type="button"
                                    className="auth-invite-close-btn"
                                    aria-label={dict.closeLabel}
                                    onClick={() => {
                                      haptic('tap');
                                      setInviteCode('');
                                      setInviteFieldOpen(false);
                                    }}
                                  >
                                    <X size={15} strokeWidth={2.1} aria-hidden="true" />
                                  </button>
                                ) : null}
                              </motion.div>
                            ) : (
                              <button
                                type="button"
                                className="auth-invite-reveal-btn"
                                onClick={() => {
                                  haptic('tap');
                                  revealInviteField(true);
                                }}
                              >
                                <Ticket size={14} strokeWidth={1.9} aria-hidden="true" />
                                <span>{dict.authHaveInviteLink}</span>
                              </button>
                            )}
                          </div>
                        ) : null}
                      </div>

                      <div className="form-error-slot auth-error-slot" role="alert" aria-live="polite">
                        {activeErrorMessage ? (
                          <motion.p
                            key={activeErrorMessage}
                            className="form-error auth-form-error"
                            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -3 }}
                            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                            transition={{ duration: 0.16, ease: STAGE_EASE }}
                          >
                            {activeErrorMessage}
                          </motion.p>
                        ) : null}
                      </div>

                      <ClickSpark
                        sparkColor={sparkPrimary}
                        secondaryColor={sparkSecondary}
                        sparkCount={10}
                        sparkRadius={48}
                        sparkSize={12}
                        duration={480}
                        className="full-width-spark auth-submit-wrap"
                        onSpark={(relX) => triggerWave(1.4, relX)}
                      >
                        <motion.button
                          type="submit"
                          className="primary-submit-btn auth-submit-btn"
                          disabled={anyBusy}
                          onPointerDown={() => haptic('tap')}
                          whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                          transition={TACTILE_SPRING}
                        >
                          <AuraRipple tone="cta" />
                          <UserPlus size={17} strokeWidth={2.2} aria-hidden="true" />
                          <span>
                            {needsOwnerSetup ? dict.authOwnerSubmit : dict.authRegisterSubmit}
                          </span>
                        </motion.button>
                      </ClickSpark>

                      <p className="auth-pw-hint">
                        <ShieldCheck
                          size={13}
                          strokeWidth={1.9}
                          className="auth-pw-hint-icon"
                          aria-hidden="true"
                        />
                        <span>{dict.authPasswordManagerHint}</span>
                      </p>
                    </form>

                    <div className="auth-alt-actions">
                      <TelegramLoginButton
                        enabled={telegramConfig.enabled}
                        botUsername={telegramConfig.botUsername}
                        label={dict.authTelegramButton}
                        busy={telegramModalOpen}
                        onStart={handleTelegramStart}
                        onUnavailable={handleTelegramUnavailable}
                      />
                    </div>

                    {!needsOwnerSetup ? (
                      <motion.button
                        type="button"
                        className="auth-mode-switch-btn"
                        onClick={() => switchMode('login')}
                        whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                        transition={TACTILE_SPRING}
                      >
                        <AuraRipple tone="ghost" />
                        <span className="auth-mode-switch-prefix">
                          {dict.authSwitchToLoginPrefix}
                        </span>
                        <span className="auth-mode-switch-action">
                          {dict.authSwitchToLoginAction}
                        </span>
                      </motion.button>
                    ) : null}
                  </motion.div>
                )}
              </AnimatePresence>

              <a
                href={resolveApiUrl('/privacy')}
                target="_blank"
                rel="noopener noreferrer"
                className="auth-privacy-link"
                onClick={() => haptic('tap')}
              >
                {dict.privacyPolicyLink}
              </a>
            </motion.section>
          </div>
        </div>
      </main>

      <TelegramBotAuthModal
        open={telegramModalOpen}
        mode="login"
        botUsername={telegramConfig.botUsername}
        inviteCode={!needsOwnerSetup && inviteCode.trim() ? inviteCode.trim() : undefined}
        dict={dict}
        onLoginSuccess={(res) => {
          onAuthenticated(res.user, res.passkeyCount, res.telegramLink);
        }}
        onError={handleTelegramBotError}
        onClose={() => setTelegramModalOpen(false)}
      />
    </div>
  );
}
