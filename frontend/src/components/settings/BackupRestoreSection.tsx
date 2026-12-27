'use client';

import { RESTORE_LABELS } from '@/lib/restore-labels';
import { useEffect, useState, useRef } from 'react';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { isAxiosError } from 'axios';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Input } from '@/components/ui/Input';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { Modal } from '@/components/ui/Modal';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { HelpLink } from '@/components/help/HelpLink';
import {
  backupApi,
  BackupEncryptionStatus,
  BACKUP_PASSWORD_REQUIRED_CODE,
  isEncryptedBackupFile,
  RestoreResult,
  RestoreRun,
} from '@/lib/backupApi';
import { findRestoreRunAfterInterruption } from '@/lib/restore-run';
import { forgetRestoreRun, rememberRestoreRun } from '@/lib/restore-run-memory';
import { RestoreRunOutcome, useRestoreRunTracking } from '@/hooks/useRestoreRunTracking';
import { getErrorMessage } from '@/lib/errors';
import { getDateStringInTimezone, resolveTimezone } from '@/lib/utils';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { downloadBlob } from '@/lib/download';
import { User } from '@/types/auth';
import { hasOidcReauthArtifact, takeOidcReauthArtifact } from '@/lib/stepUpToken';
import { StoredBackupsSubsection } from './StoredBackupsSubsection';
import { Badge } from '@/components/ui/Badge';
import { CARD_CLASS } from '@/components/ui/Card';


const RESTORE_MODE_PARAM = 'restoreMode';
const KEEP_ORIGINAL_UUIDS = 'keep-original-uuids';

function isBackupPasswordRequired(error: unknown): boolean {
  if (!isAxiosError(error)) return false;
  const data = error.response?.data as { code?: string } | undefined;
  return data?.code === BACKUP_PASSWORD_REQUIRED_CODE;
}

/**
 * True when the restore request ended without the backend answering it: the
 * connection dropped, the client timed out, or a proxy in front of Monize
 * closed it or found the backend gone. Unlike a refusal, nothing here says
 * whether the server started the restore, so the page looks for it (issue
 * #3077). A gateway status that carries the backend's own `message` is an
 * answer -- the restore queue refuses with a 503 -- and keeps its message.
 */
function isRestoreInterrupted(error: unknown): boolean {
  if (!isAxiosError(error)) return false;
  if (!error.response) return true;
  const { status, data } = error.response;
  const answered = typeof (data as { message?: unknown } | undefined)?.message === 'string';
  return !answered && (status === 502 || status === 503 || status === 504);
}

interface BackupRestoreSectionProps {
  user: User;
}

/** The reasons the server names for a bond series the restore could not fetch. */
const UNRECOVERED_SERIES_REASONS: ReadonlySet<string> = new Set([
  'not-published',
  'source-unavailable',
  'no-adapter',
  'refused',
  'rate-limited',
  'not-attempted',
]);

/** The reasons the server gives for an imported entry it left unrepaired. */
const UNREPAIRED_CASH_ENTRY_REASONS: ReadonlySet<string> = new Set([
  'attached',
  'void',
  'reconciled',
  'rate',
]);

/** The `table.column` references the server reports as restored unlinked. */
const SEVERED_REFERENCE_KINDS: ReadonlySet<string> = new Set([
  'transactions.linked_transaction_id',
  'accounts.institution_id',
  'budget_categories.bucket_id',
]);

/**
 * The restore wrote rows whose currency's kind on this server disagrees with
 * them; name each kind of row, list what the server named, and say how to
 * repair it. Shaped like the unlinked-bond notices: a capped list plus "and N
 * more".
 */
function CurrencyKindMismatchNotice({
  mismatches,
}: {
  mismatches: NonNullable<RestoreResult['currencyKindMismatches']>;
}) {
  const t = useTranslations('settings.backupRestore');
  const { accounts, accountCount, securities, securityCount, defaultCurrency } =
    mismatches;
  return (
    <div className="mt-4 space-y-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
      {accountCount > 0 && (
        <p>{t('restoreResult.currencyKindMismatchAccounts', { count: accountCount })}</p>
      )}
      {accountCount > 0 && accounts.length > 0 && (
        <p>
          {t('restoreResult.currencyKindMismatchAccountsList', {
            names: accounts.join(', '),
          })}
          {accountCount > accounts.length && (
            <>
              {' '}
              {t('restoreResult.currencyKindMismatchMore', {
                count: accountCount - accounts.length,
              })}
            </>
          )}
        </p>
      )}
      {securityCount > 0 && (
        <p>{t('restoreResult.currencyKindMismatchSecurities', { count: securityCount })}</p>
      )}
      {securityCount > 0 && securities.length > 0 && (
        <p>
          {t('restoreResult.currencyKindMismatchSecuritiesList', {
            symbols: securities.join(', '),
          })}
          {securityCount > securities.length && (
            <>
              {' '}
              {t('restoreResult.currencyKindMismatchMore', {
                count: securityCount - securities.length,
              })}
            </>
          )}
        </p>
      )}
      {defaultCurrency !== null && (
        <p>
          {t('restoreResult.currencyKindMismatchDefaultCurrency', {
            code: defaultCurrency,
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Investment entries an old import wrote whose cash side the restore left as
 * the file stores it (issue #3318): which ones, why, and how to replace them,
 * because their cash may be counted twice, now or after an edit.
 */
function UnrepairedCashEntriesNotice({
  unrepaired,
}: {
  unrepaired: NonNullable<RestoreResult['unrepairedCashEntries']>;
}) {
  const t = useTranslations('settings.backupRestore');
  const { formatDate } = useDateFormat();
  const { count, entries } = unrepaired;
  return (
    <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
      <p>{t('restoreResult.unrepairedCashEntries', { count })}</p>
      <ul className="mt-2 list-disc pl-5">
        {entries.map((entry, index) => {
          const values = {
            date: formatDate(entry.transactionDate),
            account: entry.accountName,
            reason: t(
              UNREPAIRED_CASH_ENTRY_REASONS.has(entry.reason)
                ? `restoreResult.unrepairedCashEntryReason.${entry.reason}`
                : 'restoreResult.unrepairedCashEntryReason.other',
            ),
          };
          return (
            <li key={index}>
              {entry.symbol
                ? t('restoreResult.unrepairedCashEntryWithSecurity', {
                    ...values,
                    symbol: entry.symbol,
                  })
                : t('restoreResult.unrepairedCashEntry', values)}
            </li>
          );
        })}
      </ul>
      {count > entries.length && (
        <p className="mt-2">
          {t('restoreResult.unrepairedCashEntriesMore', { count: count - entries.length })}
        </p>
      )}
      <p className="mt-2">{t('restoreResult.unrepairedCashEntriesAction')}</p>
    </div>
  );
}

export function BackupRestoreSection({ user }: BackupRestoreSectionProps) {
  const t = useTranslations('settings.backupRestore');
  const tc = useTranslations('common');
  const th = useTranslations('help');
  const { formatNumber } = useNumberFormat();
  const isOidc = user.authProvider === 'oidc';
  const timezonePref = usePreferencesStore((s) => s.preferences?.timezone);

  const [encryption, setEncryption] = useState<BackupEncryptionStatus | null>(
    null,
  );
  // Whether the download has to be encrypted is not known until the status
  // arrives; exporting before then could produce a plaintext file for a user
  // whose backups are encrypted.
  const [encryptionLoading, setEncryptionLoading] = useState(true);

  const [isExporting, setIsExporting] = useState(false);
  const [exportPasswordPrompt, setExportPasswordPrompt] = useState(false);
  const [exportPassword, setExportPassword] = useState('');

  const [showRestore, setShowRestore] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreFileEncrypted, setRestoreFileEncrypted] = useState(false);
  const [restoreBackupPassword, setRestoreBackupPassword] = useState('');
  const [keepOriginalUuids, setKeepOriginalUuids] = useState(false);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  const { trackingRun, track: trackRestoreRun } = useRestoreRunTracking(
    (outcome: RestoreRunOutcome) => {
      if (outcome.kind === 'lost') {
        toast.error(t('restore.toasts.statusLost'), { duration: 12000 });
        return;
      }
      const { run } = outcome;
      if (run.status === 'committed' && run.result) {
        setRestoreResult(run.result);
      } else if (run.failureReason === 'refused' && run.errorMessage) {
        toast.error(run.errorMessage, { duration: 12000 });
      } else if (run.failureReason === 'stalled') {
        toast.error(t('restore.toasts.stalled'), { duration: 12000 });
      } else if (run.failureReason === 'abandoned') {
        toast.error(t('restore.toasts.notStarted'), { duration: 12000 });
      } else {
        toast.error(t('restore.toasts.failed'));
      }
    },
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreSectionRef = useRef<HTMLDivElement>(null);

  // The password modal, shared by both accounts: an OIDC account chooses a
  // dedicated backup password here, a local account confirms the login password
  // its backups are already encrypted with.
  const [showEncryptionSetup, setShowEncryptionSetup] = useState(false);
  // Which password opens this account's backups. Read from the server's status
  // rather than from `isOidc`, so the screen cannot disagree with the service
  // that decides it.
  const usesLoginPassword = encryption?.method === 'login-password';
  const [setupPassword, setSetupPassword] = useState('');
  const [setupSaving, setSetupSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    backupApi
      .getEncryptionStatus()
      .then((status) => {
        if (!cancelled) setEncryption(status);
      })
      .catch(() => {
        // A failed status read is not "encryption off": exporting on that
        // assumption would download a plaintext copy of everything. Leave it
        // null so the export button stays disabled.
        if (!cancelled) setEncryption(null);
      })
      .finally(() => {
        if (!cancelled) setEncryptionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOidc]);

  const runExport = async (encryptionPassword?: string) => {
    setIsExporting(true);
    try {
      const {
        blob,
        complete,
        expectedAttachments,
        includedAttachments,
        missingAttachments,
        inconsistentAttachments,
      } = await backupApi.exportBackup(encryptionPassword);
      // Date the filename by the user's configured timezone preference, not UTC
      // or the browser's timezone. `toISOString()` renders in UTC (an evening
      // export in a negative-offset zone would be stamped with tomorrow), and
      // the browser's own timezone can differ from the preference the user set
      // in Settings (e.g. an Australia/Sydney preference viewed from US/Eastern).
      const today = getDateStringInTimezone(resolveTimezone(timezonePref));
      const extension = encryptionPassword ? 'mzbe' : 'json.gz';
      // An incomplete artifact is named as one on disk, matching what the server
      // put in Content-Disposition: a toast is gone in five seconds, a filename
      // is still there when somebody reaches for this file in a crisis.
      const filename = complete
        ? `monize-backup-${today}.${extension}`
        : `monize-backup-${today}-INCOMPLETE.${extension}`;
      downloadBlob(blob, filename);

      if (complete) {
        toast.success(t('export.toasts.success'));
      } else {
        // Deliberately not a success toast. The server could not include every
        // attachment it named, so calling this a successful backup is how a user
        // ends up deleting the source system for an artifact that cannot restore
        // it.
        // Both failure modes count: absent bytes and bytes that contradict their
        // own metadata are equally unrestorable, and the backend excludes both
        // from `includedAttachments`. Reporting only `missing` said "0 of 1" for
        // an artifact with one corrupt attachment -- a false number pointing at
        // the wrong cause. The breakdown keeps the diagnosis.
        toast.error(
          t('export.toasts.incomplete', {
            // Everything the server could not include, taken from its
            // authoritative included count rather than re-summing the known
            // exclusion reasons -- so a future exclusion the breakdown does not
            // name still counts here.
            unusable: expectedAttachments - includedAttachments,
            total: expectedAttachments,
            missing: missingAttachments,
            inconsistent: inconsistentAttachments,
          }),
          { duration: 12000 },
        );
      }
      setExportPasswordPrompt(false);
      setExportPassword('');
    } catch (error) {
      toast.error(getErrorMessage(error, t('export.toasts.failed')));
    } finally {
      setIsExporting(false);
    }
  };

  const handleExport = async () => {
    if (!encryption) return;
    if (encryption.enabled) {
      // Open the modal to capture the encryption password. Cleaner than
      // pre-populating any field: forces explicit confirmation that the
      // password the user is about to type matches their stored one.
      setExportPasswordPrompt(true);
      return;
    }
    await runExport();
  };

  const closeEncryptionSetup = () => {
    setShowEncryptionSetup(false);
    setSetupPassword('');
  };

  // One handler for both accounts: which password is being confirmed differs,
  // what happens after it does not. A local account confirms the login password
  // it already has and the server verifies it against the account's own hash; an
  // OIDC account chooses a dedicated one.
  const handleSetBackupPassword = async () => {
    setSetupSaving(true);
    try {
      if (usesLoginPassword) {
        await backupApi.enableWithLoginPassword(setupPassword);
      } else {
        await backupApi.setBackupPassword(setupPassword);
      }
      setEncryption(await backupApi.getEncryptionStatus());
      closeEncryptionSetup();
      toast.success(t('encryption.toasts.enabled'));
    } catch (error) {
      toast.error(getErrorMessage(error, t('encryption.toasts.enableFailed')));
    } finally {
      setSetupSaving(false);
    }
  };

  const handleDisableEncryption = async () => {
    try {
      await backupApi.disableEncryption();
      setEncryption(await backupApi.getEncryptionStatus());
      toast.success(t('encryption.toasts.disabled'));
    } catch (error) {
      toast.error(getErrorMessage(error, t('encryption.toasts.disableFailed')));
    }
  };

  const openRestoreForm = () => {
    if (isOidc) {
      const returnUrl = new URL(window.location.href);
      if (returnUrl.searchParams.get(RESTORE_MODE_PARAM) === KEEP_ORIGINAL_UUIDS) {
        if (hasOidcReauthArtifact()) setKeepOriginalUuids(true);
        returnUrl.searchParams.delete(RESTORE_MODE_PARAM);
        window.history.replaceState(window.history.state, '', returnUrl);
      }
    }
    setShowRestore(true);
  };

  const closeRestoreForm = () => {
    setShowRestore(false);
    setKeepOriginalUuids(false);
    setRestorePassword('');
    setRestoreFile(null);
    setRestoreFileEncrypted(false);
    setRestoreBackupPassword('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setRestoreFile(file);
    setRestoreBackupPassword('');
    // Sniff the file so the encrypted-backup password field only appears when
    // the upload is actually an encrypted Monize envelope.
    setRestoreFileEncrypted(file ? await isEncryptedBackupFile(file) : false);
  };

  /**
   * A backup taken from the server's own list, handed to the restore form as if
   * the user had picked it from disk.
   *
   * The point is that nothing downstream can tell the difference: the same
   * encryption sniff, the same warning, the same account-password or OIDC
   * confirmation, the same upload and the same summary dialogue. A second
   * restore path beside this one would be a second place for the refusals that
   * make a restore safe to go missing from.
   */
  const handleStoredBackupSelected = async (file: File) => {
    setRestoreFile(file);
    setRestorePassword('');
    setRestoreBackupPassword('');
    setRestoreFileEncrypted(await isEncryptedBackupFile(file));
    // The picker and the server list are two doors onto one field. Clearing the
    // input stops the form from naming a file it is no longer going to send.
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    openRestoreForm();
    restoreSectionRef.current?.scrollIntoView({ block: 'nearest' });
  };

  const runRestore = async () => {
    if (!restoreFile) {
      toast.error(t('restore.toasts.pleaseSelectFile'));
      return;
    }
    if (!isOidc && !restorePassword) {
      toast.error(t('restore.toasts.pleaseEnterPassword'));
      return;
    }

    setIsRestoring(true);
    try {
      let authData: { oidcIdToken?: string; password?: string };
      if (isOidc) {
        // Real re-authentication, not a claim that one happened. The redirect
        // loses the selected file, so say so -- the user re-picks it on return and
        // the artifact is waiting.
        const returnTo = keepOriginalUuids
          ? `/settings?${RESTORE_MODE_PARAM}=${KEEP_ORIGINAL_UUIDS}#backup-restore`
          : '/settings#backup-restore';
        const artifact = takeOidcReauthArtifact('restore-backup', returnTo);
        if (!artifact) {
          toast.success(t('restore.toasts.reauthRedirect'));
          return;
        }
        authData = { oidcIdToken: artifact };
      } else {
        authData = { password: restorePassword };
      }

      // The newest restore before this one, so a restore found after a lost
      // answer can be told apart from an earlier one. `undefined` when the
      // server did not say.
      let previousRun: RestoreRun | null | undefined;
      try {
        previousRun = await backupApi.getLatestRestoreRun();
      } catch {
        previousRun = undefined;
      }
      // Remembered until the server answers, so a restore whose answer never
      // arrives (the page closed, or the connection dropped) is still reported
      // on the next visit. Without the run before it, nothing can tell this
      // restore from an earlier one.
      if (previousRun !== undefined) {
        rememberRestoreRun({ kind: 'after', previousId: previousRun?.id ?? null });
      }

      let run: RestoreRun;
      try {
        run = await backupApi.restoreBackup({
          file: restoreFile,
          ...authData,
          ...(keepOriginalUuids ? { keepOriginalUuids: true } : {}),
          // Only relevant for encrypted backups; the account password above is a
          // separate identity check and is not the decryption key.
          backupPassword:
            restoreFileEncrypted && restoreBackupPassword
              ? restoreBackupPassword
              : undefined,
        });
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 409) {
          // Refused because a restore is already running (another tab, or a
          // request whose answer was lost): follow that one, and still say why
          // this one was refused.
          const latest = await backupApi.getLatestRestoreRun().catch(() => null);
          if (latest?.status === 'running') void trackRestoreRun(latest);
          else forgetRestoreRun();
          throw error;
        }
        if (!isRestoreInterrupted(error)) {
          // Refused: this restore never ran.
          forgetRestoreRun();
          throw error;
        }
        // The answer was lost, perhaps to a proxy's read timeout; the restore
        // may be running on the server all the same.
        const checking = toast.loading(t('restore.toasts.checkingStatus'));
        const found = await findRestoreRunAfterInterruption(
          previousRun === undefined ? undefined : (previousRun?.id ?? null),
        );
        toast.dismiss(checking);
        if (found === 'unreachable') {
          toast.error(t('restore.toasts.statusUnreachable'), { duration: 12000 });
          return;
        }
        if (found === null) {
          forgetRestoreRun();
          toast.error(t('restore.toasts.notStarted'), { duration: 12000 });
          return;
        }
        run = found;
      }

      closeRestoreForm();
      void trackRestoreRun(run);
    } catch (error) {
      if (isBackupPasswordRequired(error)) {
        toast.error(t('restore.toasts.encryptedNeedsPassword'));
      } else {
        toast.error(getErrorMessage(error, t('restore.toasts.failed')));
      }
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className={`${CARD_CLASS} p-6 mb-6`}>
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-6">
        {t('heading')}
      </h2>

      {/* Backup encryption. A local-auth account's backups are encrypted with
          the login password the server captured when they last typed it, so
          there is no second password to invent -- but the state is shown either
          way, because "off" rendering as an empty space is how a deployment
          wrote plaintext backups for months without anyone being able to see it
          on this page (issue #1269). */}
      {encryption && usesLoginPassword && (
        <div className="mb-6 pb-6 border-b border-gray-200 dark:border-gray-700">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">
            {t('encryption.heading')}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('encryption.descriptionLocal')}
          </p>
          <p className="mb-4 mt-1 text-sm">
            <HelpLink link="backupEncryption" className="text-blue-600 hover:underline dark:text-blue-400">
              {th('learnMore')}
            </HelpLink>
          </p>

          {!encryption.available ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              {t('encryption.unavailable')}
            </p>
          ) : encryption.enabled ? (
            <div className="flex items-center gap-3">
              <Badge variant="green">
                {t('encryption.enabledBadge')}
              </Badge>
              <span className="text-sm text-gray-600 dark:text-gray-400">
                {t('encryption.enabledLocalNote')}
              </span>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Badge variant="amber">
                  {t('encryption.disabledBadge')}
                </Badge>
                <span className="text-sm text-gray-600 dark:text-gray-400">
                  {t('encryption.disabledLocalNote')}
                </span>
              </div>
              <div>
                <Button onClick={() => setShowEncryptionSetup(true)}>
                  {t('encryption.enableWithLoginPasswordButton')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {encryption?.manageable && (
        <div className="mb-6 pb-6 border-b border-gray-200 dark:border-gray-700">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">
            {t('encryption.heading')}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t('encryption.descriptionOidc')}
          </p>
          <p className="mb-4 mt-1 text-sm">
            <HelpLink link="backupEncryption" className="text-blue-600 hover:underline dark:text-blue-400">
              {th('learnMore')}
            </HelpLink>
          </p>

          {encryption.enabled ? (
            <div className="flex items-center gap-3">
              <Badge variant="green">
                {t('encryption.enabledBadge')}
              </Badge>
              <Button
                variant="outline"
                onClick={() => setShowEncryptionSetup(true)}
              >
                {t('encryption.changePasswordButton')}
              </Button>
              <Button variant="outline" onClick={handleDisableEncryption}>
                {t('encryption.disableButton')}
              </Button>
            </div>
          ) : (
            <Button onClick={() => setShowEncryptionSetup(true)}>
              {t('encryption.setPasswordButton')}
            </Button>
          )}
        </div>
      )}

      {encryptionLoading && (
        <div className="mb-6 text-sm">
          <LoadingSpinner size="sm" fullContainer={false} text={t('encryption.loading')} />
        </div>
      )}

      {/* Export Section */}
      <div className="mb-6 pb-6 border-b border-gray-200 dark:border-gray-700">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">
          {t('export.heading')}
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
          {t('export.description')}
        </p>
        <Button
          onClick={handleExport}
          disabled={isExporting || encryptionLoading || !encryption}
        >
          {isExporting ? t('export.creatingButton') : t('export.downloadButton')}
        </Button>
      </div>

      {/* The automatic backups the server holds for this user, with each
          artifact's off-site copy status and the off-site destination settings
          folded in as a collapsible block of their own. */}
      <StoredBackupsSubsection onRestore={handleStoredBackupSelected} />

      {/* Restore Section */}
      <div ref={restoreSectionRef}>
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">
          {t('restore.heading')}
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {t('restore.description')}
        </p>
        <p className="mb-4 mt-1 text-sm">
          <HelpLink link="backupRestore" className="text-blue-600 hover:underline dark:text-blue-400">
            {th('learnMore')}
          </HelpLink>
        </p>

        {trackingRun ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-lg bg-blue-50 p-4 dark:bg-blue-950/30"
          >
            <LoadingSpinner size="sm" fullContainer={false} />
            <div className="text-sm">
              <p className="font-medium text-gray-900 dark:text-gray-100">
                {t('restore.running.title')}
              </p>
              <p className="mt-1 text-gray-600 dark:text-gray-400">
                {t('restore.running.description')}
              </p>
            </div>
          </div>
        ) : !showRestore ? (
          <Button
            variant="outline"
            onClick={openRestoreForm}
          >
            {t('restore.openButton')}
          </Button>
        ) : (
          <div className="space-y-4 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-4">
            <div className="flex items-start gap-2">
              <svg
                className="w-5 h-5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
                />
              </svg>
              <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
                {t('restore.warning')}
              </p>
            </div>

            <div>
              <label htmlFor="backup-file-input" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('restore.selectFileLabel')}
              </label>
              <input
                id="backup-file-input"
                ref={fileInputRef}
                type="file"
                accept=".json,.json.gz,.gz,.mzbe"
                onChange={handleFileChange}
                className="block w-full text-sm text-gray-500 dark:text-gray-400
                  file:mr-4 file:py-2 file:px-4 file:rounded file:border-0
                  file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700
                  dark:file:bg-blue-900/30 dark:file:text-blue-300
                  hover:file:bg-blue-100 dark:hover:file:bg-blue-900/50
                  file:cursor-pointer cursor-pointer"
              />
              {/* The input names only a file the picker put there, so a backup
                  taken from the server's list would otherwise be about to be
                  restored with nothing on screen saying which one. */}
              {restoreFile && (
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300 break-all">
                  {t('restore.selectedFile', { filename: restoreFile.name })}
                </p>
              )}
            </div>

            <div>
              <label className="flex items-center gap-3 text-sm font-medium text-gray-700 dark:text-gray-300">
                <ToggleSwitch
                  checked={keepOriginalUuids}
                  onChange={setKeepOriginalUuids}
                  disabled={isRestoring}
                  label={t('restore.keepOriginalUuids')}
                  describedBy="restore-original-uuids-help"
                />
                <span>{t('restore.keepOriginalUuids')}</span>
              </label>
              <p id="restore-original-uuids-help" className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                {t('restore.keepOriginalUuidsHelp')}
              </p>
            </div>

            {restoreFileEncrypted && (
              <div className="pt-2 border-t border-amber-200 dark:border-amber-800">
                <label
                  htmlFor="backup-password-input"
                  className="block text-sm font-medium text-amber-700 dark:text-amber-300 mb-2"
                >
                  {t('restore.encryptedBackupLabel')}
                </label>
                <Input
                  id="backup-password-input"
                  type="password"
                  // The artifact's own password, not a credential of this site:
                  // an autofilled login password here just fails to decrypt.
                  autoComplete="off"
                  value={restoreBackupPassword}
                  onChange={(e) => setRestoreBackupPassword(e.target.value)}
                  placeholder={t('restore.backupPasswordPlaceholder')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') runRestore();
                  }}
                />
              </div>
            )}

            <div className="pt-2 border-t border-amber-200 dark:border-amber-800">
              <p className="text-sm font-medium text-amber-700 dark:text-amber-300 mb-2">
                {isOidc
                  ? t('restore.oidcConfirmLabel')
                  : t('restore.passwordConfirmLabel')}
              </p>
              {isOidc ? (
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    onClick={() => runRestore()}
                    disabled={isRestoring || !restoreFile}
                  >
                    {isRestoring ? t('restore.restoringButton') : t('restore.oidcRestoreButton')}
                  </Button>
                  <Button variant="outline" onClick={closeRestoreForm}>
                    {tc('cancel')}
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={restorePassword}
                    onChange={(e) => setRestorePassword(e.target.value)}
                    placeholder={t('restore.passwordPlaceholder')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && restorePassword && restoreFile) {
                        runRestore();
                      }
                    }}
                  />
                  <div className="flex gap-2 mt-3">
                    <Button
                      variant="danger"
                      onClick={() => runRestore()}
                      disabled={isRestoring || !restorePassword || !restoreFile}
                    >
                      {isRestoring ? t('restore.restoringButton') : t('restore.confirmRestoreButton')}
                    </Button>
                    <Button variant="outline" onClick={closeRestoreForm}>
                      {tc('cancel')}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Backup password modal */}
      <Modal
        isOpen={showEncryptionSetup}
        onClose={closeEncryptionSetup}
        maxWidth="sm"
      >
        <div className="p-6">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            {usesLoginPassword
              ? t('encryption.setupModal.titleLocal')
              : t('encryption.setupModal.titleOidc')}
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
            {usesLoginPassword
              ? t('encryption.setupModal.descriptionLocal')
              : t('encryption.setupModal.descriptionOidc')}
          </p>
          <Input
            type="password"
            // The local flow confirms an existing credential, so the browser is
            // told which one it is; the OIDC flow invents a new secret.
            autoComplete={usesLoginPassword ? 'current-password' : 'new-password'}
            value={setupPassword}
            onChange={(e) => setSetupPassword(e.target.value)}
            placeholder={
              usesLoginPassword
                ? t('encryption.setupModal.placeholderLocal')
                : t('encryption.setupModal.placeholderOidc')
            }
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={closeEncryptionSetup}
              disabled={setupSaving}
            >
              {tc('cancel')}
            </Button>
            <Button
              onClick={handleSetBackupPassword}
              disabled={setupSaving || !setupPassword}
            >
              {setupSaving ? t('encryption.setupModal.savingButton') : t('encryption.setupModal.confirmButton')}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Export-time password prompt (when encryption is enabled) */}
      <Modal
        isOpen={exportPasswordPrompt}
        onClose={() => {
          setExportPasswordPrompt(false);
          setExportPassword('');
        }}
        maxWidth="sm"
      >
        <div className="p-6">
          <div className="mb-4 flex items-center gap-2">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
              {t('export.exportPasswordModal.title')}
            </h2>
            <InfoTooltip text={t('export.exportPasswordModal.description')} usePortal />
          </div>
          <Input
            type="password"
            // Encrypts the file being produced; a manager filling this with the
            // site login would encrypt the backup under a password nobody knows.
            autoComplete="off"
            value={exportPassword}
            onChange={(e) => setExportPassword(e.target.value)}
            placeholder={isOidc ? t('export.exportPasswordModal.placeholderOidc') : t('export.exportPasswordModal.placeholderLocal')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && exportPassword) {
                runExport(exportPassword);
              }
            }}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setExportPasswordPrompt(false);
                setExportPassword('');
              }}
              disabled={isExporting}
            >
              {tc('cancel')}
            </Button>
            <Button
              onClick={() => runExport(exportPassword)}
              disabled={isExporting || !exportPassword}
            >
              {isExporting ? t('export.exportPasswordModal.encryptingButton') : t('export.exportPasswordModal.downloadButton')}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={restoreResult !== null}
        onClose={() => setRestoreResult(null)}
        maxWidth="md"
      >
        {restoreResult && (
          <div className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="flex-shrink-0 w-10 h-10 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                <svg className="w-6 h-6 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                {t('restoreResult.title')}
              </h2>
            </div>

            <div className="bg-gray-50 dark:bg-gray-700/50 rounded-lg p-4 max-h-64 overflow-y-auto">
              <dl className="space-y-1">
                {Object.entries(restoreResult.restored)
                  .filter(([, count]) => count > 0)
                  .map(([key, count]) => {
                    const label = RESTORE_LABELS[key] ?? key;
                    return (
                    <div key={key} className="flex justify-between text-sm">
                      <dt className="text-gray-600 dark:text-gray-400">
                        {typeof label === 'string' ? label : t(label.translationKey)}
                      </dt>
                      <dd className="font-medium text-gray-900 dark:text-gray-100">
                        {formatNumber(count, 0)}
                      </dd>
                    </div>
                    );
                  })}
              </dl>
            </div>

            <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-600 flex justify-between text-sm font-medium">
              <span className="text-gray-900 dark:text-gray-100">{t('restoreResult.totalRecords')}</span>
              <span className="text-gray-900 dark:text-gray-100">
                {formatNumber(Object.values(restoreResult.restored).reduce((sum, n) => sum + n, 0), 0)}
              </span>
            </div>

            {/* Attachments whose bytes could not be found are not restored, and
                a success dialogue that says nothing about them leaves the user
                believing files came back that did not. Reported outside the
                record total on purpose: they were not written. */}
            {!!restoreResult.skippedAttachments && (
              <p className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                {t('restoreResult.skippedAttachments', {
                  count: restoreResult.skippedAttachments,
                })}
              </p>
            )}

            {/* The provider rows came back; the API keys inside them did not,
                because the key that encrypts them is server configuration and
                never travels in a backup. Nothing else says so -- the provider
                list shows a masked key either way -- so a silent success here
                leaves the user with AI features that fail for no visible
                reason. */}
            {!!restoreResult.unusableAiProviderKeys && (
              <p className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                {t('restoreResult.unusableAiProviderKeys', {
                  count: restoreResult.unusableAiProviderKeys,
                })}
              </p>
            )}

            {/* The securities came back, but unlinked from their bond
                instrument: this server's catalog does not carry the series (or
                carries it in another currency). The bond engine no longer prices
                them, so say so and what to do. Outside the record total on
                purpose: the rows were written. */}
            {!!restoreResult.unlinkedBondSecurities?.count && (
              <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                <p>
                  {t('restoreResult.unlinkedBondSecurities', {
                    count: restoreResult.unlinkedBondSecurities.count,
                  })}
                </p>
                {restoreResult.unlinkedBondSecurities.symbols.length > 0 && (
                  <p className="mt-2">
                    {t('restoreResult.unlinkedBondSecuritiesList', {
                      symbols:
                        restoreResult.unlinkedBondSecurities.symbols.join(', '),
                    })}
                    {restoreResult.unlinkedBondSecurities.count >
                      restoreResult.unlinkedBondSecurities.symbols.length && (
                      <>
                        {' '}
                        {t('restoreResult.unlinkedBondSecuritiesMore', {
                          count:
                            restoreResult.unlinkedBondSecurities.count -
                            restoreResult.unlinkedBondSecurities.symbols.length,
                        })}
                      </>
                    )}
                  </p>
                )}
              </div>
            )}

            {/* Delegation rows live outside a backup; the restore wrote back the
                ones it could. Say how many it could not, so a delegate's lost
                access is never silent. */}
            {!!restoreResult.delegationRows?.notRestored && (
              <p className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                {t('restoreResult.delegationRowsLost', {
                  count: restoreResult.delegationRows.notRestored,
                })}
              </p>
            )}
            {!!restoreResult.delegationRows?.kept && (
              <p className="mt-4 rounded-lg bg-gray-50 dark:bg-gray-800 p-3 text-sm text-gray-700 dark:text-gray-300">
                {t('restoreResult.delegationRowsKept', {
                  count: restoreResult.delegationRows.kept,
                })}
              </p>
            )}

            {/* References the file named without carrying the row: restored unlinked. */}
            {!!restoreResult.severedReferences?.length && (
              <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                <p>{t('restoreResult.severedReferences')}</p>
                <ul className="mt-2 list-disc pl-5">
                  {restoreResult.severedReferences.map((item) => {
                    const key = `${item.table}.${item.column}`;
                    return (
                      <li key={key}>
                        {t(
                          SEVERED_REFERENCE_KINDS.has(key)
                            ? `restoreResult.severedReferenceKind.${key.replace('.', '_')}`
                            : 'restoreResult.severedReferenceKind.other',
                          { count: item.count, name: key },
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Bond transactions that lost their series: the catalog lacks it. */}
            {!!restoreResult.unlinkedBondSeries?.count && (
              <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                <p>
                  {t('restoreResult.unlinkedBondSeries', {
                    count: restoreResult.unlinkedBondSeries.count,
                  })}
                </p>
              </div>
            )}

            {/* The series the backup names that the restore could not fetch: which, why, and what to do. */}
            {!!restoreResult.unrecoveredBondSeries?.count && (
              <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">
                <p>
                  {t('restoreResult.unrecoveredBondSeries', {
                    count: restoreResult.unrecoveredBondSeries.count,
                  })}
                </p>
                <ul className="mt-2 list-disc pl-5">
                  {restoreResult.unrecoveredBondSeries.series.map((item) => (
                    <li key={`${item.issuerCountryCode}-${item.seriesCode}`}>
                      {t('restoreResult.unrecoveredBondSeriesItem', {
                        series: item.seriesCode,
                        country: item.issuerCountryCode,
                        reason: t(
                          UNRECOVERED_SERIES_REASONS.has(item.reason)
                            ? `restoreResult.unrecoveredBondSeriesReason.${item.reason}`
                            : 'restoreResult.unrecoveredBondSeriesReason.other',
                        ),
                      })}
                    </li>
                  ))}
                </ul>
                {restoreResult.unrecoveredBondSeries.count >
                  restoreResult.unrecoveredBondSeries.series.length && (
                  <p className="mt-2">
                    {t('restoreResult.unrecoveredBondSeriesMore', {
                      count:
                        restoreResult.unrecoveredBondSeries.count -
                        restoreResult.unrecoveredBondSeries.series.length,
                    })}
                  </p>
                )}
                <p className="mt-2">{t('restoreResult.unrecoveredBondSeriesAction')}</p>
              </div>
            )}

            {/* Rows whose currency's kind on this server disagrees with them
                (currencies are global, so a code's kind here can differ from
                the file's): an account whose type and currency kind disagree, a
                security priced in a cryptocurrency, a cryptocurrency reporting
                currency. The rows were written; say which and how to repair. */}
            {restoreResult.currencyKindMismatches && (
              <CurrencyKindMismatchNotice
                mismatches={restoreResult.currencyKindMismatches}
              />
            )}

            {!!restoreResult.unrepairedCashEntries?.count && (
              <UnrepairedCashEntriesNotice unrepaired={restoreResult.unrepairedCashEntries} />
            )}

            <div className="mt-6 flex justify-end">
              <Button onClick={() => setRestoreResult(null)}>
                {t('restoreResult.doneButton')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
