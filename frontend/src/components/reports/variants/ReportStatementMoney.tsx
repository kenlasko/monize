'use client';

import { useTranslations } from 'next-intl';
import { STATEMENT_TONE_CLASS, type ReportStatementViewProps } from './report-statement-view';

/**
 * A report's figures the way Microsoft Money printed one: a white sheet in a
 * blue frame, each item an indented link with its figure at the right, the
 * total in bold under a navy rule and the memo figures beneath. The column
 * heads are for a screen reader; Money's report drew none.
 */
export function ReportStatementMoney({ ariaLabel, lines, total, memo, showShare }: ReportStatementViewProps) {
  const t = useTranslations('reports');
  return (
    <section aria-label={ariaLabel} className="ui-money-rep-statement">
      <table>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('statement.item')}</th>
            {showShare && <th scope="col">{t('statement.share')}</th>}
            <th scope="col">{t('statement.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="ui-money-rep-line">
              <td>
                {line.swatch && (
                  <span className="ui-money-rep-swatch" style={{ backgroundColor: line.swatch }} aria-hidden="true" />
                )}
                {line.onSelect ? (
                  <button type="button" onClick={line.onSelect} disabled={line.disabled} className="ui-money-rep-link">
                    {line.label}
                  </button>
                ) : (
                  line.label
                )}
              </td>
              {showShare && <td className="ui-money-rep-num ui-money-rep-share">{line.share}</td>}
              <td className={`ui-money-rep-num ${STATEMENT_TONE_CLASS[line.tone ?? 'plain']}`}>{line.value}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="ui-money-rep-total">
            <th scope="row">{total.label}</th>
            {showShare && <td />}
            <td className={`ui-money-rep-num ${STATEMENT_TONE_CLASS[total.tone ?? 'plain']}`}>{total.value}</td>
          </tr>
          {memo?.map((m) => (
            <tr key={m.key} className="ui-money-rep-memo">
              <th scope="row">{m.label}</th>
              {showShare && <td />}
              <td className={`ui-money-rep-num ${STATEMENT_TONE_CLASS[m.tone ?? 'plain']}`}>{m.value}</td>
            </tr>
          ))}
        </tfoot>
      </table>
    </section>
  );
}
