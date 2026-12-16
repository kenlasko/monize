'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { RetirementPlanAmount } from '@/components/taxes/RetirementPlanAmount';
import { RetirementPlanMissingRates } from '@/components/taxes/RetirementPlanMissingRates';
import { RetirementPlanProjectedAmount } from '@/components/taxes/RetirementPlanProjectedAmount';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { kindRegisterHref } from '@/lib/retirement-plan-register';
import type { RetirementPlan, RetirementPlanKind, RetirementPlanKindSummary, RetirementPlanSummary } from '@/types/retirement-plan';
import type { TaxForm } from '@/types/tax-form';

interface RetirementPlanKindRowsProps {
  plan: RetirementPlan;
  summary: RetirementPlanSummary;
  taxForms: TaxForm[];
  /** The brokerage accounts, which the register has no rows for. */
  brokerageIds: ReadonlySet<string>;
  onEditPlan: () => void;
}

/** The plan's tax line for a kind, resolved from the kind and the tax forms. */
function TaxLine({ kind, taxForms }: { kind: RetirementPlanKind | undefined; taxForms: TaxForm[] }) {
  const t = useTranslations('taxes.retirement');
  const form = kind?.taxFormId ? taxForms.find((f) => f.id === kind.taxFormId) : undefined;
  const line = kind?.taxFormLineId ? form?.lines.find((l) => l.id === kind.taxFormLineId) : undefined;
  if (!kind || (!kind.taxTreatment && !kind.taxFormId && !kind.taxFormCopy)) {
    return <span>{t('kinds.noTaxLine')}</span>;
  }
  return (
    <span className="flex flex-wrap gap-x-3">
      {kind.taxTreatment && <span>{t(`kinds.treatment.${kind.taxTreatment}`)}</span>}
      {kind.taxFormId && <span>{form ? form.name : t('kinds.unknownForm')}</span>}
      {line && <span>{line.lineNumber ? t('kinds.lineNumbered', { line: line.lineNumber, name: line.name }) : line.name}</span>}
      {kind.taxFormCopy && <span>{t('kinds.copy', { copy: kind.taxFormCopy })}</span>}
    </span>
  );
}

function KindRow({
  kind,
  plan,
  summary,
  taxForms,
  brokerageIds,
  onEditPlan,
}: { kind: RetirementPlanKindSummary } & RetirementPlanKindRowsProps) {
  const t = useTranslations('taxes.retirement');
  const stored = plan.kinds.find((k) => k.id === kind.kindId);
  const limit = kind.limitId ? summary.limits.find((l) => l.limitId === kind.limitId) : undefined;
  const href = stored && kind.tracked ? kindRegisterHref(plan, summary.window, stored, brokerageIds) : null;
  const projected = summary.projection?.kinds.find((k) => k.kindId === kind.kindId);

  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid="kind-row">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-medium text-gray-900 dark:text-gray-100">{kind.name}</span>
        {kind.tracked ? (
          <span className="font-medium text-gray-900 dark:text-gray-100">
            <RetirementPlanAmount
              value={kind.total}
              knownValue={kind.knownTotal}
              missingCurrencies={kind.missingCurrencies}
              currencyCode={summary.currencyCode}
            />
          </span>
        ) : (
          <Badge variant="amber" size="sm">
            {t('kinds.notTracked')}
          </Badge>
        )}
      </div>
      <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-sm text-gray-600 dark:text-gray-400 grid-cols-[max-content_1fr]">
        <dt>{t('kinds.limitLabel')}</dt>
        <dd>{limit ? limit.name : t('kinds.noLimit')}</dd>
        <dt>{t('kinds.taxLineLabel')}</dt>
        <dd>
          <TaxLine kind={stored} taxForms={taxForms} />
        </dd>
        {kind.tracked && (
          <>
            <dt>{t('kinds.countLabel')}</dt>
            <dd>{t('kinds.transactions', { count: kind.transactionCount })}</dd>
          </>
        )}
        {projected && (
          <>
            <dt>{t('kinds.scheduledLabel')}</dt>
            <dd>
              <RetirementPlanProjectedAmount
                value={projected.projected}
                knownValue={projected.knownProjected}
                missingCurrencies={projected.missingCurrencies}
                currencyCode={summary.currencyCode}
              />
            </dd>
          </>
        )}
      </dl>
      {!kind.tracked && (
        <div className="mt-1 space-y-1">
          <p className="text-sm text-amber-700 dark:text-amber-400">{t('kinds.notTrackedHelp')}</p>
          <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={onEditPlan}>
            {t('kinds.editPlan')}
          </Button>
        </div>
      )}
      {kind.tracked && <RetirementPlanMissingRates currencies={kind.missingCurrencies} currencyCode={summary.currencyCode} />}
      {href && (
        <Link
          href={href}
          className="mt-1 inline-block rounded text-sm text-blue-600 hover:underline focus-visible:outline-2 dark:text-blue-400"
        >
          {t('kinds.viewRegister', { kind: kind.name })}
        </Link>
      )}
    </li>
  );
}

/** A row per kind: its total, the limit it uses, its tax line and a drill to the register. */
export function RetirementPlanKindRows(props: RetirementPlanKindRowsProps) {
  const t = useTranslations('taxes.retirement');
  if (props.summary.kinds.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {t('kinds.heading')}
      </h3>
      <ul className={TABLE_BODY_CLASS}>
        {props.summary.kinds.map((kind) => (
          <KindRow key={kind.kindId} kind={kind} {...props} />
        ))}
      </ul>
    </div>
  );
}
