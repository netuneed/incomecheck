import { Calendar, History, House, Plus, Settings, Users } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic } from '../lib/nativeBridge';
import type { ActiveTab, AuthUser, ThemeId } from '../types/finance';
import { AuraRipple } from './AuraRipple';
import { ClickSpark } from './ClickSpark';
import { DotMatrixText } from './DotMatrixText';

interface DesktopSidebarProps {
  activeTab: ActiveTab;
  calendarOpen: boolean;
  settingsOpen: boolean;
  paused?: boolean;
  theme: ThemeId;
  user: AuthUser;
  dict: CopyDictionary;
  onSelectTab: (tab: ActiveTab) => void;
  onToggleCalendar: () => void;
  onToggleSettings: () => void;
  onAddIncome: () => void;
  onWavePulse?: (relX: number) => void;
}

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

export function DesktopSidebar({
  activeTab,
  calendarOpen,
  settingsOpen,
  paused = false,
  theme,
  user,
  dict,
  onSelectTab,
  onToggleCalendar,
  onToggleSettings,
  onAddIncome,
  onWavePulse
}: DesktopSidebarProps) {
  const prefersReduced = useReducedMotion();
  const isHomeActive = activeTab === 'home' && !calendarOpen && !settingsOpen;
  const isHistoryActive = activeTab === 'history' && !calendarOpen && !settingsOpen;
  const isClientsActive = activeTab === 'clients' && !calendarOpen && !settingsOpen;

  return (
    <aside className="desktop-sidebar" aria-label="IncomeCheck">
      <div className="desktop-sidebar-top">
        <button
          type="button"
          className="desktop-sidebar-brand"
          aria-label="IncomeCheck"
          onClick={() => {
            haptic('tab');
            onSelectTab('home');
          }}
        >
          {theme !== 'swiss' ? (
            <DotMatrixText
              text="IncomeCheck"
              className="desktop-sidebar-dot-brand"
              shimmer
              paused={paused}
            />
          ) : (
            <span className="desktop-sidebar-swiss-brand">IncomeCheck</span>
          )}
        </button>

        <nav className="desktop-sidebar-nav" aria-label="Main navigation">
          <button
            type="button"
            className={isHomeActive ? 'desktop-nav-item is-active' : 'desktop-nav-item'}
            aria-current={isHomeActive ? 'page' : undefined}
            onClick={() => {
              haptic('tab');
              onSelectTab('home');
            }}
          >
            <House
              size={19}
              strokeWidth={1.9}
              fill={isHomeActive ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span>{dict.navHome}</span>
          </button>

          <button
            type="button"
            className={isHistoryActive ? 'desktop-nav-item is-active' : 'desktop-nav-item'}
            aria-current={isHistoryActive ? 'page' : undefined}
            onClick={() => {
              haptic('tab');
              onSelectTab('history');
            }}
          >
            <History size={19} strokeWidth={1.9} aria-hidden="true" />
            <span>{dict.navHistory}</span>
          </button>

          <button
            type="button"
            className={isClientsActive ? 'desktop-nav-item is-active' : 'desktop-nav-item'}
            aria-current={isClientsActive ? 'page' : undefined}
            onClick={() => {
              haptic('tab');
              onSelectTab('clients');
            }}
          >
            <Users size={19} strokeWidth={1.9} aria-hidden="true" />
            <span>{dict.navClients}</span>
          </button>

          <button
            type="button"
            className={calendarOpen ? 'desktop-nav-item is-active' : 'desktop-nav-item'}
            aria-pressed={calendarOpen}
            onClick={() => {
              haptic('tab');
              onToggleCalendar();
            }}
          >
            <Calendar size={19} strokeWidth={1.9} aria-hidden="true" />
            <span>{dict.navCalendar}</span>
          </button>

          <button
            type="button"
            className={settingsOpen ? 'desktop-nav-item is-active' : 'desktop-nav-item'}
            aria-pressed={settingsOpen}
            onClick={() => {
              haptic('tab');
              onToggleSettings();
            }}
          >
            <Settings size={19} strokeWidth={1.9} aria-hidden="true" />
            <span>{dict.navSettings}</span>
          </button>
        </nav>
      </div>

      <div className="desktop-sidebar-footer">
        <button
          type="button"
          className="desktop-sidebar-user"
          onClick={() => {
            haptic('tap');
            onToggleSettings();
          }}
        >
          <span className="desktop-sidebar-user-name">{user.displayName}</span>
          <span className="desktop-sidebar-user-handle">@{user.username}</span>
        </button>

        <ClickSpark
          sparkCount={10}
          sparkRadius={46}
          sparkSize={12}
          duration={460}
          className="dock-cta-spark"
          onSpark={onWavePulse}
        >
          <motion.button
            type="button"
            className="dock-add-btn desktop-sidebar-cta"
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
    </aside>
  );
}
