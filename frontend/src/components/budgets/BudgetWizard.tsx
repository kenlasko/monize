'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { rangeAnchor } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { BudgetWizardAnalysis } from './BudgetWizardAnalysis';
import { BudgetWizardCategories } from './BudgetWizardCategories';
import { BudgetWizardStrategy } from './BudgetWizardStrategy';
import { BudgetWizardReview } from './BudgetWizardReview';
import {
  BudgetStrategy,
  BudgetType,
  BudgetProfile,
  RolloverType,
  CategoryGroup,
  GenerateBudgetResponse,
  ApplyBudgetCategoryData,
} from '@/types/budget';
import type { Account } from '@/types/account';
import { newClientId } from '@/lib/client-id';
import { wizardStartGroupField } from './utils/wizard-totals';
import {
  findBudgetBucketPreset,
  materializeBudgetBucketPreset,
  type BudgetBucketEditorRow,
} from './utils/budget-bucket-presets';
import type { WizardFloat } from './BudgetWizardFloat';
import type { BudgetDraftRef, SavedBudgetDraft } from '@/lib/budget-wizard-draft';
import { useDateFormat } from '@/hooks/useDateFormat';
import { BudgetWizardDraftBar } from './BudgetWizardDraftBar';
import { BudgetWizardStaleLines } from './BudgetWizardStaleLines';
import { useWizardDraft } from './useWizardDraft';
import {
  NOTHING_MISSING,
  dropUnchosenMissingRows,
  removeStaleLine,
  staleLines,
  stillMissingAfterAnalysis,
  type MissingReferences,
  type StaleLine,
} from './utils/wizard-draft-references';
import { WIZARD_STEPS } from './utils/wizard-steps';

export interface WizardState {
  // Step 1: Analysis
  analysisMonths: 3 | 6 | 12;
  profile: BudgetProfile;
  strategy: BudgetStrategy | null;
  analysisResult: GenerateBudgetResponse | null;
  /**
   * The person skipped the spending analysis (issue #2911): `analysisResult`
   * lists every category and account with no history, nothing is ticked, and
   * the Categories step hides the history column and the profile switch.
   */
  analysisSkipped: boolean;
  /** The day the analysis was made (YYYY-MM-DD): a resumed draft keeps its figures. */
  analyzedOn?: string | null;

  // Step 2: Categories
  selectedCategories: Map<string, ApplyBudgetCategoryData>;
  /**
   * The parents whose subcategories are folded into one line on them
   * (`wizardCategoryRows`); absent or empty when none are.
   */
  foldedCategoryIds?: ReadonlySet<string>;
  selectedTransfers: Map<string, ApplyBudgetCategoryData>;
  /** Transfer income lines, keyed by source account (issue #2141). */
  selectedIncomeTransfers: Map<string, ApplyBudgetCategoryData>;
  /**
   * The Bucket strategy's buckets, edited in memory; each row's `key` is the
   * apply request's bucket key and a line's `bucketKey`. Kept when the strategy
   * changes, and only sent while the strategy is Bucket.
   */
  buckets: BudgetBucketEditorRow[];
  /**
   * Set once the Bucket strategy has pre-applied its preset. A list the person
   * then empties ("Start from scratch") stays empty on a later analysis.
   */
  bucketsPresetApplied: boolean;

  // Step 3: Strategy / Options
  budgetName: string;
  budgetType: BudgetType;
  periodStart: string;
  currencyCode: string;
  baseIncome: number | null;
  incomeLinked: boolean;
  defaultRolloverType: RolloverType;
  alertWarnPercent: number;
  alertCriticalPercent: number;
  excludedAccountIds: string[];
  /** Transfers in from the excluded accounts count as income. */
  transfersInAsIncome: boolean;
  /** The float line; `null` (or absent) while the budget has none. */
  float?: WizardFloat | null;

  // Step 4: Review
  isSubmitting: boolean;
}

/** A draft that is being gone on with. */
export interface ResumedWizard {
  step: number;
  state: WizardState;
  draft: SavedBudgetDraft;
  missing: MissingReferences;
}

export interface BudgetWizardProps {
  onComplete: () => void;
  /** Leaves the wizard. With `autosave`, what was done is kept. */
  onCancel: () => void;
  defaultCurrency: string;
  accounts?: Account[];
  /** Keep a draft of the work (docs/specs/budget-wizard-draft.md). */
  autosave?: boolean;
  resumed?: ResumedWizard;
  /** Opens the draft another tab or device saved, in place of this wizard. */
  onOpenSaved?: () => void;
}

const STEPS = WIZARD_STEPS;

/** One history entry per step up to `last`, so Back goes through them. */
function pushSteps(last: number, wizardId: string): void {
  for (let step = 0; step <= last; step += 1) {
    window.history.pushState({ wizardStep: step, wizardId }, '');
  }
}

export function BudgetWizard({
  onComplete,
  onCancel,
  defaultCurrency,
  accounts = [],
  autosave = false,
  resumed,
  onOpenSaved,
}: BudgetWizardProps) {
  const t = useTranslations('budgets');
  const { formatDate } = useDateFormat();
  const [currentStep, setCurrentStep] = useState(resumed?.step ?? 0);
  const financialToday = useFinancialToday();
  const now = rangeAnchor({ today: financialToday });
  const defaultPeriodStart = `${financialToday.slice(0, 7)}-01`;

  const [state, setState] = useState<WizardState>(() => resumed ? dropUnchosenMissingRows(resumed.state, resumed.missing) : {
    analysisMonths: 6,
    profile: 'ON_TRACK',
    strategy: typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
      ? 'FIXED'
      : null,
    analysisResult: null,
    analysisSkipped: false,
    selectedCategories: new Map(),
    selectedTransfers: new Map(),
    selectedIncomeTransfers: new Map(),
    buckets: [],
    bucketsPresetApplied: false,
    budgetName: `${now.toLocaleString('default', { month: 'long' })} ${now.getFullYear()} Budget`,
    budgetType: 'MONTHLY',
    periodStart: defaultPeriodStart,
    currencyCode: defaultCurrency,
    baseIncome: null,
    incomeLinked: false,
    defaultRolloverType: 'NONE',
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    excludedAccountIds: [],
    transfersInAsIncome: false,
    float: null,
    isSubmitting: false,
  });

  const updateState = useCallback(
    (updates: Partial<WizardState>) => {
      setState((prev) => ({ ...prev, ...updates }));
    },
    [],
  );

  const [missing, setMissing] = useState(resumed?.missing ?? NOTHING_MISSING);
  const stale = useMemo(() => staleLines(state, missing), [state, missing]);
  const removeStale = useCallback(
    (lines: readonly StaleLine[]) =>
      setState((prev) => dropUnchosenMissingRows(lines.reduce(removeStaleLine, prev), missing)),
    [missing],
  );

  const { saver, status: draftStatus } = useWizardDraft(currentStep, state, autosave, resumed?.draft);
  const [isExiting, setIsExiting] = useState(false);

  // Raised by whatever ends a leave that is still waiting for its save.
  const leaveAttempt = useRef(0);
  /** Saves before leaving; `null` when the leave was ended or replaced meanwhile. */
  const saveToLeave = async (): Promise<boolean | null> => {
    leaveAttempt.current += 1;
    const attempt = leaveAttempt.current;
    setIsExiting(true);
    const saved = await saver.flush();
    if (attempt !== leaveAttempt.current) return null;
    setIsExiting(false);
    return saved;
  };

  const saveAndExit = async () => {
    const saved = await saveToLeave();
    if (saved === null) return;
    // Unsaved work stays on screen; the bar says why.
    if (saved) onCancel();
    else toast.error(t('wizardDraft.exitFailed'));
  };

  /** The stored draft the budget is created from; false when it could not be saved. */
  const saveBeforeCreate = async (): Promise<BudgetDraftRef | null | false> => {
    return autosave ? saver.prepareCreate() : null;
  };

  /** Leaves as asked, so nothing is sent behind the person's back. */
  const leaveWithoutSaving = () => {
    leaveAttempt.current += 1;
    saver.finish();
    onCancel();
  };

  const handleCreated = () => {
    saver.finish();
    onComplete();
  };

  // An earlier wizard's entries stay in the history after Save and exit or a
  // reload; its steps are not this one's.
  const [wizardId] = useState(newClientId);

  /** Back past the first step: the same as Save and exit, so it loses nothing either. */
  const leaveByHistory = async () => {
    if (!autosave || !draftStatus.hasWork || draftStatus.refusal) {
      onCancel();
      return;
    }
    const saved = await saveToLeave();
    if (saved === null) return;
    if (saved) {
      onCancel();
      return;
    }
    // Back where it was, with the bar offering the ways out.
    pushSteps(currentStep, wizardId);
    toast.error(t('wizardDraft.exitFailed'));
  };
  // It is new on every render, and the entries below are pushed once.
  const leaveByHistoryRef = useRef(leaveByHistory);
  useEffect(() => {
    leaveByHistoryRef.current = leaveByHistory;
  });
  const [firstStep] = useState(currentStep);

  // Sync wizard steps with browser history so the back button works
  useEffect(() => {
    // Push a new entry so the Budgets page stays in history behind us, and one
    // per step a resumed draft is already past, so Back goes through them.
    pushSteps(firstStep, wizardId);

    const handlePopState = (e: PopStateEvent) => {
      const step = e.state?.wizardStep;
      if (typeof step === 'number' && e.state.wizardId === wizardId) {
        leaveAttempt.current += 1;
        setIsExiting(false);
        setCurrentStep(step);
      } else {
        // Navigated back past the wizard — return to the Budgets page
        void leaveByHistoryRef.current();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      leaveAttempt.current += 1;
    };
  }, [firstStep, wizardId]);

  const goNext = useCallback(() => {
    setCurrentStep((prev) => {
      const next = Math.min(prev + 1, STEPS.length - 1);
      window.history.pushState({ wizardStep: next, wizardId }, '');
      return next;
    });
  }, [wizardId]);

  const goBack = useCallback(() => {
    setCurrentStep((prev) => {
      if (prev <= 0) return 0;
      window.history.back();
      return Math.max(prev - 1, 0);
    });
  }, []);

  const initCategoriesFromAnalysis = useCallback(
    (result: GenerateBudgetResponse, { skipped = false }: { skipped?: boolean } = {}) => {
      const is503020 = state.strategy === 'FIFTY_THIRTY_TWENTY';
      const isBucket = state.strategy === 'BUCKET';
      const isRollover = state.strategy === 'ROLLOVER';
      const defaultRollover: RolloverType = isRollover ? 'MONTHLY' : 'NONE';
      const categories = new Map<string, ApplyBudgetCategoryData>();
      // Without an analysis nothing is suggested, so nothing is ticked.
      for (const cat of skipped ? [] : result.categories) {
        // Skip expense categories with zero suggested amount (sporadic spending)
        if (cat.suggested <= 0 && !cat.isIncome) continue;
        categories.set(cat.categoryId, {
          categoryId: cat.categoryId,
          amount: cat.suggested,
          isIncome: cat.isIncome,
          rolloverType: defaultRollover,
          ...(is503020 && !cat.isIncome ? wizardStartGroupField(cat) : {}),
        });
      }

      const transfers = new Map<string, ApplyBudgetCategoryData>();
      for (const t of skipped ? [] : result.transfers ?? []) {
        if (t.suggested <= 0) continue;
        transfers.set(t.accountId, {
          transferAccountId: t.accountId,
          isTransfer: true,
          amount: t.suggested,
          rolloverType: defaultRollover,
          ...(is503020 ? { categoryGroup: 'SAVING' as CategoryGroup } : {}),
        });
      }

      // Bucket: pre-apply "Three buckets" once (names translated once, no line
      // assigned). A list the person already has is never replaced, and one
      // they emptied afterwards stays empty.
      const applyPreset =
        isBucket && !state.bucketsPresetApplied && state.buckets.length === 0;
      const buckets = applyPreset
        ? materializeBudgetBucketPreset(findBudgetBucketPreset('THREE'), t, newClientId)
        : state.buckets;
      if (isBucket) {
        // A re-run keeps each surviving line's bucket while that bucket exists.
        const keys = new Set(buckets.map((b) => b.key));
        const carry = (
          next: Map<string, ApplyBudgetCategoryData>,
          prev: Map<string, ApplyBudgetCategoryData>,
        ) => {
          for (const [id, entry] of next) {
            const key = prev.get(id)?.bucketKey;
            if (key !== undefined && keys.has(key) && !entry.isIncome) {
              next.set(id, { ...entry, bucketKey: key });
            }
          }
        };
        carry(categories, state.selectedCategories);
        carry(transfers, state.selectedTransfers);
      }

      // Set base income from analysis if available
      const estimatedIncome = result.estimatedMonthlyIncome > 0
        ? Math.round(result.estimatedMonthlyIncome * 100) / 100
        : null;

      // The new lines are current; only what was kept from the draft can be stale.
      setMissing(stillMissingAfterAnalysis);
      updateState({
        analysisResult: result,
        analysisSkipped: skipped,
        analyzedOn: financialToday,
        // A new analysis starts with every subcategory on its own row.
        foldedCategoryIds: new Set(),
        selectedCategories: categories,
        selectedTransfers: transfers,
        // None preselected: only the user knows which source is a reserve.
        selectedIncomeTransfers: new Map(),
        baseIncome: estimatedIncome,
        defaultRolloverType: defaultRollover,
        ...(isBucket ? { buckets, bucketsPresetApplied: true } : {}),
      });
    },
    [updateState, state.strategy, state.buckets, state.bucketsPresetApplied, state.selectedCategories, state.selectedTransfers, financialToday, t],
  );

  return (
    <div className="ui-bud-wizard">
      {/* Step indicators */}
      <nav aria-label={t('wizard.ariaLabel')} className="ui-bud-steps mb-8">
        <ol className="flex items-center justify-center gap-1 sm:gap-2">
          {STEPS.map((stepKey, index) => (
            <li key={stepKey} className="flex items-center">
              <div
                data-state={index === currentStep ? 'current' : index < currentStep ? 'done' : 'todo'}
                className={`ui-bud-step flex items-center gap-1 sm:gap-2 px-2 py-1 sm:px-3 sm:py-1.5 rounded-full text-xs sm:text-sm font-medium ${
                  index === currentStep
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-200'
                    : index < currentStep
                      ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-200'
                      : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                }`}
              >
                <span
                  className={`ui-bud-step-num flex items-center justify-center w-5 h-5 text-[10px] sm:w-6 sm:h-6 sm:text-xs rounded-full font-bold ${
                    index === currentStep
                      ? 'bg-blue-600 text-white'
                      : index < currentStep
                        ? 'bg-green-600 text-white'
                        : 'bg-gray-300 text-gray-600 dark:bg-gray-600 dark:text-gray-300'
                  }`}
                >
                  {index < currentStep ? '\u2713' : index + 1}
                </span>
                <span className="hidden sm:inline">{t(`wizard.steps.${stepKey}`)}</span>
              </div>
              {index < STEPS.length - 1 && (
                <div
                  className={`ui-bud-step-link w-4 sm:w-8 h-0.5 mx-0.5 sm:mx-1 ${
                    index < currentStep
                      ? 'bg-green-400 dark:bg-green-600'
                      : 'bg-gray-200 dark:bg-gray-600'
                  }`}
                />
              )}
            </li>
          ))}
        </ol>
      </nav>

      {autosave && (
        <BudgetWizardDraftBar
          status={draftStatus}
          isExiting={isExiting}
          onSaveAndExit={saveAndExit}
          onRetry={() => void saver.flush()}
          onOpenSaved={() => onOpenSaved?.()}
          onLeave={leaveWithoutSaving}
        />
      )}
      {resumed && state.analyzedOn && !state.analysisSkipped && (
        <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
          {t('wizardDraft.analyzedOn', { date: formatDate(state.analyzedOn) })}
        </p>
      )}
      <BudgetWizardStaleLines
        lines={stale}
        currencyCode={state.currencyCode}
        incomeLinked={state.incomeLinked}
        onRemove={removeStale}
      />

      {/* Step content */}
      {currentStep === 0 && (
        <BudgetWizardAnalysis
          state={state}
          updateState={updateState}
          onAnalysisComplete={initCategoriesFromAnalysis}
          onNext={goNext}
          // Once there is work to keep, the way out is Save and exit.
          onCancel={autosave && draftStatus.hasWork ? undefined : onCancel}
        />
      )}
      {currentStep === 1 && (
        <BudgetWizardCategories
          state={state}
          updateState={updateState}
          onNext={goNext}
          onBack={goBack}
        />
      )}
      {currentStep === 2 && (
        <BudgetWizardStrategy
          state={state}
          updateState={updateState}
          accounts={accounts}
          onNext={goNext}
          onBack={goBack}
        />
      )}
      {currentStep === 3 && (
        <BudgetWizardReview
          state={state}
          updateState={updateState}
          onComplete={handleCreated}
          saveBeforeCreate={saveBeforeCreate}
          onDraftRefused={(refusal) => saver.refuse(refusal)}
          blockedByStaleLines={stale.length > 0}
          disabled={draftStatus.refusal !== null}
          onBack={goBack}
        />
      )}
    </div>
  );
}
