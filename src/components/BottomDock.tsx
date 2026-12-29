import { Calendar, History, House, Plus, Settings, Users } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic } from '../lib/nativeBridge';
import type { ActiveTab } from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';

interface BottomDockProps {
  activeTab: ActiveTab;
  calendarOpen: boolean;
  settingsOpen: boolean;
  hidePrimaryCta: boolean;
  keyboardOpen: boolean;
  navTone: 'dark' | 'velvet-light';
  dict: CopyDictionary;
  onSelectTab: (tab: ActiveTab) => void;
  onToggleCalendar: () => void;
  onToggleSettings: () => void;
  onAddIncome: () => void;
  onWavePulse?: (relX: number) => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

export function BottomDock({
  activeTab,
  calendarOpen,
  settingsOpen,
  hidePrimaryCta,
  keyboardOpen,
  navTone,
  dict,
  onSelectTab,
  onToggleCalendar,
  onToggleSettings,
  onAddIncome,
  onWavePulse
}: BottomDockProps) {
  const prefersReduced = useReducedMotion();
  const isHomeActive = activeTab === 'home' && !calendarOpen && !settingsOpen;
  const isHistoryActive = activeTab === 'history' && !calendarOpen && !settingsOpen;
  const isClientsActive = activeTab === 'clients' && !calendarOpen && !settingsOpen;

  return (
    <>
      {!hidePrimaryCta ? (
        <div className={keyboardOpen ? 'bottom-dock-wrap is-keyboard-open' : 'bottom-dock-wrap'}>
          <div className="bottom-dock-column">
            <ClickSpark
              sparkColor="#8AB99E"
              secondaryColor="#E6D7A8"
              sparkCount={10}
              sparkRadius={46}
              sparkSize={12}
              duration={460}
              className="dock-cta-spark"
              onSpark={onWavePulse}
            >
              <motion.button
                type="button"
                className="dock-add-btn"
                onClick={() => {
                  haptic('tap');
                  onAddIncome();
                }}
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
              >
                <AuraRipple tone="cta" />
                <Plus size={19} strokeWidth={2.2} aria-hidden="true" />
                <span>{dict.addIncomeCta.replace(/^\+\s*/, '')}</span>
              </motion.button>
            </ClickSpark>
          </div>
        </div>
      ) : null}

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
