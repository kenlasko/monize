'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { HelpLink } from '@/components/help/HelpLink';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { formatAccountType } from '@/lib/account-utils';
import {
  MnyImportOptionsInput,
  MnyPreview,
  MnyRename,
  selectionHandle,
} from '@/lib/import-mny';
import {
  BinaryImportFormat,
  MNY_FORMAT,
  isStagedFileMissing,
} from '@/lib/binary-import-format';
import { MnyBillsPanel } from './MnyBillsPanel';
import { MnyNameFixesPanel, hasBlankRename } from './MnyNameFixesPanel';
import { MnyWarningsPanel } from './MnyWarningsPanel';
import { KmySyncPanel, kmySyncStartBlocked } from './KmySyncPanel';
import { Th } from '@/components/ui/Table';

interface MnyReviewStepProps {
  preview: MnyPreview;
  excludedHandles: ReadonlySet<number>;
  currencyOverrides: ReadonlyMap<number, string>;
  /** Bill handles the user has ticked; only these are imported. */
  selectedBillHandles: ReadonlySet<number>;
  options: MnyImportOptionsInput;
  currencyOptions: Array<{ value: string; label: string }>;
  isLoading: boolean;
  /** Why the last Start import attempt did not begin, if it did not. */
  startError: { code?: string; message: string } | null;
  onToggleAccount: (handle: number) => void;
  onSetAllAccounts: (include: boolean) => void;
  onSetAccountCurrency: (handle: number, currencyCode: string | null) => void;
  onToggleBill: (handle: number) => void;
  onSetAllBills: (include: boolean) => void;
  onSetOption: <K extends keyof MnyImportOptionsInput>(
    key: K,
    value: MnyImportOptionsInput[K],
  ) => void;
  /** Sets the name a too-long name is imported under. */
  onSetRename: (rename: MnyRename) => void;
  onBack: () => void;
  onImport: () => void;
  /** Which file format this is; Money when omitted. */
  format?: BinaryImportFormat;
}

/**
 * What the file contains, and what will be done with it.
 *
 * Modelled on `MultiAccountReviewStep`, with one addition that matters: each
 * account shows the **final balance computed from the Money file**. That number
 * is what the verification report reconciles against after the import, so a user
 * can sanity-check it against Money before committing -- the trust-builder both
 * PR #192 testers asked for.
 */
export function MnyReviewStep({
  preview,
  excludedHandles,
  currencyOverrides,
  selectedBillHandles,
  options,
  currencyOptions,
  isLoading,
  startError,
  onToggleAccount,
  onSetAllAccounts,
  onSetAccountCurrency,
  onToggleBill,
  onSetAllBills,
  onSetOption,
  onSetRename,
  onBack,
  onImport,
  format = MNY_FORMAT,
}: MnyReviewStepProps) {
  const t = useTranslations('import');
  const tc = useTranslations('common');
  const { formatCurrency, formatNumber } = useNumberFormat();
  const { formatDate } = useDateFormat();

  const { counts, fileCounts } = preview;
  // A pair is kept or dropped as one, by its brokerage half's handle, so each
  // row's box reads and toggles that handle (`selectionHandle`).
  const isIncluded = (selection: number | null) =>
    selection === null || !excludedHandles.has(selection);
  // A KMyMoney sync always imports an account an earlier import of this file
  // mapped, in its Monize currency (docs/specs/kmymoney-sync.md 6.4), so its
  // box shows what will happen rather than offering a choice the server
  // overrides.
  const mappedKeys = new Set(preview.kmySync?.mappedAccountKeys ?? []);
  const includedCount = preview.accounts.filter(
    (account) =>
      mappedKeys.has(account.key) ||
      isIncluded(selectionHandle(account, preview.accounts)),
  ).length;
  const blankRename = hasBlankRename(preview.nameFixes, options.renames);
  // A sync describes itself by its own counts; the whole-file ones below
  // would count rows the import will not write (sync spec 7).
  const isSync = preview.kmySync?.mode === 'sync';
  const startBlocked = kmySyncStartBlocked(preview.kmySync, options);

  return (
    // Wider than the rest of the wizard on purpose: this step carries the
    // account list with its currency selects, the bill checkboxes and the
    // warnings panel, and at max-w-4xl every one of them wraps.
    <div className="max-w-6xl mx-auto">
      <h2 className="text-lg font-semibold text-foreground mb-1">
        {t(format.copy.reviewHeading)}
      </h2>
      <p className="text-sm text-muted-foreground mb-6">
        {t(format.copy.fileSummary, {
          filename: preview.filename,
          // Each format's sentence names only what it has: a Money era, or a
          // KMyMoney file-format version.
          ...(format.showEra
            ? { era: t(`mnyReview.era.${preview.era}`) }
            : { fixVersion: preview.kmyFile?.fixVersion ?? t('kmyReview.versionUnknown') }),
          currency: preview.baseCurrency,
        })}
        {format.copy.reviewAsOf && preview.kmyFile?.asOf && (
          <>
            {' '}
            {t(format.copy.reviewAsOf, { date: formatDate(preview.kmyFile.asOf) })}
          </>
        )}
      </p>

      {/* What this Money version could not supply */}
      {format.showMissingTables && preview.missingTables.length > 0 && (
        <div className="mb-6 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
          <p className="text-sm text-amber-800 dark:text-amber-300">
            {t('mnyReview.missingTables', {
              tables: preview.missingTables.join(', '),
            })}
          </p>
        </div>
      )}

      {/* What this KMyMoney upload does as a sync, and a gated start's choice */}
      {preview.kmySync && (
        <KmySyncPanel
          sync={preview.kmySync}
          variant="preview"
          options={options}
          onSetOption={onSetOption}
        />
      )}

      {/* Counts */}
      {!isSync && (
        <div className="mb-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <SummaryTile
            label={t('mnyReview.counts.transactions')}
            value={String(counts.transactionsToCreate)}
            detail={t('mnyReview.counts.transfersLinked', {
              count: counts.transfersToLink,
            })}
          />
          <SummaryTile
            label={t('mnyReview.counts.payees')}
            value={String(counts.payeesToCreate)}
            detail={t('mnyReview.counts.ofTotal', { total: counts.payeesInFile })}
          />
          <SummaryTile
            label={t('mnyReview.counts.categories')}
            value={String(counts.categoriesToCreate)}
            detail={t('mnyReview.counts.ofTotal', {
              total: counts.categoriesInFile,
            })}
          />
          <SummaryTile
            label={t('mnyReview.counts.accounts')}
            value={String(includedCount)}
            detail={t('mnyReview.counts.ofTotal', {
              total: preview.accounts.length,
            })}
          />
          {counts.tagsInFile > 0 && (
            <SummaryTile
              label={t(format.copy.countsTags)}
              value={String(counts.tagsToCreate)}
              detail={t('mnyReview.counts.ofTotal', { total: counts.tagsInFile })}
            />
          )}
        </div>
      )}

      {/* Investments */}
      {!isSync && counts.securitiesToCreate > 0 && (
        <div className="mb-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <SummaryTile
            label={t('mnyReview.counts.securities')}
            value={String(counts.securitiesToCreate)}
            detail={t('mnyReview.counts.ofTotal', {
              total: counts.securitiesInFile,
            })}
          />
          <SummaryTile
            label={t('mnyReview.counts.investments')}
            value={String(counts.investmentsToCreate)}
            detail={t('mnyReview.counts.investmentDetail', {
              transfers: counts.shareTransfersPaired,
            })}
          />
          <SummaryTile
            label={t('mnyReview.counts.prices')}
            value={String(counts.pricesToImport)}
            detail={t('mnyReview.counts.ofTotal', {
              total: fileCounts.securityPrices,
            })}
          />
          <SummaryTile
            label={t('mnyReview.counts.exchangeRates')}
            value={String(counts.exchangeRatesToImport)}
            detail={t('mnyReview.counts.ofTotal', {
              total: fileCounts.exchangeRates,
            })}
          />
        </div>
      )}

      {/* Payee aliases and default categories a KMyMoney file's payees bring */}
      {format.copy.countsPayeeAliases &&
        format.copy.countsPayeeAliasesDetail &&
        ((counts.payeeAliasesToCreate ?? 0) > 0 ||
          (counts.payeeDefaultCategoriesToSet ?? 0) > 0) && (
          <div className="mb-6">
            <SummaryTile
              label={t(format.copy.countsPayeeAliases)}
              value={formatNumber(counts.payeeAliasesToCreate ?? 0, 0)}
              detail={t(format.copy.countsPayeeAliasesDetail, {
                count: counts.payeeDefaultCategoriesToSet ?? 0,
              })}
            />
          </div>
        )}

      {/* Bills: how many rows the file holds versus how many are live series */}
      {fileCounts.bills > 0 && (
        <div className="mb-6">
          <SummaryTile
            label={t(format.copy.countsBills)}
            value={String(counts.billsDetected)}
            detail={t(format.copy.countsBillsOfRows, {
              rows: fileCounts.bills,
            })}
          />
        </div>
      )}

      {/* Accounts */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-foreground">
            {t('mnyReview.accountsHeading', { count: preview.accounts.length })}
          </h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onSetAllAccounts(true)}
              className="text-xs text-primary hover:underline"
            >
              {t('mnyReview.selectAll')}
            </button>
            <button
              type="button"
              onClick={() => onSetAllAccounts(false)}
              className="text-xs text-primary hover:underline"
            >
              {t('mnyReview.selectNone')}
            </button>
          </div>
        </div>

        <div className="bg-card border border-border rounded-lg overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <Th className="px-3 py-2">
                  {t('mnyReview.table.include')}
                </Th>
                <Th className="px-3 py-2">
                  {t('mnyReview.table.account')}
                </Th>
                <Th className="px-3 py-2">
                  {t('mnyReview.table.type')}
                </Th>
                <Th className="px-3 py-2">
                  {t('mnyReview.table.currency')}
                </Th>
                <Th align="right" className="px-3 py-2">
                  {t('mnyReview.table.transactions')}
                </Th>
                <Th align="right" className="px-3 py-2">
                  {t('mnyReview.table.openingBalance')}
                </Th>
                <Th align="right" className="px-3 py-2">
                  {t('mnyReview.table.finalBalance')}
                </Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {preview.accounts.map((account) => {
                const selection = selectionHandle(account, preview.accounts);
                const mapped = mappedKeys.has(account.key);
                const included = mapped || isIncluded(selection);
                // The pair's currency is chosen once, on the handle the server
                // reads, so the cash row shows and sets the brokerage's.
                const currency =
                  (selection !== null
                    ? currencyOverrides.get(selection)
                    : null) ?? account.currencyCode;

                return (
                  <tr
                    key={account.key}
                    className={included ? '' : 'opacity-50'}
                  >
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={included}
                        disabled={selection === null || mapped}
                        onChange={() =>
                          selection !== null && onToggleAccount(selection)
                        }
                        aria-label={t('mnyReview.table.includeAccount', {
                          name: account.name,
                        })}
                        className="rounded border-border"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-medium text-foreground">
                        {account.name}
                      </span>
                      {account.closed && (
                        <span className="ml-2 inline-block px-1.5 py-0.5 text-xs bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 rounded">
                          {t('mnyReview.table.closed')}
                        </span>
                      )}
                      {account.favourite && (
                        <span className="ml-2 inline-block px-1.5 py-0.5 text-xs bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300 rounded">
                          {t('mnyReview.table.favourite')}
                        </span>
                      )}
                      {mapped && (
                        <span className="block text-xs text-muted-foreground">
                          {t('kmySync.mappedAccount')}
                        </span>
                      )}
                      {account.excludeFromNetWorth && (
                        <span className="ml-2 inline-block px-1.5 py-0.5 text-xs bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300 rounded">
                          {t('mnyReview.table.excludedFromNetWorth')}
                        </span>
                      )}
                      {account.name !== account.moneyName && (
                        <span className="block text-xs text-muted-foreground">
                          {t(format.copy.renamedFrom, {
                            name: account.moneyName,
                          })}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {formatAccountType(account.accountType, tc)}
                    </td>
                    <td className="px-3 py-2">
                      <Select
                        value={currency}
                        onChange={(e) =>
                          selection !== null &&
                          onSetAccountCurrency(
                            selection,
                            e.target.value === account.currencyCode
                              ? null
                              : e.target.value,
                          )
                        }
                        options={currencyOptions}
                        disabled={selection === null || !included || mapped}
                        aria-label={t('mnyReview.table.currencyForAccount', {
                          name: account.name,
                        })}
                        className="text-xs"
                      />
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {account.transactionCount}
                      {account.investmentCount > 0 && (
                        <span className="block text-xs">
                          {t('mnyReview.table.investmentRows', {
                            count: account.investmentCount,
                          })}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {formatCurrency(account.openingBalance, currency)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-foreground">
                      {formatCurrency(account.finalBalance, currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Names longer than Monize stores, each renamed before the import */}
      <MnyNameFixesPanel
        nameFixes={preview.nameFixes}
        renames={options.renames}
        onSetRename={onSetRename}
      />

      {/* Bills the import will create, ticked individually */}
      <MnyBillsPanel
        bills={preview.bills}
        selectedHandles={selectedBillHandles}
        unsupported={
          format.showMissingTables && preview.missingTables.includes('BILL')
        }
        skipped={counts.billsSkipped}
        onToggleBill={onToggleBill}
        onSetAllBills={onSetAllBills}
        format={format}
      />

      {/* Options */}
      <div className="mb-6 bg-card border border-border rounded-lg p-4">
        <h3 className="text-sm font-semibold text-foreground mb-3">
          {t('mnyReview.optionsHeading')}
        </h3>
        <div className="space-y-2">
          <OptionCheckbox
            label={t('mnyReview.options.referencedOnlyPayees')}
            hint={t(format.copy.referencedOnlyPayeesHint)}
            checked={options.referencedOnlyPayees ?? true}
            onChange={(value) => onSetOption('referencedOnlyPayees', value)}
          />
          <OptionCheckbox
            label={t('mnyReview.options.referencedOnlyCategories')}
            hint={t(format.copy.referencedOnlyCategoriesHint)}
            checked={options.referencedOnlyCategories ?? true}
            onChange={(value) => onSetOption('referencedOnlyCategories', value)}
          />
          <OptionCheckbox
            label={t('mnyReview.options.importClosedAccounts')}
            hint={t('mnyReview.options.importClosedAccountsHint')}
            checked={options.importClosedAccounts ?? true}
            onChange={(value) => onSetOption('importClosedAccounts', value)}
          />
          <OptionCheckbox
            label={t('mnyReview.options.importPrices')}
            hint={t(format.copy.importPricesHint)}
            checked={options.importPrices ?? true}
            onChange={(value) => onSetOption('importPrices', value)}
          />
          <OptionCheckbox
            label={t('mnyReview.options.importExchangeRates')}
            hint={t('mnyReview.options.importExchangeRatesHint')}
            checked={options.importExchangeRates ?? true}
            onChange={(value) => onSetOption('importExchangeRates', value)}
          />
        </div>

        {/*
          The wipe is separated and styled as the destructive option it is: it
          runs the same delete-my-data operation as Settings, and ticking it
          only arms a typed confirmation -- nothing is deleted until then.
        */}
        <div className="mt-4 pt-4 border-t border-border">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={options.wipeExistingData ?? false}
              onChange={(e) => onSetOption('wipeExistingData', e.target.checked)}
              className="mt-0.5 rounded border-border"
            />
            <span>
              <span className="text-sm font-medium text-red-600 dark:text-red-400">
                {t('mnyReview.options.wipeExistingData')}
              </span>
              <span className="block text-xs text-muted-foreground">
                {t(format.copy.wipeExistingDataHint)}
              </span>
            </span>
          </label>
        </div>
      </div>

      {/*
        Mapper warnings, each expandable to the transactions behind it. This is
        the last point at which the answer to "why is that split wrong" is to
        go and fix it in Money, so the list has to name the transactions rather
        than only count them.
      */}
      <MnyWarningsPanel
        warnings={preview.warnings}
        heading={t('mnyReview.warningsHeading')}
        format={format}
      />

      {/*
        A start that never began. Without this the button simply does nothing --
        the staged file expired under an abandoned wizard, or another import is
        already running, and the user has no way to tell which.
      */}
      {startError && (
        <div
          role="alert"
          className="mt-6 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg"
        >
          <h3 className="text-sm font-semibold text-red-800 dark:text-red-300">
            {t('mnyReview.startFailedHeading')}
          </h3>
          <p className="mt-1 text-sm text-red-700 dark:text-red-300">
            {startError.message || t(format.errorKey('mnyImportFailed'))}
          </p>
          <p className="mt-2 text-sm">
            <HelpLink
              link={format.errorDocsLink(startError.code)}
              className="font-medium text-red-800 underline hover:text-red-900 dark:text-red-300 dark:hover:text-red-100"
            >
              {t('mnyImporting.learnMore')}
            </HelpLink>
          </p>
          {isStagedFileMissing(startError.code) && (
            <Button
              variant="outline"
              className="mt-3"
              onClick={onBack}
              disabled={isLoading}
            >
              {t('mnyReview.uploadAgain')}
            </Button>
          )}
        </div>
      )}

      <div className="flex justify-between pt-4">
        <Button variant="outline" onClick={onBack} disabled={isLoading}>
          {t('navigation.back')}
        </Button>
        <Button
          onClick={onImport}
          isLoading={isLoading}
          disabled={includedCount === 0 || blankRename || startBlocked}
        >
          {t('mnyReview.startImport')}
        </Button>
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="bg-card border border-border rounded-lg px-3 py-2">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="text-lg font-semibold text-foreground">{value}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </div>
  );
}

function OptionCheckbox({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 rounded border-border"
      />
      <span>
        <span className="text-sm text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
