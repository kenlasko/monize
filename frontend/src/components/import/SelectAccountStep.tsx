'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { ParsedQifResponse } from '@/lib/import';
import { Account, AccountType } from '@/types/account';
import { formatAccountType, isInvestmentBrokerageAccount, buildAccountDropdownOptions } from '@/lib/account-utils';
import { ImportFileData, ImportStep } from '@/app/import/import-utils';
import {
  hasOpenQuestion,
  ofxDestination,
  ofxDestinationsSettled,
  suggestedAccountName,
} from '@/app/import/ofx-statement-review';
import {
  OfxLeftOutNotice,
  OfxStatementAccount,
  OfxStatementDetails,
  type OfxAccountControls,
} from './OfxStatementAccount';
import { AccountSelect } from '@/components/accounts/shared/AccountSelect';
import { CARD_CLASS } from '@/components/ui/Card';

interface SelectAccountStepProps {
  accounts: Account[];
  importFiles: ImportFileData[];
  isBulkImport: boolean;
  fileName: string;
  parsedData: ParsedQifResponse | null;
  selectedAccountId: string;
  setSelectedAccountId: (id: string) => void;
  setFileAccountId: (index: number, id: string) => void;
  showCreateAccount: boolean;
  setShowCreateAccount: (show: boolean) => void;
  creatingForFileIndex: number;
  setCreatingForFileIndex: (index: number) => void;
  newAccountName: string;
  setNewAccountName: (name: string) => void;
  newAccountType: string;
  setNewAccountType: (type: string) => void;
  newAccountCurrency: string;
  setNewAccountCurrency: (currency: string) => void;
  /** What a new account's currency starts as when no statement names one. */
  defaultCurrency: string;
  isCreatingAccount: boolean;
  handleCreateAccount: (fileIndex: number) => void;
  accountTypeOptions: Array<{ value: string; label: string }>;
  currencyOptions: Array<{ value: string; label: string }>;
  categoryMappings: { length: number };
  securityMappings: { length: number };
  shouldShowMapAccounts: boolean;
  setStep: (step: ImportStep) => void;
  /** The statements of OFX files; every entry of `importFiles` is one then. */
  ofx: OfxAccountControls;
}

export function SelectAccountStep({
  accounts,
  importFiles,
  isBulkImport,
  fileName,
  parsedData,
  selectedAccountId,
  setSelectedAccountId,
  setFileAccountId,
  showCreateAccount,
  setShowCreateAccount,
  creatingForFileIndex,
  setCreatingForFileIndex,
  newAccountName,
  setNewAccountName,
  newAccountType,
  setNewAccountType,
  newAccountCurrency,
  setNewAccountCurrency,
  defaultCurrency,
  isCreatingAccount,
  handleCreateAccount,
  accountTypeOptions,
  currencyOptions,
  categoryMappings,
  securityMappings,
  shouldShowMapAccounts,
  setStep,
  ofx,
}: SelectAccountStepProps) {
  const t = useTranslations('import');
  const tc = useTranslations('common');
  const getCompatibleAccountOptions = (isInvestment: boolean) => {
    return buildAccountDropdownOptions(
      accounts,
      (a) => isInvestment ? isInvestmentBrokerageAccount(a) : !isInvestmentBrokerageAccount(a),
      (a) => `${a.name} (${formatAccountType(a.accountType, tc)})`,
    );
  };

  const allFilesHaveAccounts = importFiles.every((f) => f.selectedAccountId);
  const isOfx = importFiles.some((f) => f.ofx);
  const ofxSettled = ofxDestinationsSettled(importFiles, ofx.rememberedSources, accounts);
  // An OFX statement starts with no account unless one is remembered for it,
  // so the picker needs a row that says so.
  const withUnchosen = (options: ReturnType<typeof getCompatibleAccountOptions>, accountId: string) =>
    isOfx && !accountId ? [{ value: '', label: t('ofxStatement.chooseAccount') }, ...options] : options;
  // A statement's account is created in the statement's currency when that is
  // one the form offers, and in the default otherwise: the form is shared, so
  // it still holds the currency of the statement it was last opened for.
  const startCreating = (index: number, name: string, accountType: string) => {
    setShowCreateAccount(true);
    setCreatingForFileIndex(index);
    setNewAccountName(name);
    setNewAccountType(accountType);
    const statementCurrency = importFiles[index]?.ofx?.currencyCode;
    setNewAccountCurrency(
      statementCurrency && currencyOptions.some((option) => option.value === statementCurrency)
        ? statementCurrency
        : defaultCurrency,
    );
  };

  if (!isBulkImport && parsedData) {
    const isQifInvestment = parsedData.accountType === 'INVESTMENT';
    const compatibleAccountOptions = getCompatibleAccountOptions(isQifInvestment);

    return (
      <div className="max-w-xl mx-auto">
        <div className={`${CARD_CLASS} p-6`}>
          <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('selectAccount.headingSingle')}
          </h2>
          <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 mb-6">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              <strong>{t('selectAccount.fileLabel')}</strong> {fileName}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              <strong>{t('selectAccount.transactionsLabel')}</strong> {parsedData.transactionCount}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              <strong>{t('selectAccount.dateRangeLabel')}</strong> {t('selectAccount.dateRange', { start: parsedData.dateRange.start, end: parsedData.dateRange.end })}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              <strong>{t('selectAccount.detectedTypeLabel')}</strong>{' '}
              {formatAccountType(parsedData.accountType as AccountType, tc)}
            </p>
            {importFiles[0]?.ofx && <OfxStatementDetails source={importFiles[0].ofx} />}
          </div>

          <OfxLeftOutNotice leftOut={ofx.leftOut} />

          {isQifInvestment && (
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3 mb-4">
              <p className="text-sm text-blue-700 dark:text-blue-300">
                {t('selectAccount.investmentFileNotice')}
              </p>
            </div>
          )}

          {compatibleAccountOptions.length > 0 && (
            <AccountSelect
              label={t('selectAccount.importIntoAccount')}
              options={withUnchosen(compatibleAccountOptions, selectedAccountId)}
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
            />
          )}

          {!showCreateAccount ? (
            <button
              type="button"
              onClick={() =>
                startCreating(
                  0,
                  importFiles[0] ? suggestedAccountName(importFiles[0]) : fileName.replace(/\.[^/.]+$/, '').trim(),
                  parsedData.accountType || 'CHEQUING',
                )
              }
              className="mt-3 text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
            >
              {t('selectAccount.createNewAccount')}
            </button>
          ) : creatingForFileIndex === 0 && (
            <div className="mt-4 border border-blue-200 dark:border-blue-700 bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4 space-y-3">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{t('selectAccount.createNewAccountTitle')}</p>
              <Input
                label={t('selectAccount.accountNameLabel')}
                value={newAccountName}
                onChange={(e) => setNewAccountName(e.target.value)}
                placeholder={t('selectAccount.accountNamePlaceholder')}
              />
              <Select
                label={t('selectAccount.accountTypeLabel')}
                options={accountTypeOptions}
                value={newAccountType}
                onChange={(e) => setNewAccountType(e.target.value)}
              />
              <Select
                label={t('selectAccount.currencyLabel')}
                options={currencyOptions}
                value={newAccountCurrency}
                onChange={(e) => setNewAccountCurrency(e.target.value)}
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => handleCreateAccount(0)}
                  disabled={isCreatingAccount || !newAccountName.trim()}
                >
                  {isCreatingAccount ? t('selectAccount.creating') : t('selectAccount.create')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => { setShowCreateAccount(false); setCreatingForFileIndex(-1); setNewAccountName(''); }}
                >
                  {tc('cancel')}
                </Button>
              </div>
            </div>
          )}

          <OfxStatementAccount {...ofx} files={importFiles} index={0} accounts={accounts} />

          <div className="flex justify-between mt-6">
            <Button variant="outline" onClick={() => setStep('upload')}>
              {t('navigation.back')}
            </Button>
            <Button
              onClick={() => {
                if (categoryMappings.length > 0) {
                  setStep('mapCategories');
                } else if (securityMappings.length > 0) {
                  setStep('mapSecurities');
                } else if (shouldShowMapAccounts) {
                  setStep('mapAccounts');
                } else {
                  setStep('review');
                }
              }}
              disabled={!selectedAccountId || !ofxSettled}
            >
              {t('navigation.next')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className={`${CARD_CLASS} p-6`}>
        <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100 mb-4">
          {t('selectAccount.headingBulk')}
        </h2>
        <p className="text-gray-600 dark:text-gray-400 mb-6">
          {isOfx ? t('ofxStatement.descriptionBulk') : t('selectAccount.descriptionBulk')}
        </p>

        <OfxLeftOutNotice leftOut={ofx.leftOut} />

        <div className="space-y-4 max-h-[32rem] overflow-y-auto">
          {importFiles.map((fileData, index) => {
            const isInvestment = fileData.parsedData.accountType === 'INVESTMENT';
            const compatibleAccountOptions = getCompatibleAccountOptions(isInvestment);
            const destination = fileData.ofx && ofxDestination(importFiles, index, ofx.rememberedSources, accounts);
            const isHighConfidence =
              fileData.selectedAccountId &&
              fileData.matchConfidence === 'exact' &&
              !(fileData.ofx && destination && hasOpenQuestion(fileData.ofx, destination));

            return (
              <div
                key={index}
                className={`border rounded-lg p-4 ${
                  isHighConfidence
                    ? 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20'
                    : 'border-amber-300 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/20'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                      {fileData.fileName}
                    </p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                      {t('selectAccount.transactionCount', { count: fileData.parsedData.transactionCount })}
                      {isInvestment && ` ${t('selectAccount.investmentLabel')}`}
                    </p>
                    {fileData.ofx && (
                      <>
                        <p className="text-sm text-gray-600 dark:text-gray-400">
                          <strong>{t('selectAccount.detectedTypeLabel')}</strong>{' '}
                          {formatAccountType(fileData.parsedData.accountType as AccountType, tc)}
                        </p>
                        <p className="text-sm text-gray-600 dark:text-gray-400">
                          <strong>{t('selectAccount.dateRangeLabel')}</strong>{' '}
                          {t('selectAccount.dateRange', {
                            start: fileData.parsedData.dateRange.start,
                            end: fileData.parsedData.dateRange.end,
                          })}
                        </p>
                        <OfxStatementDetails source={fileData.ofx} />
                      </>
                    )}
                  </div>
                  <div className="sm:w-80">
                    <AccountSelect
                      aria-label={t('selectAccount.importFileIntoAccount', { fileName: fileData.fileName })}
                      options={withUnchosen(compatibleAccountOptions, fileData.selectedAccountId)}
                      value={fileData.selectedAccountId}
                      onChange={(e) => setFileAccountId(index, e.target.value)}
                    />
                    {creatingForFileIndex !== index ? (
                      <button
                        type="button"
                        onClick={() =>
                          startCreating(
                            index,
                            suggestedAccountName(fileData),
                            fileData.parsedData.accountType || 'CHEQUING',
                          )
                        }
                        className="mt-1 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
                      >
                        {t('selectAccount.createNew')}
                      </button>
                    ) : (
                      <div className="mt-2 border border-blue-200 dark:border-blue-700 bg-blue-50 dark:bg-blue-900/20 rounded-lg p-3 space-y-2">
                        <Input
                          label={t('selectAccount.accountNameLabel')}
                          value={newAccountName}
                          onChange={(e) => setNewAccountName(e.target.value)}
                          placeholder={t('selectAccount.accountNamePlaceholder')}
                        />
                        <Select
                          label={t('selectAccount.accountTypeLabel')}
                          options={accountTypeOptions}
                          value={newAccountType}
                          onChange={(e) => setNewAccountType(e.target.value)}
                        />
                        <Select
                          label={t('selectAccount.currencyLabel')}
                          options={currencyOptions}
                          value={newAccountCurrency}
                          onChange={(e) => setNewAccountCurrency(e.target.value)}
                        />
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => handleCreateAccount(index)} disabled={isCreatingAccount || !newAccountName.trim()}>
                            {isCreatingAccount ? t('selectAccount.creating') : t('selectAccount.create')}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => { setCreatingForFileIndex(-1); setShowCreateAccount(false); setNewAccountName(''); }}>
                            {tc('cancel')}
                          </Button>
                        </div>
                      </div>
                    )}
                    <OfxStatementAccount {...ofx} files={importFiles} index={index} accounts={accounts} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 text-sm text-gray-600 dark:text-gray-400">
          <strong>{t('selectAccount.total')}</strong> {t('selectAccount.filesCount', { count: importFiles.length })}{' '}
          {t('selectAccount.totalTransactionCount', { count: importFiles.reduce((sum, f) => sum + f.parsedData.transactionCount, 0) })}
        </div>

        <div className="flex justify-between mt-6">
          <Button variant="outline" onClick={() => setStep('upload')}>
            {t('navigation.back')}
          </Button>
          <Button
            onClick={() => {
              if (categoryMappings.length > 0) {
                setStep('mapCategories');
              } else if (securityMappings.length > 0) {
                setStep('mapSecurities');
              } else if (shouldShowMapAccounts) {
                setStep('mapAccounts');
              } else {
                setStep('review');
              }
            }}
            disabled={!allFilesHaveAccounts || !ofxSettled}
          >
            {t('navigation.next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
