'use client';

import { useEffect, useState } from 'react';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { createLogger } from '@/lib/logger';
import type { EmailReceiptListItem } from '@/types/email-receipts';

const logger = createLogger('StoredReceiptChoices');

/** How many stored emails the profile editor offers (the list's own default page). */
export const RECEIPT_CHOICES = 50;

/**
 * The stored emails a profile can be tried on, newest first. `receipts` is
 * null while they load and after they failed (`loadFailed`): "no stored
 * emails" is a claim only a loaded, empty list can make.
 *
 * `chosenId`, the email the editor opened on (the one a profile is being
 * written for), is always among them: when it is older than the newest
 * `RECEIPT_CHOICES` it is fetched and put first, so the picker and the Test
 * panel can name it.
 */
export function useStoredReceiptChoices(chosenId = ''): { receipts: EmailReceiptListItem[] | null; loadFailed: boolean } {
  const [receipts, setReceipts] = useState<EmailReceiptListItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    emailReceiptsApi.receipts
      .list(undefined, RECEIPT_CHOICES)
      .then(async (list) => {
        if (chosenId === '' || list.some((receipt) => receipt.id === chosenId)) return list;
        try {
          const chosen = await emailReceiptsApi.receipts.get(chosenId);
          return [chosen, ...list];
        } catch (error) {
          // The preview says the email could not be loaded; the list itself is still good.
          logger.error(error);
          return list;
        }
      })
      .then((list) => {
        if (!cancelled) setReceipts(list);
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // Only the email the editor opened on: one chosen later is picked from the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { receipts, loadFailed };
}
