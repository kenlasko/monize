'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import {
  importApi,
  CategoryMapping,
  AccountMapping,
  SecurityMapping,
  ImportResult,
  DateFormat,
  CsvColumnMappingConfig,
  remapCsvMappingByHeaders,
  CsvTransferRule,
  SavedColumnMapping,
  ParsedQifMultiAccountResponse,
  ImportCsvRequest,
  ImportOfxRequest,
  ImportQifRequest,
  autoMatchCsvColumns,
  autoMatchInvestmentColumns,
  looksLikeInvestmentCsv,
  type RememberedImportSource,
} from '@/lib/import';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { investmentsApi } from '@/lib/investments';
import { exchangeRatesApi, CurrencyInfo } from '@/lib/exchange-rates';
import { buildCategoryTree } from '@/lib/categoryUtils';
import { categoriesForHolder } from '@/lib/category-type';
import { getErrorMessage } from '@/lib/errors';
import { Account, AccountType } from '@/types/account';
import { Category } from '@/types/category';
import { Security } from '@/types/investment';
import { LookupCandidate } from '@/components/securities/SecurityLookupPicker';
import { usePreferencesStore } from '@/store/preferencesStore';
import { createLogger } from '@/lib/logger';
import {
  ImportStep,
  ImportFileType,
  MatchConfidence,
  ImportFileData,
  BulkImportResult,
  ImportDuplicateReviewFile,
  ImportFileDecisions,
  formatAccountType,
  isInvestmentBrokerageAccount,
  ACCOUNT_TYPE_OPTIONS,
  SECURITY_TYPE_OPTIONS,
  getCurrencyFromExchange,
} from '@/app/import/import-utils';
import { useQifImport } from './useQifImport';
import { useMnyImport } from '@/hooks/useMnyImport';
import {
  BinaryImportFormat,
  BinaryImportFormatId,
  KMY_FORMAT,
  MNY_FORMAT,
} from '@/lib/binary-import-format';
import {
  forgetRunningImport,
  readRunningImport,
  rememberRunningImport,
} from '@/lib/binary-import-resume';
import {
  matchFilenameToAccount,
  buildCategoryMappings,
  buildAccountMappings,
  matchAccountByName,
  buildSecurityMappings,
  findMatchingSecurityBySymbol,
  getCategoryPath,
} from '@/app/import/import-matching';
import {
  ofxDestination,
  ofxDestinationsSettled,
  ofxRequestFields,
  ofxStatementsToImport,
  rememberedAccountId,
  type OfxLeftOut,
  type OfxStatementSource,
} from '@/app/import/ofx-statement-review';
import { preferredCurrency } from '@/lib/default-currency';
import { readXmlHead, sniffXmlImportKind } from '@/lib/xml-import-sniff';
import { accountSelectOption } from '@/lib/account-utils';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import { mapWithConcurrency } from '@/lib/helpers/map-with-concurrency';

const logger = createLogger('Import');

/** Files whose duplicate check may be in flight at once. */
const DUPLICATE_CHECK_CONCURRENCY = 3;

/** What `detectFileType` makes of a file: an import type, or an `.xml` that is neither KMyMoney nor OFX. */
export type DetectedFileType = ImportFileType | 'unrecognizedXml';

/**
 * Routes a file to its importer. Everything but `.xml` is decided by extension;
 * an `.xml` is decided by what its first bytes say it is, because KMyMoney's
 * plain XML and an OFX 2.x statement share the extension
 * (`lib/xml-import-sniff.ts`). Asynchronous for that read, so every caller
 * awaits it. An `.xml` that is neither is `unrecognizedXml`, never guessed.
 */
export async function detectFileType(file: File): Promise<DetectedFileType> {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'csv') return 'csv';
  // Checked before anything reads the file: a .mny is a Jet database, and the
  // QIF fallback would hand its bytes to File.text().
  if (ext === 'mny') return 'mny';
  // A .kmy is gzip XML (or plain XML); the KMyMoney backend sniffs it.
  if (ext === 'kmy') return 'kmy';
  if (ext === 'xml') {
    // A gzip file saved as .xml routes to KMyMoney too, and the backend decides.
    switch (sniffXmlImportKind(await readXmlHead(file))) {
      case 'kmymoney':
        return 'kmy';
      case 'ofx':
        return 'ofx';
      default:
        return 'unrecognizedXml';
    }
  }
  // .qif, and Quicken for Mac's .qmtf transfer file, which is QIF under
  // another extension.
  return 'qif';
}

const DEFAULT_CSV_COLUMN_MAPPING: CsvColumnMappingConfig = {
  date: 0,
  amount: 1,
  payee: undefined,
  category: undefined,
  memo: undefined,
  referenceNumber: undefined,
  tags: undefined,
  reconciliationStatus: undefined,
  dateFormat: 'MM/DD/YYYY',
  hasHeader: true,
  delimiter: ',',
};

export function useImportWizard() {
  const t = useTranslations('import');
  const tc = useTranslations('common');
  const searchParams = useSearchParams();
  const preselectedAccountId = searchParams.get('accountId');
  const defaultCurrency = preferredCurrency(
    usePreferencesStore((s) => s.preferences?.defaultCurrency),
  );
  const rawPreferredExchanges = usePreferencesStore((s) => s.preferences?.preferredExchanges);
  const preferredExchanges = useMemo(() => rawPreferredExchanges || [], [rawPreferredExchanges]);

  const [step, setStep] = useState<ImportStep>('upload');
  // Microsoft Money imports run on their own state machine: no account
  // selection, no category mapping, but a password prompt and a polled job.
  // A KMyMoney file runs the same state machine against its own client, so the
  // wizard holds one hook per format and acts on the one `binaryFormatId` names.
  const mny = useMnyImport();
  const kmy = useMnyImport(KMY_FORMAT.client);
  const [binaryFormatId, setBinaryFormatId] =
    useState<BinaryImportFormatId>('mny');
  const binaryFormat: BinaryImportFormat =
    binaryFormatId === 'kmy' ? KMY_FORMAT : MNY_FORMAT;
  const binary = binaryFormatId === 'kmy' ? kmy : mny;
  // Destructured because the hook returns a fresh object each render while its
  // callbacks are stable; depending on `binary` itself would defeat every
  // useCallback below it.
  const {
    retryWithPassword: retryMnyWithPassword,
    start: startMny,
    options: mnyOptions,
  } = binary;
  const { upload: uploadMny, reset: resetMny, resume: resumeMny } = mny;
  const { upload: uploadKmy, reset: resetKmy, resume: resumeKmy } = kmy;
  const [mnyFileName, setMnyFileName] = useState('');
  // The base currency of a job picked up after a reload, which has no preview.
  const [resumedBaseCurrency, setResumedBaseCurrency] = useState<string | null>(
    null,
  );
  const binaryBaseCurrency =
    binary.preview?.baseCurrency ?? resumedBaseCurrency;

  // A reload mid-import (the backend-down banner does one by itself) put the
  // wizard back on its upload screen while the job ran on. The job this tab
  // was showing is remembered, and picked up again here.
  // Bumped when the user picks a file: a resume answer that lands while the
  // file is still being identified, before the binary hooks are reset, must
  // not take the wizard to an importing step the new file never reaches.
  const resumeToken = useRef(0);
  useEffect(() => {
    const saved = readRunningImport();
    // A QIF job is `useQifImport`'s to pick up.
    if (saved === null || saved.format === 'qif') return;
    const { format } = saved;
    let cancelled = false;
    const asked = resumeToken.current;
    const resume = saved.format === 'kmy' ? resumeKmy : resumeMny;
    resume(saved.jobId)
      .then((job) => {
        // Unmounted, or the user moved on (a new file, Start over) while the
        // server was asked: the answer is no longer about what is on screen.
        if (cancelled || job === undefined) return;
        if (resumeToken.current !== asked) {
          // A file was picked while the server was asked, and the answer
          // landed before that file reset the binary hooks: the hook took the
          // job and may be polling it. Start it over, so nothing polls a job
          // no screen shows, and the saved entry goes with it.
          (saved.format === 'kmy' ? resetKmy : resetMny)();
          return;
        }
        if (job === null) {
          forgetRunningImport();
          return;
        }
        setBinaryFormatId(format);
        setMnyFileName(saved.fileName);
        setResumedBaseCurrency(saved.baseCurrency);
        setStep('mnyImporting');
      })
      // Still unreachable: the entry stays for the next load to try.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [resumeMny, resumeKmy, resetMny, resetKmy]);

  // Remembered while the job runs, forgotten once it has ended: a finished or
  // failed import is not reopened the next time this tab visits the page.
  const binaryJobStatus = binary.job?.status ?? null;
  const binaryJobEnded =
    binaryJobStatus === 'completed' || binaryJobStatus === 'failed';
  const runningJobId =
    step === 'mnyImporting' && !binaryJobEnded ? (binary.job?.id ?? null) : null;
  useEffect(() => {
    if (step === 'mnyImporting' && binaryJobEnded) forgetRunningImport();
  }, [step, binaryJobEnded]);
  useEffect(() => {
    if (runningJobId === null || binaryBaseCurrency === null) return;
    rememberRunningImport({
      format: binaryFormatId,
      jobId: runningJobId,
      fileName: mnyFileName,
      baseCurrency: binaryBaseCurrency,
    });
  }, [runningJobId, binaryFormatId, mnyFileName, binaryBaseCurrency]);
  const [showMnyWipeConfirm, setShowMnyWipeConfirm] = useState(false);
  const [importFiles, setImportFiles] = useState<ImportFileData[]>([]);
  const fileContent = importFiles[0]?.fileContent || '';
  const fileName = importFiles[0]?.fileName || '';
  const parsedData = importFiles[0]?.parsedData || null;
  const selectedAccountId = importFiles[0]?.selectedAccountId || '';

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  const [categoryMappings, setCategoryMappings] = useState<CategoryMapping[]>([]);
  const [accountMappings, setAccountMappings] = useState<AccountMapping[]>([]);
  const [securityMappings, setSecurityMappings] = useState<SecurityMapping[]>([]);
  const [securities, setSecurities] = useState<Security[]>([]);
  const [dateFormat, setDateFormat] = useState<DateFormat>('MM/DD/YYYY');
  const [isLoading, setIsLoading] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [bulkImportResult, setBulkImportResult] = useState<BulkImportResult | null>(null);
  // The possible duplicates the duplicates step lists before the import
  // (docs/specs/import-duplicate-review.md section 5).
  const [duplicateReview, setDuplicateReview] = useState<ImportDuplicateReviewFile[]>([]);
  const [lookupLoadingIndex, setLookupLoadingIndex] = useState<number | null>(null);
  const [initialLookupDone, setInitialLookupDone] = useState(false);
  const [bulkLookupInProgress, setBulkLookupInProgress] = useState(false);
  const [lookupPickerRowIndex, setLookupPickerRowIndex] = useState<number | null>(null);
  const [lookupPickerQuery, setLookupPickerQuery] = useState<string>('');
  const [lookupPickerCandidates, setLookupPickerCandidates] = useState<LookupCandidate[]>([]);
  const [showCreateAccount, setShowCreateAccount] = useState(false);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState<string>('CHEQUING');
  const [newAccountCurrency, setNewAccountCurrency] = useState(defaultCurrency);
  const [isCreatingAccount, setIsCreatingAccount] = useState(false);
  const [creatingForFileIndex, setCreatingForFileIndex] = useState(-1);

  // OFX: every bank account with a remembered account, and the statements of
  // the files that are not imported (docs/specs/ofx-statement-accounts.md).
  const [rememberedSources, setRememberedSources] = useState<RememberedImportSource[]>([]);
  const [ofxLeftOut, setOfxLeftOut] = useState<OfxLeftOut>({ empty: 0, investment: 0 });

  // Multi-account QIF state
  const [multiAccountData, setMultiAccountData] = useState<ParsedQifMultiAccountResponse | null>(null);
  const [multiAccountContent, setMultiAccountContent] = useState<string>('');
  const [multiAccountFileName, setMultiAccountFileName] = useState('');
  const [multiAccountCurrency, setMultiAccountCurrency] = useState(defaultCurrency);
  const [multiAccountTypeChoices, setMultiAccountTypeChoices] = useState<Record<string, string>>({});
  // A full-file import runs on the server as a job this page follows.
  const qif = useQifImport({
    onRunning: () => setStep('qifImporting'),
    onCompleted: (result) => {
      setImportResult(result);
      setStep('complete');
      if (result.errors > 0) {
        toast.success(t('toasts.importedWithErrors', { imported: result.imported, errors: result.errors }));
      } else if (multiAccountData) {
        toast.success(t('toasts.importedMultiAccount', { imported: result.imported, accounts: multiAccountData.accounts.length }));
      }
    },
  });
  const { start: startQif, reset: resetQif } = qif;

  // CSV-specific state
  const [fileType, setFileType] = useState<ImportFileType>('qif');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvSampleRows, setCsvSampleRows] = useState<string[][]>([]);
  const [csvColumnDateFormats, setCsvColumnDateFormats] = useState<(string | null)[]>([]);
  const [csvColumnMapping, setCsvColumnMapping] = useState<CsvColumnMappingConfig>(DEFAULT_CSV_COLUMN_MAPPING);
  const [csvTransferRules, setCsvTransferRules] = useState<CsvTransferRule[]>([]);
  const [savedColumnMappings, setSavedColumnMappings] = useState<SavedColumnMapping[]>([]);
  /**
   * True once accounts, categories, securities and currencies are all in.
   *
   * The wizard matches a file's categories against the user's categories, its
   * symbols against their securities and its filename against their accounts,
   * so those lists are a PREREQUISITE for `handleFiles`, not merely data that
   * arrives eventually: run against empty lists, every match fails, and a
   * failed category match is an offer to CREATE a category the user already
   * has. A human picking a file cannot realistically get ahead of this load;
   * the Web Share Target's automatic hand-off can and does, so it waits on it.
   *
   * Stays false if the load failed: the shared files are then left in the stash
   * for a retry rather than handed to a wizard that knows nothing.
   */
  const [dataLoaded, setDataLoaded] = useState(false);
  const [dataLoadFailed, setDataLoadFailed] = useState(false);
  const [dataLoadAttempt, setDataLoadAttempt] = useState(0);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isBulkImport = importFiles.length > 1;

  // Determine the next step after account selection, based on what mappings exist
  const getStepAfterAccountSelection = (
    catMappings: CategoryMapping[],
    secMappings: SecurityMapping[],
    accMappings: AccountMapping[],
    isInvestment: boolean,
  ): ImportStep => {
    const showMapAccounts = accMappings.length > 0 && !isInvestment;
    if (catMappings.length > 0) return 'mapCategories';
    if (secMappings.length > 0) return 'mapSecurities';
    if (showMapAccounts) return 'mapAccounts';
    return 'review';
  };

  const setFileAccountId = useCallback((fileIndex: number, accountId: string, confidence: MatchConfidence = 'exact') => {
    setImportFiles(prev => {
      const moved = prev[fileIndex]?.ofx;
      return prev.map((f, i) => {
        if (i === fileIndex) {
          return {
            ...f,
            selectedAccountId: accountId,
            matchConfidence: confidence,
            // What was confirmed was confirmed of the account it had.
            ...(f.ofx ? { ofx: { ...f.ofx, confirmedCurrency: false, confirmedShared: false } } : {}),
          };
        }
        // Whether another statement shares its account may depend on this one.
        return moved && f.ofx && f.selectedAccountId === accountId && i > fileIndex
          ? { ...f, ofx: { ...f.ofx, confirmedShared: false } }
          : f;
      });
    });
  }, []);

  /** What the person says about one OFX statement and its account. */
  const updateOfxStatement = useCallback(
    (fileIndex: number, change: Partial<Pick<OfxStatementSource, 'rememberAccount' | 'confirmedCurrency' | 'confirmedShared'>>) => {
      setImportFiles(prev => prev.map((f, i) => (i === fileIndex && f.ofx ? { ...f, ofx: { ...f.ofx, ...change } } : f)));
    },
    [],
  );

  const forgetSourceAccount = useCallback(async (source: RememberedImportSource) => {
    try {
      await importApi.forgetSourceAccount(source.id);
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.forgetSourceFailed')));
      return;
    }
    setRememberedSources(prev => prev.filter((r) => r.id !== source.id));
    // Not remembered again by the import about to run, unless ticked again.
    setImportFiles(prev => prev.map((f) =>
      f.ofx?.sourceKey === source.sourceKey ? { ...f, ofx: { ...f.ofx, rememberAccount: false } } : f));
  }, [t]);

  const setSelectedAccountId = useCallback((accountId: string, confidence: MatchConfidence = 'exact') => setFileAccountId(0, accountId, confidence), [setFileAccountId]);

  const handleCreateAccount = async (fileIndex: number) => {
    if (!newAccountName.trim()) {
      toast.error(t('toasts.accountNameRequired'));
      return;
    }
    setIsCreatingAccount(true);
    try {
      const accountData = {
        name: newAccountName.trim(),
        accountType: newAccountType as AccountType,
        currencyCode: newAccountCurrency,
        openingBalance: 0,
      };

      if (newAccountType === 'INVESTMENT') {
        const pair = await accountsApi.createInvestmentPair(accountData);
        setAccounts(prev => [...prev, pair.cashAccount, pair.brokerageAccount]);
        // Investment files go to brokerage account; regular banking files go to cash account
        const isFileInvestment = importFiles[fileIndex]?.parsedData?.accountType === 'INVESTMENT';
        setFileAccountId(fileIndex, isFileInvestment ? pair.brokerageAccount.id : pair.cashAccount.id);
        toast.success(t('toasts.accountsCreatedPair', { cash: pair.cashAccount.name, brokerage: pair.brokerageAccount.name }));
      } else {
        const created = await accountsApi.create(accountData);
        setAccounts(prev => [...prev, created]);
        setFileAccountId(fileIndex, created.id);
        toast.success(t('toasts.accountCreated', { name: created.name }));
      }

      setShowCreateAccount(false);
      setCreatingForFileIndex(-1);
      setNewAccountName('');
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.createAccountFailed')));
    } finally {
      setIsCreatingAccount(false);
    }
  };

  // Load accounts, categories, securities, and saved column mappings. A file is
  // matched against them once, as it is read, so the upload step takes none
  // before `dataLoaded`; a failed load is asked for again from there.
  useEffect(() => {
    const loadData = async () => {
      try {
        const [accountsData, categoriesData, securitiesData, currenciesData, columnMappingsData] = await Promise.all([
          accountsApi.getAll(),
          categoriesApi.getAll(),
          investmentsApi.getSecurities(true),
          exchangeRatesApi.getCurrencies(),
          importApi.getColumnMappings().catch(() => [] as SavedColumnMapping[]),
        ]);
        setAccounts(accountsData);
        setCategories(categoriesData);
        setSecurities(securitiesData);
        setCurrencies(currenciesData);
        setSavedColumnMappings(columnMappingsData);
        setDataLoaded(true);
      } catch (error) {
        setDataLoadFailed(true);
        toast.error(getErrorMessage(error, t('toasts.loadDataFailed')));
      }
    };
    loadData();
  }, [dataLoadAttempt, t]);

  const retryDataLoad = useCallback(() => {
    setDataLoadFailed(false);
    setDataLoadAttempt((attempt) => attempt + 1);
  }, []);

  // Scroll to top whenever the step changes
  useEffect(() => {
    window.scrollTo(0, 0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [step]);

  // Auto-select best matching account when on selectAccount step with no selection.
  // Never for an OFX statement: it says whose account it is, so it is not guessed.
  // Applied during render, not in an effect: the selection it writes is what
  // ends the condition, so it settles in one extra render pass. Without a file
  // there is no row to write it to, and the condition would never end.
  if (step === 'selectAccount' && fileType !== 'ofx' && !selectedAccountId && accounts.length > 0 && importFiles.length > 0) {
    const qifType = parsedData?.accountType;
    const isQifInvestment = qifType === 'INVESTMENT';
    const compatibleAccounts = accounts.filter((a) => {
      if (isQifInvestment) return isInvestmentBrokerageAccount(a);
      return !isInvestmentBrokerageAccount(a);
    });

    if (compatibleAccounts.length > 0) {
      const typeMatch = qifType
        ? compatibleAccounts.find((a) => a.accountType === qifType)
        : undefined;
      if (typeMatch) {
        setSelectedAccountId(typeMatch.id, 'type');
      } else {
        setSelectedAccountId(compatibleAccounts[0].id, 'none');
      }
    }
  }

  // Re-match account mappings when entering mapAccounts step, or when the
  // accounts change while on it. Keyed on the step and the accounts list from
  // the previous render, so a mapping the user changes afterwards is left alone.
  const [accountRematchKey, setAccountRematchKey] = useState({ step, accounts });
  if (accountRematchKey.step !== step || accountRematchKey.accounts !== accounts) {
    setAccountRematchKey({ step, accounts });
    if (step === 'mapAccounts' && accountMappings.length > 0) {
      setAccountMappings(prev => prev.map(mapping => {
        if (mapping.accountId) return mapping;

        const accountId = matchAccountByName(mapping.originalName, accounts);
        if (accountId) return { originalName: mapping.originalName, accountId };
        return mapping;
      }));
    }
  }

  // Run bulk security lookup when entering mapSecurities step
  useEffect(() => {
    if (step !== 'mapSecurities' || initialLookupDone || securityMappings.length === 0) return;

    const runBulkLookup = async () => {
      setBulkLookupInProgress(true);
      setInitialLookupDone(true);

      const unmappedIndices = securityMappings
        .map((m, i) => (!m.securityId ? i : -1))
        .filter((i) => i !== -1);

      for (const index of unmappedIndices) {
        const mapping = securityMappings[index];
        const query = mapping.originalName;
        if (!query || query.length < 2) continue;

        try {
          const result = await investmentsApi.lookupSecurity(
            query,
            preferredExchanges.length > 0 ? preferredExchanges : undefined,
          );
          if (result && result.symbol.length <= 6) {
            setSecurityMappings((prev) => {
              const updated = [...prev];
              const current = updated[index];
              if (!current.createNew && !current.securityName) {
                const resolvedCurrency =
                  result.currencyCode ||
                  getCurrencyFromExchange(result.exchange) ||
                  defaultCurrency;
                updated[index] = {
                  ...current,
                  securityId: undefined,
                  createNew: result.symbol,
                  securityName: result.name,
                  securityType: result.securityType || 'STOCK',
                  exchange: result.exchange || undefined,
                  currencyCode: resolvedCurrency,
                };
              }
              return updated;
            });
          }
        } catch (error) {
          logger.error(`Bulk lookup failed for ${query}:`, error);
        }
      }

      setBulkLookupInProgress(false);
    };

    runBulkLookup();
  }, [step, initialLookupDone, securityMappings, preferredExchanges, defaultCurrency]);

  /**
   * Take a set of files and drive the wizard from them.
   *
   * Split out from the change handler so the Web Share Target's review screen
   * can hand over files the OS provided: they arrive as `File` objects with no
   * input element behind them, and everything from here on is identical to a
   * file the user picked.
   */
  const handleFiles = useCallback(async (fileArray: File[]) => {
    if (fileArray.length === 0) return;
    resumeToken.current += 1;
    setResumedBaseCurrency(null);
    // Before the file is identified, for the same reason as the token: a QIF
    // job picked up after a reload must not take the step over meanwhile.
    resetQif();

    setIsLoading(true);
    setInitialLookupDone(false);

    try {

      // Detect file types and enforce same type
      const detectedTypes = await Promise.all(fileArray.map((f) => detectFileType(f)));
      const unrecognized = fileArray.filter((_, i) => detectedTypes[i] === 'unrecognizedXml');
      if (unrecognized.length > 0) {
        toast.error(
          t('toasts.unrecognizedXml', { count: unrecognized.length, names: unrecognized.map((f) => f.name).join(', ') }),
        );
        setIsLoading(false);
        return;
      }
      const uniqueTypes = [...new Set(detectedTypes as ImportFileType[])];
      if (uniqueTypes.length > 1) {
        toast.error(t('toasts.mixedFileTypes'));
        setIsLoading(false);
        return;
      }

      const detectedFileType = uniqueTypes[0];
      setFileType(detectedFileType);
      // A new file starts the wizard's binary state over, whatever its type: a
      // refused .kmy must not leave its error on the upload step of a later
      // .mny or CSV, and a previous file's staged upload is discarded rather
      // than left to the retention sweep.
      resetMny();
      resetKmy();
      // A full-file QIF whose review was left is not what is imported now.
      setMultiAccountData(null);
      setMultiAccountContent('');
      // Nor does what a previous OFX file left out belong to this one.
      setRememberedSources([]);
      setOfxLeftOut({ empty: 0, investment: 0 });

      if (detectedFileType === 'mny' || detectedFileType === 'kmy') {
        const format = detectedFileType === 'kmy' ? KMY_FORMAT : MNY_FORMAT;
        // One file only: a Money or KMyMoney file is a whole profile, not a
        // statement.
        if (fileArray.length > 1) {
          toast.error(t(format.copy.singleFileOnly));
          setIsLoading(false);
          return;
        }
        const file = fileArray[0];
        setBinaryFormatId(format.id);
        setMnyFileName(file.name);
        // The File goes up as multipart. Nothing reads it as text.
        const upload = format.id === 'kmy' ? uploadKmy : uploadMny;
        if (await upload(file)) {
          setStep('mnyReview');
        }
        setIsLoading(false);
        return;
      }

      if (detectedFileType === 'csv') {
        // For CSV, read the first file and get headers
        const firstFile = fileArray[0];
        const content = await firstFile.text();

        const headersResponse = await importApi.parseCsvHeaders(content);
        setCsvHeaders(headersResponse.headers);
        setCsvSampleRows(headersResponse.sampleRows);
        setCsvColumnDateFormats(headersResponse.columnDateFormats);

        // Store all file contents
        const fileDataArray: ImportFileData[] = [];
        for (const file of fileArray) {
          const fileContent = file === firstFile ? content : await file.text();
          fileDataArray.push({
            fileName: file.name,
            fileContent,
            fileType: 'csv',
            parsedData: null as unknown as ImportFileData['parsedData'],
            selectedAccountId: preselectedAccountId || '',
            matchConfidence: preselectedAccountId ? 'exact' : 'none',
          });
        }
        setImportFiles(fileDataArray);
        const autoMatched = autoMatchCsvColumns(headersResponse.headers);
        // Pre-enable investment mode when the headers look like a brokerage
        // export; the toggle in the mapping step keeps the final say.
        const investmentDetected = looksLikeInvestmentCsv(headersResponse.headers);
        setCsvColumnMapping({
          ...DEFAULT_CSV_COLUMN_MAPPING,
          ...autoMatched,
          ...(investmentDetected
            ? { investmentMode: true, ...autoMatchInvestmentColumns(headersResponse.headers) }
            : {}),
        });
        setCsvTransferRules([]);
        setStep('csvColumnMapping');

        if (fileArray.length > 1) {
          toast.success(t('toasts.loadedCsvFiles', { count: fileArray.length }));
        }
      } else {
        // QIF or OFX: parse all files

        // For a single QIF file, check if it's a multi-account export
        if (detectedFileType === 'qif' && fileArray.length === 1) {
          const content = await fileArray[0].text();

          // Quick check: does this file contain multiple !Account sections or !Type:Cat?
          // Headers are matched in any case: Quicken for Mac writes !ACCOUNT and !TYPE:Cat.
          const accountMatches = content.match(/^!Account[ \t]*$/gim);
          const hasCatSection = /^!Type:Cat\s*$/im.test(content);

          if ((accountMatches && accountMatches.length > 1) || hasCatSection) {
            // Multi-account QIF detected
            const multiResult = await importApi.parseQifMultiAccount(content);

            if (multiResult.isMultiAccount) {
              setMultiAccountData(multiResult);
              setMultiAccountContent(content);
              setMultiAccountFileName(fileArray[0].name);
              setMultiAccountCurrency(defaultCurrency);
              setMultiAccountTypeChoices({});
              if (multiResult.detectedDateFormat) {
                setDateFormat(multiResult.detectedDateFormat);
              }
              // Build security mappings if the file contains investment securities
              if (multiResult.securities && multiResult.securities.length > 0) {
                const newSecMappings = buildSecurityMappings(
                  new Set(multiResult.securities),
                  securities,
                  defaultCurrency,
                );
                setSecurityMappings(newSecMappings);
              } else {
                setSecurityMappings([]);
              }
              setStep('multiAccountReview');
              setIsLoading(false);
              return;
            }
          }
        }

        const fileDataArray: ImportFileData[] = [];
        const allCats: Set<string> = new Set();
        const allTransferAccounts: Set<string> = new Set();
        const allSecs: Set<string> = new Set();
        let detectedFormat: DateFormat | null = null;
        let detectedConclusive = false;
        let remembered: RememberedImportSource[] = [];
        const leftOut: OfxLeftOut = { empty: 0, investment: 0 };

        for (const file of fileArray) {
          const content = await file.text();
          const ofx = detectedFileType === 'ofx' ? await importApi.parseOfx(content) : null;
          const parsed = ofx ?? await importApi.parseQif(content);

          // The batch's order is the first file's, unless a later file's dates prove one
          // (a file of only ambiguous dates says nothing).
          if (parsed.detectedDateFormat && (!detectedFormat || (!detectedConclusive && parsed.dateFormatConclusive))) {
            detectedFormat = parsed.detectedDateFormat;
            detectedConclusive = parsed.dateFormatConclusive === true;
          }

          parsed.categories.forEach((cat) => allCats.add(cat));
          parsed.transferAccounts.forEach((acc) => allTransferAccounts.add(acc));
          (parsed.securities || []).forEach((sec) => allSecs.add(sec));

          if (ofx) {
            remembered = ofx.rememberedSources;
            const toImport = ofxStatementsToImport(ofx);
            leftOut.empty += toImport.leftOut.empty;
            leftOut.investment += toImport.leftOut.investment;
            const several = toImport.statements.length > 1;
            for (const statement of toImport.statements) {
              const { statementIndex, institution, accountMasked, sourceKey, currencyCode } = statement;
              const source: OfxStatementSource = {
                statementIndex, institution, accountMasked, sourceKey, currencyCode,
                rememberAccount: true, confirmedCurrency: false, confirmedShared: false,
              };
              // An import started from an account keeps it for a file of one
              // statement; the others are different accounts.
              const accountId = preselectedAccountId && !several
                ? preselectedAccountId
                : rememberedAccountId(source, remembered, accounts);
              fileDataArray.push({
                fileName: !several
                  ? file.name
                  : accountMasked
                    ? t('ofxStatement.nameWithAccount', { fileName: file.name, number: statementIndex + 1, account: accountMasked })
                    : t('ofxStatement.name', { fileName: file.name, number: statementIndex + 1 }),
                fileContent: content,
                fileType: 'ofx',
                parsedData: statement,
                selectedAccountId: accountId,
                matchConfidence: accountId ? 'exact' : 'none',
                ofx: source,
              });
            }
            continue;
          }

          const isInvestmentType = parsed.accountType === 'INVESTMENT';
          const match = matchFilenameToAccount(file.name, isInvestmentType, accounts, parsed.accountType);
          const accountId = preselectedAccountId || match.id;
          const confidence: MatchConfidence = preselectedAccountId ? 'exact' : match.confidence;

          fileDataArray.push({
            fileName: file.name,
            fileContent: content,
            fileType: detectedFileType,
            parsedData: parsed,
            selectedAccountId: accountId,
            matchConfidence: confidence,
          });
        }

        if (detectedFormat) setDateFormat(detectedFormat);
        // A file's category lands on category rows: it is matched among
        // Income and Expense categories only (INV-CATEGORY-001).
        const newCatMappings = buildCategoryMappings(
          allCats,
          categoriesForHolder(categories, 'category'),
          accounts,
        );
        const newAccMappings = buildAccountMappings(allTransferAccounts, accounts, defaultCurrency);
        const newSecMappings = buildSecurityMappings(allSecs, securities, defaultCurrency);
        setImportFiles(fileDataArray);
        setRememberedSources(remembered);
        setOfxLeftOut(leftOut);
        setCategoryMappings(newCatMappings);
        setAccountMappings(newAccMappings);
        setSecurityMappings(newSecMappings);

        // Skip account selection when a single file is imported with a preselected account,
        // unless an OFX statement has something to say or ask about it.
        const destination = ofxDestination(fileDataArray, 0, remembered, accounts);
        const accountNeedsLook =
          leftOut.empty + leftOut.investment > 0 ||
          destination?.differsFromRemembered === true ||
          !ofxDestinationsSettled(fileDataArray, remembered, accounts);
        if (preselectedAccountId && fileDataArray.length === 1 && !accountNeedsLook) {
          const isInvestment = fileDataArray[0].parsedData?.accountType === 'INVESTMENT';
          setStep(getStepAfterAccountSelection(newCatMappings, newSecMappings, newAccMappings, isInvestment));
        } else {
          setStep('selectAccount');
        }

        if (fileDataArray.length > 1) {
          toast.success(t('toasts.loadedFiles', { count: fileDataArray.length }));
        }
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.parseFilesFailed')));
    } finally {
      setIsLoading(false);
    }
  }, [accounts, categories, securities, defaultCurrency, preselectedAccountId, t, uploadMny, uploadKmy, resetMny, resetKmy, resetQif]);

  /** The file input's change event, reduced to the files it carries. */
  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      await handleFiles(Array.from(files));
    },
    [handleFiles],
  );

  // CSV column mapping handlers
  const handleCsvColumnMappingChange = useCallback((mapping: CsvColumnMappingConfig) => {
    setCsvColumnMapping(mapping);
  }, []);

  const handleCsvInvestmentModeChange = useCallback((enabled: boolean) => {
    setCsvColumnMapping(prev => {
      if (enabled) {
        // The sign/type-column machinery and transfer rules are inert in
        // investment mode; clear them so a saved preset round-trips cleanly.
        return {
          ...prev,
          ...autoMatchInvestmentColumns(csvHeaders),
          investmentMode: true,
          amountTypeColumn: undefined,
          incomeValues: undefined,
          expenseValues: undefined,
          transferOutValues: undefined,
          transferInValues: undefined,
          transferAccountColumn: undefined,
          reverseSign: undefined,
        };
      }
      return {
        ...prev,
        investmentMode: false,
        actionColumn: undefined,
        securityColumn: undefined,
        quantityColumn: undefined,
        priceColumn: undefined,
        commissionColumn: undefined,
        taxColumn: undefined,
        actionKeywords: undefined,
      };
    });
    if (enabled) {
      setCsvTransferRules([]);
    }
  }, [csvHeaders]);

  const handleCsvTransferRulesChange = useCallback((rules: CsvTransferRule[]) => {
    setCsvTransferRules(rules);
  }, []);

  const handleCsvDelimiterChange = useCallback(async (delimiter: string) => {
    if (importFiles.length === 0) return;
    setIsLoading(true);
    try {
      const headersResponse = await importApi.parseCsvHeaders(importFiles[0].fileContent, delimiter);
      setCsvHeaders(headersResponse.headers);
      setCsvSampleRows(headersResponse.sampleRows);
      setCsvColumnDateFormats(headersResponse.columnDateFormats);
      setCsvColumnMapping(prev => ({ ...prev, delimiter }));
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.parseCsvDelimiterFailed')));
    } finally {
      setIsLoading(false);
    }
  }, [importFiles, t]);

  const handleCsvHasHeaderChange = useCallback(async (hasHeader: boolean) => {
    if (importFiles.length === 0) return;
    setCsvColumnMapping(prev => ({ ...prev, hasHeader }));
    // Re-fetch headers to update sample rows display
    setIsLoading(true);
    try {
      const headersResponse = await importApi.parseCsvHeaders(importFiles[0].fileContent, csvColumnMapping.delimiter);
      setCsvHeaders(headersResponse.headers);
      setCsvSampleRows(headersResponse.sampleRows);
      setCsvColumnDateFormats(headersResponse.columnDateFormats);
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.updateCsvPreviewFailed')));
    } finally {
      setIsLoading(false);
    }
  }, [importFiles, csvColumnMapping.delimiter, t]);

  const handleCsvMappingComplete = useCallback(async () => {
    if (importFiles.length === 0) return;

    setIsLoading(true);
    try {
      // Parse all CSV files using the column mapping
      const fileDataArray: ImportFileData[] = [];
      const allCats: Set<string> = new Set();
      const allTransferAccounts: Set<string> = new Set();
      const allSecs: Set<string> = new Set();
      let detectedFormat: DateFormat | null = null;

      // For bulk CSV, check if subsequent files have matching headers
      let currentMapping = csvColumnMapping;
      let currentRules = csvTransferRules;

      for (let i = 0; i < importFiles.length; i++) {
        const fileData = importFiles[i];
        let fileMapping: CsvColumnMappingConfig | null = currentMapping;
        let remapped = false;

        // For bulk CSV (file index > 0), check if headers match the first file
        if (i > 0) {
          const headersResponse = await importApi.parseCsvHeaders(fileData.fileContent, currentMapping.delimiter);
          const headersMatch = headersResponse.headers.length === csvHeaders.length &&
            headersResponse.headers.every((h, idx) => h === csvHeaders[idx]);

          if (!headersMatch) {
            // Follow the columns by name; a file whose columns cannot be matched is imported on its own.
            fileMapping = remapCsvMappingByHeaders(currentMapping, csvHeaders, headersResponse.headers);
            if (!fileMapping) {
              toast.error(t('toasts.csvHeadersDiffer', { fileName: fileData.fileName }));
              return;
            }
            remapped = true;
          }
        }

        const parsed = await importApi.parseCsv(fileData.fileContent, fileMapping, currentRules);

        if (!detectedFormat && parsed.detectedDateFormat) {
          detectedFormat = parsed.detectedDateFormat;
        }

        parsed.categories.forEach((cat) => allCats.add(cat));
        parsed.transferAccounts.forEach((acc) => allTransferAccounts.add(acc));
        (parsed.securities || []).forEach((sec) => allSecs.add(sec));

        const isFileInvestment = parsed.accountType === 'INVESTMENT';
        const match = matchFilenameToAccount(fileData.fileName, isFileInvestment, accounts, parsed.accountType);

        fileDataArray.push({
          fileName: fileData.fileName,
          fileContent: fileData.fileContent,
          fileType: 'csv',
          parsedData: parsed,
          selectedAccountId: match.id,
          matchConfidence: match.confidence,
          ...(remapped && fileMapping ? { columnMapping: fileMapping } : {}),
        });
      }

      const isInvestment = fileDataArray.some((f) => f.parsedData?.accountType === 'INVESTMENT');

      if (detectedFormat) setDateFormat(detectedFormat);
      // Matched among Income and Expense categories only (INV-CATEGORY-001).
      const newCatMappings = buildCategoryMappings(
        allCats,
        categoriesForHolder(categories, 'category'),
        accounts,
      );
      const newAccMappings = buildAccountMappings(allTransferAccounts, accounts, defaultCurrency);
      const newSecMappings = isInvestment
        ? buildSecurityMappings(allSecs, securities, defaultCurrency)
        : [];
      setImportFiles(fileDataArray);
      setCategoryMappings(newCatMappings);
      setAccountMappings(newAccMappings);
      setSecurityMappings(newSecMappings);

      // Skip account selection when a single file is imported with a
      // preselected account of a compatible type: an investment file needs a
      // brokerage account and a regular file must not target one, or the
      // backend rejects the import after every mapping step is done.
      const preselected = accounts.find((a) => a.id === preselectedAccountId);
      const preselectionMatchesMode =
        !!preselected && isInvestmentBrokerageAccount(preselected) === isInvestment;
      if (preselectedAccountId && fileDataArray.length === 1 && preselectionMatchesMode) {
        setFileAccountId(0, preselectedAccountId);
        setStep(getStepAfterAccountSelection(newCatMappings, newSecMappings, newAccMappings, isInvestment));
      } else {
        setStep('selectAccount');
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.parseCsvFilesFailed')));
    } finally {
      setIsLoading(false);
    }
  }, [importFiles, csvColumnMapping, csvTransferRules, csvHeaders, accounts, categories, securities, defaultCurrency, preselectedAccountId, setFileAccountId, t]);

  const handleSaveColumnMapping = useCallback(async (name: string) => {
    try {
      const saved = await importApi.createColumnMapping({
        name,
        columnMappings: csvColumnMapping,
        transferRules: csvTransferRules,
      });
      setSavedColumnMappings(prev => {
        const existingIndex = prev.findIndex(m => m.id === saved.id);
        if (existingIndex >= 0) {
          const updated = [...prev];
          updated[existingIndex] = saved;
          return updated;
        }
        return [...prev, saved];
      });
      toast.success(t('toasts.mappingSaved', { name }));
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.saveMappingFailed')));
    }
  }, [csvColumnMapping, csvTransferRules, t]);

  const handleLoadColumnMapping = useCallback((mapping: SavedColumnMapping) => {
    setCsvColumnMapping(mapping.columnMappings as unknown as CsvColumnMappingConfig);
    setCsvTransferRules((mapping.transferRules || []) as unknown as CsvTransferRule[]);
    toast.success(t('toasts.mappingLoaded', { name: mapping.name }));
  }, [t]);

  const handleDeleteColumnMapping = useCallback(async (id: string) => {
    try {
      await importApi.deleteColumnMapping(id);
      setSavedColumnMappings(prev => prev.filter(m => m.id !== id));
      toast.success(t('toasts.mappingDeleted'));
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.deleteMappingFailed')));
    }
  }, [t]);

  const handleAccountMappingChange = (index: number, field: keyof AccountMapping, value: string) => {
    setAccountMappings((prev) => {
      const updated = [...prev];
      if (field === 'accountId') {
        updated[index] = { ...updated[index], accountId: value || undefined, createNew: undefined, accountType: undefined, currencyCode: undefined };
      } else if (field === 'createNew') {
        updated[index] = { ...updated[index], accountId: undefined, createNew: value || undefined };
      } else if (field === 'accountType') {
        updated[index] = { ...updated[index], accountType: value || undefined };
      } else if (field === 'currencyCode') {
        updated[index] = { ...updated[index], currencyCode: value || undefined };
      }
      return updated;
    });
  };

  const handleSecurityMappingChange = (index: number, field: keyof SecurityMapping, value: string) => {
    setSecurityMappings((prev) => {
      const updated = [...prev];
      if (field === 'securityId') {
        updated[index] = { ...updated[index], securityId: value || undefined, createNew: undefined, securityName: undefined, securityType: undefined, exchange: undefined };
      } else if (field === 'createNew') {
        const matchingSecurity = findMatchingSecurityBySymbol(value, securities);
        if (matchingSecurity) {
          updated[index] = { ...updated[index], securityId: matchingSecurity.id, createNew: undefined, securityName: undefined, securityType: undefined, exchange: undefined };
          toast.success(t('toasts.foundExistingSecurity', { symbol: matchingSecurity.symbol, name: matchingSecurity.name }));
        } else {
          updated[index] = { ...updated[index], securityId: undefined, createNew: value || undefined };
        }
      } else if (field === 'securityName') {
        updated[index] = { ...updated[index], securityName: value || undefined };
      } else if (field === 'securityType') {
        updated[index] = { ...updated[index], securityType: value || undefined };
      } else if (field === 'exchange') {
        // Derive currency from the new exchange so the user sees the correct
        // default; fall back to defaultCurrency if exchange is unknown.
        const derivedCurrency = getCurrencyFromExchange(value) || defaultCurrency;
        updated[index] = { ...updated[index], exchange: value || undefined, currencyCode: derivedCurrency };
      } else if (field === 'currencyCode') {
        updated[index] = { ...updated[index], currencyCode: value || undefined };
      }
      return updated;
    });
  };

  const applyLookupResultToMapping = useCallback(
    (index: number, result: LookupCandidate) => {
      const existingSecurity = findMatchingSecurityBySymbol(result.symbol, securities);
      const resolvedCurrency =
        result.currencyCode ||
        getCurrencyFromExchange(result.exchange) ||
        defaultCurrency;
      setSecurityMappings((prev) => {
        const updated = [...prev];
        updated[index] = {
          ...updated[index],
          securityId: undefined,
          createNew: result.symbol,
          securityName: result.name,
          securityType: result.securityType || 'STOCK',
          exchange: result.exchange || undefined,
          currencyCode: resolvedCurrency,
        };
        return updated;
      });

      const details = [`Symbol: ${result.symbol}`, `Name: ${result.name}`];
      if (result.exchange) details.push(`Exchange: ${result.exchange}`);
      details.push(`Currency: ${resolvedCurrency}`);
      if (existingSecurity) {
        toast.success(t('toasts.foundInDatabase', { details: details.join(', ') }));
      } else {
        toast.success(t('toasts.found', { details: details.join(', ') }));
      }
    },
    [securities, defaultCurrency, t],
  );

  const handleSecurityLookup = async (index: number, query: string, exchange?: string) => {
    if (!query || query.length < 2) {
      toast.error(t('toasts.lookupMinChars'));
      return;
    }

    // Merge per-mapping exchange (highest priority) with user's preferred exchanges
    const exchanges = exchange
      ? [exchange, ...preferredExchanges.filter((e) => e !== exchange)]
      : preferredExchanges.length > 0
        ? preferredExchanges
        : undefined;

    setLookupLoadingIndex(index);
    try {
      const candidates = await investmentsApi.lookupSecurityCandidates(query, exchanges);
      if (candidates.length === 0) {
        toast.error(t('toasts.noSecurityFound', { query }));
      } else if (candidates.length === 1) {
        applyLookupResultToMapping(index, candidates[0]);
      } else {
        setLookupPickerRowIndex(index);
        setLookupPickerQuery(query);
        setLookupPickerCandidates(candidates);
      }
    } catch (error) {
      logger.error('Security lookup failed:', error);
      toast.error(t('toasts.lookupFailed'));
    } finally {
      setLookupLoadingIndex(null);
    }
  };

  const handleLookupPickerPick = useCallback(
    (candidate: LookupCandidate) => {
      if (lookupPickerRowIndex !== null) {
        applyLookupResultToMapping(lookupPickerRowIndex, candidate);
      }
      setLookupPickerRowIndex(null);
      setLookupPickerQuery('');
      setLookupPickerCandidates([]);
    },
    [lookupPickerRowIndex, applyLookupResultToMapping],
  );

  const handleLookupPickerCancel = useCallback(() => {
    setLookupPickerRowIndex(null);
    setLookupPickerQuery('');
    setLookupPickerCandidates([]);
  }, []);

  const handleMultiAccountAccountTypeChange = useCallback((accountName: string, accountType: string) => {
    setMultiAccountTypeChoices((prev) => ({ ...prev, [accountName]: accountType }));
  }, []);

  const startMultiAccountImport = async (importAgain: boolean) => {
    if (!multiAccountContent || !multiAccountData) return;
    const chosenAccountTypes = Object.entries(multiAccountTypeChoices)
      .filter(([, accountType]) => accountType)
      .map(([accountName, accountType]) => ({ accountName, accountType }));

    setIsLoading(true);
    try {
      const failure = await startQif(
        {
          content: multiAccountContent,
          currencyCode: multiAccountCurrency,
          dateFormat,
          securityMappings: securityMappings.length > 0 ? securityMappings : undefined,
          accountTypes: chosenAccountTypes.length > 0 ? chosenAccountTypes : undefined,
          ...(importAgain ? { importAgain } : {}),
        },
        multiAccountFileName,
      );
      if (failure?.kind === 'noAnswer') {
        toast.error(t('toasts.multiAccountStartNoAnswer'));
      } else if (failure) {
        toast.error(failure.message || t('toasts.multiAccountImportFailed'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleMultiAccountImport = () => startMultiAccountImport(false);

  /** The answer to the warning that this file was imported before. */
  const handleMultiAccountImportAgain = () => startMultiAccountImport(true);

  /** The body of one file's import, which its duplicate check takes too. */
  const importRequestFor = (
    fileData: ImportFileData,
    catMappings: CategoryMapping[],
    accMappings: AccountMapping[],
    secMappings: SecurityMapping[],
    { duplicateDecisions = [], scheduledPosts = [] }: Partial<ImportFileDecisions> = {},
  ): ImportCsvRequest | ImportOfxRequest | ImportQifRequest => {
    const decisions = {
      ...(duplicateDecisions.length > 0 ? { duplicateDecisions } : {}),
      ...(scheduledPosts.length > 0 ? { scheduledPosts } : {}),
    };
    if (fileType === 'csv') {
      return {
        content: fileData.fileContent,
        accountId: fileData.selectedAccountId,
        columnMapping: fileData.columnMapping ?? csvColumnMapping,
        transferRules: csvTransferRules,
        categoryMappings: catMappings,
        accountMappings: accMappings,
        securityMappings: secMappings.length > 0 ? secMappings : undefined,
        dateFormat,
        ...decisions,
      };
    }
    if (fileType === 'ofx') {
      return {
        content: fileData.fileContent,
        accountId: fileData.selectedAccountId,
        categoryMappings: catMappings,
        accountMappings: accMappings,
        dateFormat,
        ...(fileData.ofx ? ofxRequestFields(fileData.ofx) : {}),
        ...decisions,
      };
    }
    return {
      content: fileData.fileContent,
      accountId: fileData.selectedAccountId,
      categoryMappings: catMappings,
      accountMappings: accMappings,
      securityMappings: secMappings,
      // A QIF file is read under its own order when its dates prove one, else under the batch's.
      dateFormat:
        fileData.parsedData?.dateFormatConclusive === true ? fileData.parsedData.detectedDateFormat : dateFormat,
      ...decisions,
    };
  };

  /**
   * Ask the server which rows of each file look like transactions already in
   * its account, and which look like a scheduled transaction still due. An
   * investment file is not compared. A failed check throws:
   * the import must not run as if there were none.
   */
  const findDuplicateReview = async (): Promise<ImportDuplicateReviewFile[]> => {
    // The files are checked a few at a time rather than one after another;
    // each request carries a whole file, so the fan-out stays bounded.
    const checked = await mapWithConcurrency(
      [...importFiles.entries()],
      DUPLICATE_CHECK_CONCURRENCY,
      async ([fileIndex, fileData]): Promise<ImportDuplicateReviewFile | null> => {
        if (fileData.parsedData?.accountType === 'INVESTMENT') return null;
        const body = importRequestFor(fileData, categoryMappings, accountMappings, securityMappings);
        const answer =
          fileType === 'csv'
            ? await importApi.findCsvDuplicates(body as ImportCsvRequest)
            : fileType === 'ofx'
              ? await importApi.findOfxDuplicates(body as ImportOfxRequest)
              : await importApi.findQifDuplicates(body as ImportQifRequest);
        const { rows, scheduledMatches, scheduledBlocked } = answer;
        if (rows.length + scheduledMatches.length + scheduledBlocked.length === 0) return null;
        return {
          fileIndex,
          fileName: fileData.fileName,
          accountName: accounts.find((a) => a.id === fileData.selectedAccountId)?.name ?? '',
          otherAccountIds: importFiles.filter((other) => other !== fileData).map((other) => other.selectedAccountId),
          currencyCode: answer.currencyCode,
          rows,
          scheduledMatches,
          scheduledBlocked,
        };
      },
    );
    return checked.filter((file): file is ImportDuplicateReviewFile => file !== null);
  };

  /**
   * The review step's Import: list the possible duplicates and the rows that
   * look like a scheduled transaction first, and import at once only when there
   * are none (docs/specs/import-duplicate-review.md section 5,
   * docs/specs/import-scheduled-match.md section 5).
   */
  const handleImport = async () => {
    if (importFiles.length === 0) return;

    const allFilesValid = importFiles.every((f) => f.selectedAccountId);
    if (!allFilesValid) {
      toast.error(t('toasts.selectAccountForAllFiles'));
      return;
    }

    setIsLoading(true);
    let review: ImportDuplicateReviewFile[];
    try {
      review = await findDuplicateReview();
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.duplicateCheckFailed')));
      setIsLoading(false);
      return;
    }
    setIsLoading(false);
    if (review.length > 0) {
      setDuplicateReview(review);
      setStep('duplicates');
      return;
    }
    await runImport(new Map());
  };

  /** The duplicates step's Import: the decisions go with each file. */
  const handleImportWithDuplicates = (decisions: ReadonlyMap<number, ImportFileDecisions>) =>
    runImport(decisions);

  const runImport = async (decisionsByFile: ReadonlyMap<number, ImportFileDecisions>) => {
    setIsLoading(true);
    try {
      const importFn = (
        fileData: ImportFileData,
        catMappings: CategoryMapping[],
        accMappings: AccountMapping[],
        secMappings: SecurityMapping[],
      ) => {
        const body = importRequestFor(
          fileData,
          catMappings,
          accMappings,
          secMappings,
          decisionsByFile.get(importFiles.indexOf(fileData)),
        );
        if (fileType === 'csv') return importApi.importCsv(body as ImportCsvRequest);
        if (fileType === 'ofx') return importApi.importOfx(body as ImportOfxRequest);
        return importApi.importQif(body as ImportQifRequest);
      };

      if (isBulkImport) {
        const fileResults: BulkImportResult['fileResults'] = [];
        let totalCategoriesNotFitting = 0;
        let totalIncomeCategoriesNotFitting = 0;
        let totalNeutralTaxLines = 0;
        let totalOptionEventsWithAmount = 0;
        let totalScheduledPosted = 0;
        let totalImported = 0;
        let totalSkipped = 0;
        let totalErrors = 0;
        let categoriesCreated = 0;
        let accountsCreated = 0;
        let payeesCreated = 0;
        let securitiesCreated = 0;

        let currentCatMappings = [...categoryMappings];
        let currentAccMappings = [...accountMappings];
        let currentSecMappings = [...securityMappings];

        for (const fileData of importFiles) {
          try {
            const result = await importFn(fileData, currentCatMappings, currentAccMappings, currentSecMappings);

            const targetAccount = accounts.find((a) => a.id === fileData.selectedAccountId);
            fileResults.push({
              fileName: fileData.fileName,
              accountName: targetAccount?.name || 'Unknown',
              imported: result.imported,
              skipped: result.skipped,
              skippedRows: result.skippedRows,
              errors: result.errors,
              errorMessages: result.errorMessages,
              warnings: result.warnings,
              mergedTransfersDeleted: result.mergedTransfersDeleted,
              loanAccountsNeedingSetup: result.loanAccountsNeedingSetup,
              categoriesNotFitting: result.categoriesNotFitting,
              incomeCategoriesNotFitting: result.incomeCategoriesNotFitting,
              neutralTaxLines: result.neutralTaxLines,
              optionEventsWithAmount: result.optionEventsWithAmount,
              scheduledPosted: result.scheduledPosted,
            });

            totalCategoriesNotFitting += result.categoriesNotFitting ?? 0;
            totalIncomeCategoriesNotFitting += result.incomeCategoriesNotFitting ?? 0;
            totalNeutralTaxLines += result.neutralTaxLines ?? 0;
            totalOptionEventsWithAmount += result.optionEventsWithAmount ?? 0;
            totalScheduledPosted += result.scheduledPosted ?? 0;
            totalImported += result.imported - (result.mergedTransfersDeleted ?? 0);
            totalSkipped += result.skipped;
            totalErrors += result.errors;
            categoriesCreated += result.categoriesCreated;
            accountsCreated += result.accountsCreated;
            payeesCreated += result.payeesCreated;
            securitiesCreated += result.securitiesCreated;

            if (result.createdMappings) {
              const { categories: cats, accounts: accts, loans, securities: secs } = result.createdMappings;

              if (Object.keys(cats).length > 0 || Object.keys(loans).length > 0) {
                currentCatMappings = currentCatMappings.map((m) => {
                  if (m.createNew && cats[m.originalName]) {
                    return { originalName: m.originalName, categoryId: cats[m.originalName] };
                  }
                  if (m.createNewLoan && loans[m.originalName]) {
                    return { originalName: m.originalName, isLoanCategory: true, loanAccountId: loans[m.originalName] };
                  }
                  return m;
                });
              }

              if (Object.keys(accts).length > 0) {
                currentAccMappings = currentAccMappings.map((m) => {
                  if (m.createNew && accts[m.originalName]) {
                    return { originalName: m.originalName, accountId: accts[m.originalName] };
                  }
                  return m;
                });
              }

              if (Object.keys(secs).length > 0) {
                currentSecMappings = currentSecMappings.map((m) => {
                  if (m.createNew && secs[m.originalName]) {
                    return { originalName: m.originalName, securityId: secs[m.originalName] };
                  }
                  return m;
                });
              }
            }
          } catch (error) {
            const targetAccount = accounts.find((a) => a.id === fileData.selectedAccountId);
            fileResults.push({
              fileName: fileData.fileName,
              accountName: targetAccount?.name || 'Unknown',
              imported: 0, skipped: 0, errors: 1,
              errorMessages: [getErrorMessage(error, t('toasts.importFailed'))],
            });
            totalErrors += 1;
          }
        }

        // Aggregate loan accounts needing setup across all file results
        const seenLoanIds = new Set<string>();
        const allLoanAccountsNeedingSetup: Array<{ accountId: string; accountName: string; accountType: string }> = [];
        for (const fr of fileResults) {
          if (fr.loanAccountsNeedingSetup) {
            for (const la of fr.loanAccountsNeedingSetup) {
              if (!seenLoanIds.has(la.accountId)) {
                seenLoanIds.add(la.accountId);
                allLoanAccountsNeedingSetup.push(la);
              }
            }
          }
        }

        setBulkImportResult({
          totalImported, totalSkipped, totalErrors, categoriesCreated, accountsCreated, payeesCreated, securitiesCreated, fileResults,
          ...(totalCategoriesNotFitting > 0 ? { categoriesNotFitting: totalCategoriesNotFitting } : {}),
          ...(totalIncomeCategoriesNotFitting > 0
            ? { incomeCategoriesNotFitting: totalIncomeCategoriesNotFitting }
            : {}),
          ...(totalNeutralTaxLines > 0 ? { neutralTaxLines: totalNeutralTaxLines } : {}),
          ...(totalOptionEventsWithAmount > 0
            ? { optionEventsWithAmount: totalOptionEventsWithAmount }
            : {}),
          ...(totalScheduledPosted > 0 ? { scheduledPosted: totalScheduledPosted } : {}),
          loanAccountsNeedingSetup: allLoanAccountsNeedingSetup.length > 0 ? allLoanAccountsNeedingSetup : undefined,
        });
        setStep('complete');

        const imported = totalImported + totalScheduledPosted;
        if (totalErrors === 0) {
          toast.success(t('toasts.importedFromFiles', { imported, files: importFiles.length }));
        } else {
          toast.success(t('toasts.importedWithErrors', { imported, errors: totalErrors }));
        }
      } else {
        const result = await importFn(importFiles[0], categoryMappings, accountMappings, securityMappings);

        setImportResult(result);
        setStep('complete');

        // A row that posted its scheduled transaction came in from the file too.
        const imported = result.imported + (result.scheduledPosted ?? 0);
        if (result.errors === 0) {
          toast.success(t('toasts.imported', { imported }));
        } else {
          toast.success(t('toasts.importedWithErrors', { imported, errors: result.errors }));
        }
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t('toasts.importFailed')));
      // The possible duplicates or the scheduled transactions changed since they
      // were listed and nothing was written: back to the review, whose Import
      // lists them again.
      if (isAxiosError(error) && error.response?.status === 409) setStep('review');
    } finally {
      setIsLoading(false);
    }
  };

  // A file's category lands on ordinary rows and split category lines (a
  // transfer names its account instead), so a mapping offers Income and
  // Expense only; a Transfer category would be left off every row it reached
  // (INV-CATEGORY-001).
  const categoryOptions = useMemo(() => {
    const options = [{ value: '', label: 'Skip (no category)' }];
    const tree = buildCategoryTree(categoriesForHolder(categories, 'category'));
    tree.forEach(({ category }) => {
      options.push({ value: category.id, label: getCategoryPath(category, categories) });
    });
    return withCategoryIcons(options, categories);
  }, [categories]);

  // Every category, not only the top-level ones: a QIF path three or four
  // levels deep is suggested under its deepest existing level. Income and
  // Expense only: a child takes its parent's type, and a file's category goes
  // on category rows (INV-CATEGORY-001).
  const parentCategoryOptions = useMemo(() => {
    const options = [{ value: '', label: t('mapCategories.noParent') }];
    buildCategoryTree(categoriesForHolder(categories, 'category')).forEach(({ category }) => {
      options.push({ value: category.id, label: getCategoryPath(category, categories) });
    });
    return withCategoryIcons(options, categories);
  }, [categories, t]);

  const getAccountOptions = () => {
    const transferableAccounts = accounts.filter(
      (a) => a.accountType !== 'LOAN' && a.accountType !== 'MORTGAGE' && !isInvestmentBrokerageAccount(a)
    );
    return [
      { value: '', label: 'Skip (no transfer)' },
      ...transferableAccounts
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((a) => accountSelectOption(a, `${a.name} (${formatAccountType(a.accountType, tc)})`)),
    ];
  };

  const accountTypeOptions = useMemo(
    () => ACCOUNT_TYPE_OPTIONS.map((option) => ({
      ...option,
      label: tc(`accountTypes.${option.value}` as Parameters<typeof tc>[0]),
    })),
    [tc],
  );

  const isInvestmentImport = parsedData?.accountType === 'INVESTMENT' ||
    (isBulkImport && importFiles.some((f) => f.parsedData?.accountType === 'INVESTMENT'));
  const shouldShowMapAccounts = accountMappings.length > 0 && !isInvestmentImport;

  const currencyOptions = useMemo(() => {
    const sorted = [...currencies].sort((a, b) => {
      if (a.code === defaultCurrency) return -1;
      if (b.code === defaultCurrency) return 1;
      return a.code.localeCompare(b.code);
    });
    return sorted.map((c) => ({ value: c.code, label: `${c.code} - ${c.name}` }));
  }, [currencies, defaultCurrency]);

  const getSecurityOptions = () => [
    { value: '', label: 'Skip (no security)' },
    ...securities.map((s) => ({ value: s.id, label: `${s.symbol} - ${s.name}` })),
  ];

  const preselectedAccount = accounts.find((a) => a.id === preselectedAccountId);

  const handleImportMore = () => {
    setStep('upload');
    setImportFiles([]);
    setRememberedSources([]);
    setOfxLeftOut({ empty: 0, investment: 0 });
    setImportResult(null);
    setBulkImportResult(null);
    setDuplicateReview([]);
    setCategoryMappings([]);
    setAccountMappings([]);
    setSecurityMappings([]);
    setInitialLookupDone(false);
    setLookupPickerRowIndex(null);
    setLookupPickerQuery('');
    setLookupPickerCandidates([]);
    setFileType('qif');
    setMultiAccountData(null);
    setMultiAccountContent('');
    setMultiAccountFileName('');
    resetQif();
    setMultiAccountCurrency(defaultCurrency);
    setMultiAccountTypeChoices({});
    setCsvHeaders([]);
    setCsvSampleRows([]);
    setCsvColumnDateFormats([]);
    setCsvColumnMapping(DEFAULT_CSV_COLUMN_MAPPING);
    setCsvTransferRules([]);
  };

  /** Retries the upload with the password the dialog collected. */
  const handleMnyPasswordSubmit = useCallback(
    async (password: string) => {
      setIsLoading(true);
      if (await retryMnyWithPassword(password)) {
        setStep('mnyReview');
      }
      setIsLoading(false);
    },
    [retryMnyWithPassword],
  );

  const handleMnyStart = useCallback(
    async (wipePassword?: string) => {
      // Move to the progress step first: the job is already running server-side
      // and the wizard's job is to show it.
      if (await startMny(wipePassword)) {
        setStep('mnyImporting');
      }
    },
    [startMny],
  );

  /**
   * The review step's Import button. Ticking "start fresh" only arms the
   * confirmation: the wipe runs the same delete-my-data operation as Settings
   * and needs the typed keyword plus the account password, so an import that
   * would delete existing data can never begin from one click.
   */
  const handleMnyImportClick = useCallback(() => {
    if (mnyOptions.wipeExistingData) {
      setShowMnyWipeConfirm(true);
      return;
    }
    void handleMnyStart();
  }, [mnyOptions.wipeExistingData, handleMnyStart]);

  const handleMnyWipeConfirm = useCallback(
    async (password: string) => {
      setShowMnyWipeConfirm(false);
      await handleMnyStart(password || undefined);
    },
    [handleMnyStart],
  );

  const handleMnyDone = useCallback(() => {
    resetMny();
    resetKmy();
    setMnyFileName('');
    setResumedBaseCurrency(null);
    setShowMnyWipeConfirm(false);
    setImportFiles([]);
    setStep('upload');
  }, [resetMny, resetKmy]);

  return {
    step, setStep,
    importFiles, isBulkImport, fileName, parsedData, selectedAccountId, setSelectedAccountId, setFileAccountId, fileContent,
    accounts, categories, securities,
    categoryMappings, setCategoryMappings, accountMappings, securityMappings,
    handleAccountMappingChange, handleSecurityMappingChange, handleSecurityLookup,
    isLoading, dataLoaded, dataLoadFailed, retryDataLoad, importResult, bulkImportResult, handleImport, handleFileSelect, handleFiles, handleImportMore,
    duplicateReview, handleImportWithDuplicates,
    // OFX statements and their accounts
    rememberedSources, ofxLeftOut, updateOfxStatement, forgetSourceAccount,
    lookupLoadingIndex, bulkLookupInProgress,
    lookupPickerQuery, lookupPickerCandidates, handleLookupPickerPick, handleLookupPickerCancel,
    showCreateAccount, setShowCreateAccount, creatingForFileIndex, setCreatingForFileIndex,
    newAccountName, setNewAccountName, newAccountType, setNewAccountType, newAccountCurrency, setNewAccountCurrency,
    isCreatingAccount, handleCreateAccount,
    categoryOptions, parentCategoryOptions, getAccountOptions,
    accountTypeOptions, currencyOptions, getSecurityOptions, securityTypeOptions: SECURITY_TYPE_OPTIONS,
    shouldShowMapAccounts, preselectedAccount,
    scrollContainerRef, dateFormat, setDateFormat, defaultCurrency,
    // Multi-account QIF
    multiAccountData, multiAccountCurrency, setMultiAccountCurrency, handleMultiAccountImport,
    multiAccountTypeChoices, handleMultiAccountAccountTypeChange,
    qif, handleMultiAccountImportAgain,
    // Also true for an import picked up after a reload, whose file is gone.
    isMultiAccountImport: multiAccountData !== null || qif.job !== null,
    // CSV-specific exports
    fileType,
    csvHeaders, csvSampleRows, csvColumnDateFormats,
    csvColumnMapping, handleCsvColumnMappingChange,
    handleCsvInvestmentModeChange,
    csvTransferRules, handleCsvTransferRulesChange,
    savedColumnMappings,
    handleCsvMappingComplete,
    handleCsvDelimiterChange,
    handleCsvHasHeaderChange,
    handleSaveColumnMapping,
    handleLoadColumnMapping,
    handleDeleteColumnMapping,
    // Microsoft Money (.mny) and KMyMoney (.kmy, .xml): `binary` is the hook of
    // the file in the wizard, `binaryFormat` its descriptor; `mny` and `kmy`
    // are each format's own hook.
    mny, kmy, binary, binaryFormat, binaryBaseCurrency, mnyFileName, handleMnyPasswordSubmit, handleMnyStart, handleMnyDone,
    showMnyWipeConfirm, handleMnyImportClick, handleMnyWipeConfirm,
    cancelMnyWipeConfirm: () => setShowMnyWipeConfirm(false),
  };
}
