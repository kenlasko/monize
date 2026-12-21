import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { createPortal } from 'react-dom';
import {
  HEADLINE_MASK,
  HeroHeadline,
  HeroHeadlineMaskContext,
  HeroPanelActiveContext,
} from './hero-parts';

const collapsingTitle = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useCollapsingHeaderTitle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useCollapsingHeaderTitle')>()),
  useCollapsingHeaderTitle: (content: unknown) => {
    collapsingTitle(content);
    return () => {};
  },
}));

const collapsed = { title: 'Net worth', figure: '$1.00' };

describe('HeroHeadline', () => {
  beforeEach(() => collapsingTitle.mockClear());

  it('offers its figure to the app header where it is on screen', () => {
    render(
      <HeroHeadline negative={false} collapsed={collapsed}>
        $1.00
      </HeroHeadline>,
    );
    expect(collapsingTitle).toHaveBeenLastCalledWith(collapsed);
  });

  it('offers nothing from the set off screen', () => {
    render(
      <HeroPanelActiveContext.Provider value={false}>
        <HeroHeadline negative={false} collapsed={collapsed}>
          $1.00
        </HeroHeadline>
      </HeroPanelActiveContext.Provider>,
    );
    expect(collapsingTitle).toHaveBeenLastCalledWith(null);
  });
});

describe('HeroHeadline masked', () => {
  beforeEach(() => collapsingTitle.mockClear());

  const renderMasked = (negative = false) =>
    render(
      <HeroHeadlineMaskContext.Provider value={true}>
        <HeroHeadline negative={negative} collapsed={collapsed}>
          <span>$1.00</span>
          <button type="button">Why partial</button>
          {createPortal(<span>Popover text</span>, document.body)}
        </HeroHeadline>
      </HeroHeadlineMaskContext.Provider>,
    );

  it('shows the figure as it is while masking is off', () => {
    render(
      <HeroHeadline negative={false} collapsed={collapsed}>
        $1.00
      </HeroHeadline>,
    );
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent('$1.00');
    expect(screen.queryByTestId('dashboard-hero-mask')).not.toBeInTheDocument();
  });

  it('opens masked, in the app header too, without the red that would say it is negative', () => {
    renderMasked(true);
    const headline = screen.getByTestId('dashboard-hero-headline');
    expect(headline).toHaveTextContent(HEADLINE_MASK);
    expect(headline).not.toHaveTextContent('$1.00');
    expect(headline.className).not.toContain('text-red-600');
    expect(collapsingTitle).toHaveBeenLastCalledWith({ ...collapsed, figure: HEADLINE_MASK, figurePartial: false });
  });

  it('reveals on a tap, and masks again on a tap on the figure', () => {
    renderMasked(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show Net worth' }));
    const headline = screen.getByTestId('dashboard-hero-headline');
    expect(headline).toHaveTextContent('$1.00');
    expect(headline.className).toContain('text-red-600');
    expect(collapsingTitle).toHaveBeenLastCalledWith(collapsed);

    fireEvent.click(screen.getByText('$1.00'));
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent(HEADLINE_MASK);
  });

  it('leaves a control inside the figure to its own tap', () => {
    renderMasked();
    fireEvent.click(screen.getByTestId('dashboard-hero-mask'));
    fireEvent.click(screen.getByRole('button', { name: 'Why partial' }));
    fireEvent.click(screen.getByText('Popover text'));
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent('$1.00');
  });

  it('masks again from the keyboard button beside the figure', () => {
    renderMasked();
    fireEvent.click(screen.getByTestId('dashboard-hero-mask'));
    fireEvent.click(screen.getByRole('button', { name: 'Hide Net worth' }));
    expect(screen.getByTestId('dashboard-hero-mask')).toBeInTheDocument();
  });
});
