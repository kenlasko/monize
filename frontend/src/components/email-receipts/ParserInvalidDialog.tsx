'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

interface ParserInvalidDialogProps {
  isOpen: boolean;
  /** Closed: the editor then brings what is missing or invalid into view. */
  onClose: () => void;
}

/**
 * Said when Save is pressed on a profile that cannot be saved yet. While a
 * profile is written the editor names no problems (the preview marks what the
 * finished parts read); Save is where they are first listed, under the form,
 * and this says so before the list is shown.
 */
export function ParserInvalidDialog({ isOpen, onClose }: ParserInvalidDialogProps) {
  const t = useTranslations('emailReceipts.editor.invalidDialog');

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      padding="md"
      title={t('title')}
      footer={
        <Button type="button" onClick={onClose}>
          {t('show')}
        </Button>
      }
    >
      <p className="text-sm text-gray-600 dark:text-gray-400">{t('body')}</p>
    </Modal>
  );
}
