'use client';

import { useTranslations } from 'next-intl';
import type { ImportFileData } from '@/app/import/import-utils';
import {
  ofxDestination,
  type OfxLeftOut,
  type OfxStatementSource,
} from '@/app/import/ofx-statement-review';
import type { RememberedImportSource } from '@/lib/import';
import type { Account } from '@/types/account';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const WARNING = 'text-sm text-amber-800 dark:text-amber-300';

/** What the wizard gives the account step for its OFX statements. */
export interface OfxAccountControls {
  rememberedSources: RememberedImportSource[];
  leftOut: OfxLeftOut;
  onChange: (
    fileIndex: number,
    change: Partial<
      Pick<OfxStatementSource, 'rememberAccount' | 'confirmedCurrency' | 'confirmedShared'>
    >,
  ) => void;
  onForget: (source: RememberedImportSource) => void;
}

/** Whose account the statement is, as the file says it. */
export function OfxStatementDetails({ source }: { source: OfxStatementSource }) {
  const t = useTranslations('import');
  const missing = t('ofxStatement.notInFile');
  return (
    <>
      {source.institution && (
        <p className={MUTED}>
          <strong>{t('ofxStatement.institutionLabel')}</strong> {source.institution}
        </p>
      )}
      <p className={MUTED}>
        <strong>{t('ofxStatement.accountLabel')}</strong> {source.accountMasked ?? missing}
      </p>
      <p className={MUTED}>
        <strong>{t('ofxStatement.currencyLabel')}</strong> {source.currencyCode ?? missing}
      </p>
    </>
  );
}

/** How many statements of the files are not imported, and why. */
export function OfxLeftOutNotice({ leftOut }: { leftOut: OfxLeftOut }) {
  const t = useTranslations('import');
  if (leftOut.empty + leftOut.investment === 0) return null;
  return (
    <div className={`${WARNING} rounded-lg bg-amber-50 dark:bg-amber-900/20 p-3 mb-4 space-y-1`}>
      {leftOut.empty > 0 && <p>{t('ofxStatement.leftOutEmpty', { count: leftOut.empty })}</p>}
      {leftOut.investment > 0 && (
        <p>{t('ofxStatement.leftOutInvestment', { count: leftOut.investment })}</p>
      )}
    </div>
  );
}

function Tick({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 cursor-pointer text-sm text-gray-900 dark:text-gray-100">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 rounded border-border"
      />
      <span>{label}</span>
    </label>
  );
}

interface OfxStatementAccountProps extends OfxAccountControls {
  files: ImportFileData[];
  index: number;
  accounts: Account[];
}

/**
 * Below a statement's account picker: where the chosen account came from, what
 * has to be confirmed about it, and whether to remember it
 * (docs/specs/ofx-statement-accounts.md section 6).
 */
export function OfxStatementAccount({
  files,
  index,
  accounts,
  rememberedSources,
  onChange,
  onForget,
}: OfxStatementAccountProps) {
  const t = useTranslations('import');
  const source = files[index]?.ofx;
  const destination = ofxDestination(files, index, rememberedSources, accounts);
  if (!source || !destination) return null;

  const account = accounts.find((a) => a.id === files[index].selectedAccountId);
  const { remembered, rememberedRefusal, currencyMismatch, shared } = destination;
  const masked = source.accountMasked ?? '';
  const rememberedName = remembered?.accountName ?? '';

  const aboutRemembered = (() => {
    if (!remembered) return null;
    if (remembered.accountId === account?.id && !rememberedRefusal) {
      return <p className={MUTED}>{t('ofxStatement.remembered', { account: masked })}</p>;
    }
    if (rememberedRefusal === 'unavailable') {
      return <p className={WARNING}>{t('ofxStatement.rememberedUnavailable', { masked })}</p>;
    }
    if (rememberedRefusal === 'closed') {
      return (
        <p className={WARNING}>
          {t('ofxStatement.rememberedClosed', { masked, remembered: rememberedName })}
        </p>
      );
    }
    // The mismatch below already says it of the account once that is chosen.
    if (rememberedRefusal === 'currency' && remembered.accountId !== account?.id) {
      return (
        <p className={WARNING}>
          {t('ofxStatement.rememberedCurrency', {
            masked,
            remembered: rememberedName,
            statement: source.currencyCode ?? '',
          })}
        </p>
      );
    }
    if (account && destination.differsFromRemembered) {
      return (
        <p className={WARNING}>
          {t('ofxStatement.differs', { masked, remembered: rememberedName, account: account.name })}
        </p>
      );
    }
    return null;
  })();

  return (
    <div className="mt-3 space-y-2">
      {aboutRemembered}
      {remembered && (
        <button
          type="button"
          onClick={() => onForget(remembered)}
          aria-label={t('ofxStatement.forgetLabel', { account: masked })}
          className="text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
        >
          {t('ofxStatement.forget')}
        </button>
      )}
      {source.currencyCode === null && (
        <p className={WARNING}>{t('ofxStatement.currencyNotChecked')}</p>
      )}
      {account && currencyMismatch && (
        <div className="space-y-1">
          <p className={WARNING}>
            {t('ofxStatement.currencyMismatch', {
              statement: currencyMismatch.statement,
              account: account.name,
              currency: currencyMismatch.account,
            })}
          </p>
          <Tick
            label={t('ofxStatement.confirmCurrency', { currency: currencyMismatch.account })}
            checked={source.confirmedCurrency}
            onChange={(confirmedCurrency) => onChange(index, { confirmedCurrency })}
          />
        </div>
      )}
      {account && shared && (
        <div className="space-y-1">
          <p className={WARNING}>
            {shared.by === 'remembered'
              ? t('ofxStatement.sharedRemembered', {
                  masked: shared.accountMasked,
                  account: account.name,
                })
              : t('ofxStatement.sharedInImport', {
                  fileName: shared.fileName,
                  account: account.name,
                })}
          </p>
          <Tick
            label={t('ofxStatement.confirmShared', { account: account.name })}
            checked={source.confirmedShared}
            onChange={(confirmedShared) => onChange(index, { confirmedShared })}
          />
        </div>
      )}
      {source.sourceKey === null ? (
        <p className={MUTED}>{t('ofxStatement.cannotRemember')}</p>
      ) : (
        <Tick
          label={t('ofxStatement.rememberAccount', { account: masked })}
          checked={source.rememberAccount}
          onChange={(rememberAccount) => onChange(index, { rememberAccount })}
        />
      )}
    </div>
  );
}
