import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { ReportsCatalogueFolio } from './ReportsCatalogueFolio';
import { ReportsCataloguePebble } from './ReportsCataloguePebble';
import { ReportsCatalogueMoney } from './ReportsCatalogueMoney';
import type { ReportsCatalogueViewProps } from './reports-catalogue-view';

const entry = (id: string, name: string, category: 'spending' | 'income', favourite = false) => ({
  report: { id, icon: <svg />, category, color: '' },
  name,
  description: `${name} description`,
  categoryLabel: category === 'spending' ? 'Spending' : 'Income',
  favourite,
  tourAnchor: {},
});

function props(over: Partial<ReportsCatalogueViewProps> = {}): ReportsCatalogueViewProps {
  return {
    entries: [
      entry('a', 'Spending by Category', 'spending', true),
      entry('b', 'Spending by Payee', 'spending'),
      entry('c', 'Income vs Expenses', 'income'),
    ],
    categories: ['spending', 'income'],
    groupBySection: true,
    categoryLabel: (c) => (c === 'spending' ? 'Spending' : 'Income'),
    onOpen: vi.fn(),
    onToggleFavourite: vi.fn(),
    ...over,
  };
}

describe('ReportsCatalogueFolio', () => {
  it('groups the reports under a heading per section, numbered', () => {
    render(<ReportsCatalogueFolio {...props()} />);
    expect(screen.getByRole('heading', { name: 'Spending' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Income' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('opens a report and toggles its favourite separately', async () => {
    const p = props();
    render(<ReportsCatalogueFolio {...p} />);
    await userEvent.click(screen.getByRole('button', { name: /Spending by Payee/ }));
    expect(p.onOpen).toHaveBeenCalledWith('b');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add to favourites' })[0]);
    expect(p.onToggleFavourite).toHaveBeenCalled();
  });

  it('shows one section when a single section is filtered', () => {
    render(<ReportsCatalogueFolio {...props({ groupBySection: false, entries: [entry('a', 'A', 'spending')] })} />);
    expect(screen.getAllByRole('heading')).toHaveLength(1);
  });
});

describe('ReportsCataloguePebble', () => {
  it('puts the favourites in their own block and the rest below', () => {
    render(<ReportsCataloguePebble {...props()} />);
    expect(screen.getByRole('heading', { name: 'Favourites' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Remove from favourites' })).toBeInTheDocument();
  });

  it('draws no favourites block when there are none', () => {
    render(<ReportsCataloguePebble {...props({ entries: [entry('b', 'B', 'spending')] })} />);
    expect(screen.queryByRole('heading', { name: 'Favourites' })).not.toBeInTheDocument();
  });

  it('opens a report from its tile', async () => {
    const p = props();
    render(<ReportsCataloguePebble {...p} />);
    await userEvent.click(screen.getByRole('button', { name: /Income vs Expenses/ }));
    expect(p.onOpen).toHaveBeenCalledWith('c');
  });
});

describe('ReportsCatalogueMoney', () => {
  it('draws a panel per section, each report a line with its description', () => {
    render(<ReportsCatalogueMoney {...props()} />);
    expect(screen.getByRole('heading', { name: 'Spending' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Income' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Income vs Expenses description')).toBeInTheDocument();
  });

  it('opens a report and toggles its favourite separately', async () => {
    const p = props();
    render(<ReportsCatalogueMoney {...p} />);
    await userEvent.click(screen.getByRole('button', { name: /Spending by Payee/ }));
    expect(p.onOpen).toHaveBeenCalledWith('b');
    await userEvent.click(screen.getByRole('button', { name: 'Remove from favourites' }));
    expect(p.onToggleFavourite).toHaveBeenCalled();
  });

  it('draws one panel when a single section is filtered, and none when nothing matches', () => {
    const { unmount } = render(
      <ReportsCatalogueMoney {...props({ groupBySection: false, entries: [entry('a', 'A', 'spending')] })} />,
    );
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    unmount();
    render(<ReportsCatalogueMoney {...props({ entries: [] })} />);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
