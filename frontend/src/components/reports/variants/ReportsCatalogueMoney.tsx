'use client';

import { useTranslations } from 'next-intl';
import { CARD_CLASS } from '@/components/ui/Card';
import type { ReportCategory } from '../report-definitions';
import { ReportFavouriteButton } from './ReportFavouriteButton';
import type { ReportCatalogueEntry, ReportsCatalogueViewProps } from './reports-catalogue-view';

function Panel({
  id,
  title,
  entries,
  onOpen,
  onToggleFavourite,
}: {
  id: string;
  title: string;
  entries: ReportCatalogueEntry[];
} & Pick<ReportsCatalogueViewProps, 'onOpen' | 'onToggleFavourite'>) {
  return (
    <section aria-labelledby={id} className={`${CARD_CLASS} ui-money-rep-panel`}>
      <div className="ui-widget-head flex items-center justify-between gap-3">
        <h2 id={id} className="ui-widget-title">
          {title}
        </h2>
      </div>
      <ul className="ui-money-rep-list">
        {entries.map((entry) => (
          <li key={entry.report.id} className="ui-money-rep-row" {...entry.tourAnchor}>
            <button type="button" onClick={() => onOpen(entry.report.id)} className="ui-money-rep-open">
              <span className="ui-money-rep-name">{entry.name}</span>
              <span className="ui-money-rep-desc">{entry.description}</span>
            </button>
            <ReportFavouriteButton
              favourite={entry.favourite}
              onToggle={(e) => onToggleFavourite(e, entry.report)}
              className="ui-money-rep-fav"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The reports index as Microsoft Money's Reports home: a panel per section
 * under Money's gradient title bar, each report a link with its description
 * beneath and the favourite star beside it. The panels stack with a small
 * margin between, in one column or (wide) two; the stylesheet lays them out.
 */
export function ReportsCatalogueMoney({
  entries,
  categories,
  groupBySection,
  categoryLabel,
  onOpen,
  onToggleFavourite,
}: ReportsCatalogueViewProps) {
  const t = useTranslations('reports');
  const sections = groupBySection
    ? categories
        .map((cat) => ({ cat, items: entries.filter((e) => e.report.category === cat) }))
        .filter((s) => s.items.length > 0)
    : entries.length > 0
      ? [{ cat: entries[0].report.category as ReportCategory, items: entries }]
      : [];
  return (
    <div className="ui-money-rep-catalogue" aria-label={t('page.title')}>
      {sections.map(({ cat, items }) => (
        <Panel
          key={cat}
          id={`rep-money-${cat}`}
          title={categoryLabel(cat)}
          entries={items}
          onOpen={onOpen}
          onToggleFavourite={onToggleFavourite}
        />
      ))}
    </div>
  );
}
