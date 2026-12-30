import { BookUser, ShieldCheck, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { haptic, isNativeAndroid } from '../lib/nativeBridge';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface ContactPickerDisclaimerSheetProps {
  open: boolean;
  dict: CopyDictionary;
  onConfirmPick: () => void;
  onManualEntry: () => void;
  onClose: () => void;
}

export function ContactPickerDisclaimerSheet({
  open,
  dict,
  onConfirmPick,
  onManualEntry,
  onClose
}: ContactPickerDisclaimerSheetProps) {
  const prefersReduced = useReducedMotion();
  const nativeAndroid = isNativeAndroid();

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
        <Drawer.Content className="vaul-content is-contact-disclaimer-sheet">
          <div className="vaul-handle-bar" aria-hidden="true" />
          <div className="contact-disclaimer-body">
            <div className="contact-disclaimer-head">
              <div className="contact-disclaimer-icon-badge" aria-hidden="true">
                <ShieldCheck size={22} strokeWidth={1.9} />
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
              {dict.contactDisclaimerTitle}
            </Drawer.Title>

            <Drawer.Description className="contact-disclaimer-text">
              {dict.contactDisclaimerText}
            </Drawer.Description>

            <p className="contact-disclaimer-subtext">
              {nativeAndroid ? dict.contactDisclaimerAndroidNote : dict.contactDisclaimerWebNote}
            </p>

            <div className="contact-disclaimer-actions">
              {nativeAndroid ? (
                <motion.button
                  type="button"
                  className="primary-submit-btn"
                  whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                  transition={TACTILE_SPRING}
                  onClick={() => {
                    haptic('tap');
                    onConfirmPick();
                  }}
                >
                  <BookUser size={18} strokeWidth={2} aria-hidden="true" />
                  <span>{dict.contactDisclaimerConfirmBtn}</span>
                </motion.button>
              ) : null}

              <motion.button
                type="button"
                className={nativeAndroid ? 'secondary-action-btn' : 'primary-submit-btn'}
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
                onClick={() => {
                  haptic('tap');
                  onManualEntry();
                }}
              >
                <span>{dict.contactDisclaimerManualBtn}</span>
              </motion.button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
