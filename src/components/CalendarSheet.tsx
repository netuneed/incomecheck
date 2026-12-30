import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { useIsDesktop } from '../lib/useIsDesktop';
import { MonthGridContent } from './TopMonthMenu';

interface CalendarSheetProps {
  open: boolean;
  selectedMonth: string;
  currentMonth: string;
  monthsWithEntries: string[];
  keyboardOpen: boolean;
  dict: CopyDictionary;
  onSelectMonth: (month: string) => void;
  onClose: () => void;
}

function isPersistentNavTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('.persistent-bottom-nav'));
}

export function CalendarSheet({
  open,
  selectedMonth,
  currentMonth,
  monthsWithEntries,
  keyboardOpen,
  dict,
  onSelectMonth,
  onClose
}: CalendarSheetProps) {
  const isDesktop = useIsDesktop();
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
        <Drawer.Overlay className="vaul-overlay" />
        <Drawer.Content
          className={`vaul-content is-calendar-sheet${keyboardOpen ? ' is-keyboard-open' : ''}`}
          onPointerDownOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPersistentNavTarget(e.target)) e.preventDefault();
          }}
        >
          <div className="vaul-handle-bar" aria-hidden="true" />
          <Drawer.Title className="sr-only">{dict.calendarTitle}</Drawer.Title>
          <Drawer.Description className="sr-only">{dict.calendarTitle}</Drawer.Description>

          <div className="calendar-sheet-body">
            <MonthGridContent
              selectedMonth={selectedMonth}
              currentMonth={currentMonth}
              monthsWithEntries={monthsWithEntries}
              dict={dict}
              onSelectMonth={onSelectMonth}
              onClose={onClose}
            />
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
