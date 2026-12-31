import { Calendar, History, House, Plus, Settings, Users } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic } from '../lib/nativeBridge';
import type { ActiveTab } from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';

export interface UnifiedPrimaryCta {
  visible: boolean;
  key: string;
  label: string;
  icon?: 'plus' | 'none';
  tone: 'primary' | 'velvet-received' | 'velvet-pending' | 'expenses-add' | 'waiting-add';
  disabled?: boolean;
  formId?: string;
  onClick?: () => void;
}

interface BottomDockProps {
  activeTab: ActiveTab;
  calendarOpen: boolean;
  settingsOpen: boolean;
  primaryCta: UnifiedPrimaryCta;
  keyboardOpen: boolean;
  navTone: 'dark' | 'velvet-light';
  dict: CopyDictionary;
  onSelectTab: (tab: ActiveTab) => void;
  onToggleCalendar: () => void;
  onToggleSettings: () => void;
  onWavePulse?: (relX: number) => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };
const CTA_MORPH_EASE = [0.23, 1, 0.32, 1] as const;

export function BottomDock({
  activeTab,
  calendarOpen,
  settingsOpen,
  primaryCta,
  keyboardOpen,
  navTone,
  dict,
  onSelectTab,
  onToggleCalendar,
  onToggleSettings,
  onWavePulse
}: BottomDockProps) {
  const prefersReduced = useReducedMotion();
  const isHomeActive = activeTab === 'home' && !calendarOpen && !settingsOpen;
  const isHistoryActive = activeTab === 'history' && !calendarOpen && !settingsOpen;
  const isClientsActive = activeTab === 'clients' && !calendarOpen && !settingsOpen;

  const ctaToneClass =
    primaryCta.tone === 'velvet-received'
      ? ' is-velvet-received-cta'
      : primaryCta.tone === 'velvet-pending'
        ? ' is-velvet-pending-cta'
        : primaryCta.tone === 'expenses-add'
          ? ' is-expenses-add'
          : primaryCta.tone === 'waiting-add'
            ? ' is-waiting-add'
            : '';

  return (
    <>
      <div
        className={`bottom-dock-wrap${keyboardOpen ? ' is-keyboard-open' : ''}${
          primaryCta.visible ? '' : ' is-cta-hidden'
        }`}
        aria-hidden={!primaryCta.visible || undefined}
      >
        <div className="bottom-dock-column">
          <ClickSpark
            sparkCount={10}
            sparkRadius={46}
            sparkSize={12}
            duration={460}
            className="dock-cta-spark"
            onSpark={onWavePulse}
          >
            <motion.button
              type={primaryCta.formId ? 'submit' : 'button'}
              form={primaryCta.formId}
              className={`dock-add-btn tabular${ctaToneClass}`}
              disabled={!primaryCta.visible || Boolean(primaryCta.disabled)}
              tabIndex={primaryCta.visible ? 0 : -1}
              onPointerDown={() => {
                if (primaryCta.visible && !primaryCta.disabled) {
                  haptic('tap');
                }
              }}
              onClick={
                primaryCta.formId
                  ? undefined
                  : () => {
                      primaryCta.onClick?.();
                    }
              }
              whileTap={prefersReduced || primaryCta.disabled ? undefined : { scale: 0.965 }}
              transition={TACTILE_SPRING}
            >
              <AuraRipple
                tone={
                  primaryCta.tone === 'expenses-add' || primaryCta.tone === 'waiting-add'
                    ? 'ghost'
                    : 'cta'
                }
              />
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={primaryCta.key}
                  className="dock-cta-label-inner"
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: prefersReduced ? 0.05 : 0.16, ease: CTA_MORPH_EASE }}
                >
                  {primaryCta.icon === 'plus' ? (
                    <Plus size={19} strokeWidth={2.2} aria-hidden="true" />
                  ) : null}
                  <span>{primaryCta.label}</span>
                </motion.span>
              </AnimatePresence>
            </motion.button>
          </ClickSpark>
        </div>
      </div>

      <div
        className={`persistent-bottom-nav${navTone === 'velvet-light' ? ' is-velvet-light' : ''}${
          keyboardOpen ? ' is-keyboard-hidden' : ''
        }`}
        aria-hidden={keyboardOpen || undefined}
      >
        <div className="persistent-bottom-nav-inner">
          <nav className="bottom-bare-nav" aria-label="Main navigation">
            <button
              type="button"
              className={isHomeActive ? 'bare-tab-btn is-active' : 'bare-tab-btn'}
              tabIndex={keyboardOpen ? -1 : 0}
              onClick={() => {
                haptic('tab');
                onSelectTab('home');
              }}
              aria-label={dict.navHome}
              aria-current={isHomeActive ? 'page' : undefined}
            >
              <House
                size={21}
                strokeWidth={1.85}
                fill={isHomeActive ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span className="bare-tab-dot" aria-hidden="true" />
            </button>

            <button
              type="button"
              className={isHistoryActive ? 'bare-tab-btn is-active' : 'bare-tab-btn'}
              tabIndex={keyboardOpen ? -1 : 0}
              onClick={() => {
                haptic('tab');
                onSelectTab('history');
              }}
              aria-label={dict.navHistory}
              aria-current={isHistoryActive ? 'page' : undefined}
            >
              <History size={21} strokeWidth={1.85} aria-hidden="true" />
              <span className="bare-tab-dot" aria-hidden="true" />
            </button>

            <button
              type="button"
              className={isClientsActive ? 'bare-tab-btn is-active' : 'bare-tab-btn'}
              tabIndex={keyboardOpen ? -1 : 0}
              onClick={() => {
                haptic('tab');
                onSelectTab('clients');
              }}
              aria-label={dict.navClients}
              aria-current={isClientsActive ? 'page' : undefined}
            >
              <Users size={21} strokeWidth={1.85} aria-hidden="true" />
              <span className="bare-tab-dot" aria-hidden="true" />
            </button>

            <button
              type="button"
              className={calendarOpen ? 'bare-tab-btn is-active' : 'bare-tab-btn'}
              tabIndex={keyboardOpen ? -1 : 0}
              onClick={() => {
                haptic('tab');
                onToggleCalendar();
              }}
              aria-label={dict.openCalendarAria}
              aria-pressed={calendarOpen}
            >
              <Calendar size={21} strokeWidth={1.8} aria-hidden="true" />
              <span className="bare-tab-dot" aria-hidden="true" />
            </button>

            <button
              type="button"
              className={settingsOpen ? 'bare-tab-btn is-active' : 'bare-tab-btn'}
              tabIndex={keyboardOpen ? -1 : 0}
              onClick={() => {
                haptic('tab');
                onToggleSettings();
              }}
              aria-label={dict.openSettingsAria}
              aria-pressed={settingsOpen}
            >
              <Settings size={21} strokeWidth={1.8} aria-hidden="true" />
              <span className="bare-tab-dot" aria-hidden="true" />
            </button>
          </nav>
        </div>
      </div>
    </>
  );
}
