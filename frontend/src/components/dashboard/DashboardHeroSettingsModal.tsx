'use client';

import { type ReactNode, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useAccountPick } from '@/hooks/useAccountPick';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useHeroMaskStore } from '@/store/heroMaskStore';
import { userSettingsApi } from '@/lib/user-settings';
import { getErrorMessage } from '@/lib/errors';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  SEGMENTED_GROUP_CLASS,
  SEGMENTED_TOOLBAR_GROUP_CLASS,
  segmentClass,
  toolbarSegmentClass,
} from '@/components/ui/segmented-control';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { PORTFOLIO_CHART_RANGES } from '@/components/investments/portfolio-range-window';
import type { Account } from '@/types/account';
import {
  DASHBOARD_HERO_DEFAULT,
  DASHBOARD_HERO_PORTFOLIO_METRICS,
  DASHBOARD_HERO_SET_CHOICES,
  DASHBOARD_HERO_WIDGET_ID,
  DashboardHeroConfig,
  NET_WORTH_RANGES,
  heroAccountChoice,
  heroAccountSettings,
  resolveDashboardHeroConfig,
} from './widget-config';

const NO_ACCOUNTS: Account[] = [];

interface DashboardHeroSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The accounts the hero's portfolio set can cover. */
  investmentAccounts?: Account[];
}

/** One labelled setting: the label above on a phone, beside it wider. */
function HeroRow({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span id={id} className="text-sm text-gray-700 dark:text-gray-300 sm:w-28 sm:flex-shrink-0">
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * A switch with its label beside it, and what it does under that: a bare switch
 * says nothing about what it turns on.
 */
function HeroSwitch({
  checked,
  onChange,
  label,
  description,
  descriptionId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  descriptionId?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      {/* A tap on the text flips the switch too (the label activates it). */}
      <label className="flex cursor-pointer items-center gap-3">
        <ToggleSwitch
          checked={checked}
          onChange={onChange}
          label={label}
          describedBy={description ? descriptionId : undefined}
        />
        <span className="text-sm text-gray-700 dark:text-gray-300">{label}</span>
      </label>
      {description && (
        <p id={descriptionId} className="pl-12 text-xs text-gray-500 dark:text-gray-400">
          {description}
        </p>
      )}
    </div>
  );
}

/**
 * One set's settings. On Auto both sets' rows are shown, so each group carries
 * the set's name and its own rule, and a reader can tell which chart a range
 * belongs to; with one set chosen its rows stand alone.
 */
function HeroSetGroup({
  id,
  title,
  labelled,
  children,
}: {
  id: string;
  title: string;
  labelled: boolean;
  children: ReactNode;
}) {
  if (!labelled) return <>{children}</>;
  return (
    <div
      role="group"
      aria-labelledby={id}
      data-testid={id}
      className="flex flex-col gap-3 border-l-2 border-gray-200 pl-3 dark:border-gray-700"
    >
      <h3 id={id} className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {title}
      </h3>
      {children}
    </div>
  );
}

/**
 * The dashboard hero's settings. The hero is not in the layout (DASH-10), so
 * it is set here, from edit mode's Hero settings, and saved on its own: only
 * `dashboardWidgetConfig['dashboard-hero']` is sent, which the server merges
 * into the stored map by widget id, and `dashboardWidgets` is never sent.
 */
export function DashboardHeroSettingsModal({
  isOpen,
  onClose,
  investmentAccounts = NO_ACCOUNTS,
}: DashboardHeroSettingsModalProps) {
  const t = useTranslations('dashboard');
  const tc = useTranslations('common');
  const storedHero = usePreferencesStore(
    (s) => s.preferences?.dashboardWidgetConfig?.[DASHBOARD_HERO_WIDGET_ID],
  );
  const [hero, setHero] = useState<DashboardHeroConfig>(DASHBOARD_HERO_DEFAULT);
  const accountChoice = useMemo(() => heroAccountChoice(hero), [hero]);
  const accountPick = useAccountPick({
    accounts: investmentAccounts,
    choice: accountChoice,
    onChange: (choice) => setHero((prev) => ({ ...prev, ...heroAccountSettings(choice) })),
    mode: 'portfolio',
  });
  // Masking the headline is this browser's, kept apart from the hero's account
  // settings: staged here, written to the browser store on Save.
  const storedMask = useHeroMaskStore((s) => s.maskHeadline);
  const [maskHeadline, setMaskHeadline] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Re-seed each time the dialog opens ("info from previous render" pattern),
  // keeping only the settings the hero has, so a stale key never rides along.
  const [prevOpen, setPrevOpen] = useState(false);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setHero(resolveDashboardHeroConfig(storedHero));
      setMaskHeadline(storedMask);
    }
  }

  const handleSave = async () => {
    setIsSaving(true);
    try {
      // The hero's slice alone; the server merges by widget id.
      const saved = await userSettingsApi.updatePreferences({
        dashboardWidgetConfig: { [DASHBOARD_HERO_WIDGET_ID]: { ...hero } },
      });
      // This browser's alone, never sent; kept once the save went through, so a
      // failed Save changes nothing.
      useHeroMaskStore.getState().setMaskHeadline(maskHeadline);
      // Only the hero's slice, into the map as it is now: edit mode's Done or
      // a widget's own save may have stored a newer map while this answered.
      const store = usePreferencesStore.getState();
      const mapNow = store.preferences?.dashboardWidgetConfig ?? {};
      const slice = saved.dashboardWidgetConfig?.[DASHBOARD_HERO_WIDGET_ID];
      if (slice !== undefined) {
        store.updatePreferences({
          dashboardWidgetConfig: { ...mapNow, [DASHBOARD_HERO_WIDGET_ID]: slice },
        });
      }
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, t('customize.toasts.saveFailed')));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      // Not closed mid-save (Escape, the backdrop, Back): edit mode's Done
      // sits under this dialog, and run before the answer lands it would
      // store the settings map without the hero's new slice.
      onBeforeClose={() => !isSaving}
      maxWidth="4xl"
      className="p-6"
      pushHistory
      title={t('customize.hero.title')}
      description={t('customize.hero.description')}
    >
      <div data-testid="hero-settings" className="flex flex-col gap-3">
        <HeroSwitch
          checked={hero.enabled}
          onChange={(enabled) => setHero((prev) => ({ ...prev, enabled }))}
          label={t('customize.hero.show')}
        />
        {hero.enabled && (
          <>
            <HeroSwitch
              checked={maskHeadline}
              onChange={setMaskHeadline}
              label={t('customize.hero.maskHeadline')}
              description={t('customize.hero.maskHeadlineScope')}
              descriptionId="customize-hero-mask-scope"
            />
            <HeroRow label={t('customize.hero.set')} id="customize-hero-set">
              <div className={SEGMENTED_TOOLBAR_GROUP_CLASS} role="group" aria-labelledby="customize-hero-set">
                {DASHBOARD_HERO_SET_CHOICES.map((set) => (
                  <button
                    key={set}
                    type="button"
                    aria-pressed={hero.set === set}
                    onClick={() => setHero((prev) => ({ ...prev, set }))}
                    className={toolbarSegmentClass(hero.set === set)}
                  >
                    {t(`customize.hero.sets.${set}`)}
                  </button>
                ))}
              </div>
            </HeroRow>
            {hero.set !== 'portfolio' && (
              <HeroSetGroup
                id="customize-hero-group-netWorth"
                title={t('customize.hero.sets.netWorth')}
                labelled={hero.set === 'auto'}
              >
                <HeroRow label={t('customize.hero.range')} id="customize-hero-range">
                  <div className={SEGMENTED_GROUP_CLASS} role="group" aria-labelledby="customize-hero-range">
                    {NET_WORTH_RANGES.map((range) => (
                      <button
                        key={range}
                        type="button"
                        aria-pressed={hero.range === range}
                        onClick={() => setHero((prev) => ({ ...prev, range }))}
                        className={segmentClass(hero.range === range)}
                      >
                        {t(`widgets.rangeLabels.${range}` as Parameters<typeof t>[0])}
                      </button>
                    ))}
                  </div>
                </HeroRow>
              </HeroSetGroup>
            )}
            {hero.set !== 'netWorth' && (
              <HeroSetGroup
                id="customize-hero-group-portfolio"
                title={t('customize.hero.sets.portfolio')}
                labelled={hero.set === 'auto'}
              >
                <HeroRow label={t('widgets.accounts')} id="customize-hero-accounts">
                  <ReportAccountMultiSelect pick={accountPick} className="w-full sm:w-72" />
                </HeroRow>
                <HeroRow label={t('widgets.timeframe')} id="customize-hero-portfolio-range">
                  <div role="group" aria-labelledby="customize-hero-portfolio-range">
                    <DateRangeSelector
                      ranges={PORTFOLIO_CHART_RANGES}
                      labels={Object.fromEntries(
                        PORTFOLIO_CHART_RANGES.map((r) => [r, t(`widgets.rangeLabels.${r}` as Parameters<typeof t>[0])]),
                      )}
                      value={hero.portfolioRange}
                      onChange={(r) =>
                        setHero((prev) => ({ ...prev, portfolioRange: r as DashboardHeroConfig['portfolioRange'] }))
                      }
                      size="sm"
                    />
                  </div>
                </HeroRow>
                <HeroRow label={t('customize.hero.metric')} id="customize-hero-metric">
                  <div className={`${SEGMENTED_GROUP_CLASS} flex-wrap`} role="group" aria-labelledby="customize-hero-metric">
                    {DASHBOARD_HERO_PORTFOLIO_METRICS.map((metric) => (
                      <button
                        key={metric}
                        type="button"
                        aria-pressed={hero.portfolioMetric === metric}
                        onClick={() => setHero((prev) => ({ ...prev, portfolioMetric: metric }))}
                        className={segmentClass(hero.portfolioMetric === metric)}
                      >
                        {t(`customize.hero.metrics.${metric}`)}
                      </button>
                    ))}
                  </div>
                </HeroRow>
              </HeroSetGroup>
            )}
          </>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          onClick={() => {
            setHero(DASHBOARD_HERO_DEFAULT);
            setMaskHeadline(false);
          }}
          disabled={isSaving}
        >
          {t('customize.reset')}
        </Button>
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={onClose} disabled={isSaving}>
            {tc('cancel')}
          </Button>
          <Button onClick={handleSave} isLoading={isSaving}>
            {tc('save')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
