import { ArrowRight, Download, Sparkles, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { CopyDictionary } from '../i18n/dictionary';
import { IS_PLAY_FLAVOR, type AppUpdateInfo } from '../lib/appUpdates';
import { haptic, openExternalUrl } from '../lib/nativeBridge';
import { AuraRipple } from './AuraRipple';

const TACTILE_SPRING = { type: 'spring' as const, stiffness: 460, damping: 24 };

interface UpdateSheetProps {
  open: boolean;
  updateInfo: AppUpdateInfo | null;
  dict: CopyDictionary;
  onDismissLater: () => void;
  onClose: () => void;
}

export function UpdateSheet({
  open,
  updateInfo,
  dict,
  onDismissLater,
  onClose
}: UpdateSheetProps) {
  const prefersReduced = useReducedMotion();

  if (IS_PLAY_FLAVOR || !updateInfo || !updateInfo.downloadUrl) {
    return null;
  }

  const latestClean = updateInfo.latestVersion.replace(/^v/i, '');
  const currentClean = updateInfo.currentVersion.replace(/^v/i, '');
  const downloadUrl = updateInfo.downloadUrl;

  const handleInstall = () => {
    haptic('confirm');
    void openExternalUrl(downloadUrl);
    onClose();
  };

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onDismissLater();
      }}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="vaul-overlay is-top-modal" />
        <Drawer.Content className="vaul-content is-contact-disclaimer-sheet is-update-sheet">
          <div className="vaul-handle-bar is-on-aura" aria-hidden="true" />
          <div className="contact-disclaimer-body update-sheet-body">
            <div className="contact-disclaimer-head">
              <div className="contact-disclaimer-icon-badge" aria-hidden="true">
                <Sparkles size={21} strokeWidth={1.9} />
              </div>
              <button
                type="button"
                className="sheet-close-btn"
                aria-label={dict.closeLabel}
                onClick={() => {
                  haptic('tap');
                  onDismissLater();
                }}
              >
                <X size={18} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </div>

            <Drawer.Title className="contact-disclaimer-title">
              {dict.updateSheetTitle(latestClean)}
            </Drawer.Title>

            <div className="update-version-row tabular">
              <span className="update-version-pill">v{currentClean}</span>
              <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
              <span className="update-version-pill is-latest">v{latestClean}</span>
            </div>

            <Drawer.Description className="contact-disclaimer-subtext">
              {dict.updateSheetSubtitle}
            </Drawer.Description>

            {updateInfo.releaseNotes ? (
              <div className="update-notes-box">
                <span className="update-notes-label">{dict.updateSheetNotesLabel}</span>
                <p className="update-notes-text">{updateInfo.releaseNotes}</p>
              </div>
            ) : null}

            <div className="contact-disclaimer-actions">
              <motion.button
                type="button"
                className="primary-submit-btn"
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
                onClick={handleInstall}
              >
                <AuraRipple tone="cta" />
                <Download size={18} strokeWidth={2.1} aria-hidden="true" />
                <span>{dict.updateInstallBtn}</span>
              </motion.button>

              <motion.button
                type="button"
                className="secondary-action-btn"
                whileTap={prefersReduced ? undefined : { scale: 0.965 }}
                transition={TACTILE_SPRING}
                onClick={() => {
                  haptic('tap');
                  onDismissLater();
                }}
              >
                <AuraRipple tone="ghost" />
                <span>{dict.updateLaterBtn}</span>
              </motion.button>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
