import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { createPortal } from 'react-dom';
import {
  HERO_FIGURE_MASK,
  HeroHeadline,
  HeroPanelActiveContext,
} from './hero-parts';
import { useHeroMaskStore } from '@/store/heroMaskStore';

const collapsingTitle = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useCollapsingHeaderTitle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useCollapsingHeaderTitle')>()),
  useCollapsingHeaderTitle: (content: unknown) => {
    collapsingTitle(content);
    return () => {};
  },
}));

const collapsed = { title: 'Net worth', figure: '$1.00', change: { text: '1.2%', up: true } };
const HIDE = 'Hide the amounts in this section';
const SHOW = 'Show the amounts in this section';

describe('HeroHeadline', () => {
  beforeEach(() => {
    collapsingTitle.mockClear();
    useHeroMaskStore.setState({ maskHeadline: false, hidden: false });
  });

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
  beforeEach(() => {
    collapsingTitle.mockClear();
    useHeroMaskStore.setState({ maskHeadline: false, hidden: true });
  });

  const renderHeadline = (negative = false) =>
    render(
      <HeroHeadline negative={negative} collapsed={collapsed}>
        <span>$1.00</span>
        <button type="button">Why partial</button>
        {createPortal(<span>Popover text</span>, document.body)}
      </HeroHeadline>,
    );

  it('shows the figure with an eye that hides it while it is not hidden', () => {
    useHeroMaskStore.setState({ hidden: false });
    renderHeadline();
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent('$1.00');
    expect(screen.queryByTestId('dashboard-hero-mask')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: HIDE })).toBeInTheDocument();
  });

  it('masks, in the app header too, without the red that would say it is negative', () => {
    renderHeadline(true);
    const headline = screen.getByTestId('dashboard-hero-headline');
    expect(headline).toHaveTextContent(HERO_FIGURE_MASK);
    expect(headline).not.toHaveTextContent('$1.00');
    expect(headline.className).not.toContain('text-red-600');
    // The change beside the header's figure is an amount too.
    expect(collapsingTitle).toHaveBeenLastCalledWith({ title: 'Net worth', figure: HERO_FIGURE_MASK, figurePartial: false });
  });

  it('reveals from the eye, and hides again from the eye, in this browser', () => {
    renderHeadline(true);
    fireEvent.click(screen.getByRole('button', { name: SHOW }));
    const headline = screen.getByTestId('dashboard-hero-headline');
    expect(headline).toHaveTextContent('$1.00');
    expect(headline.className).toContain('text-red-600');
    expect(collapsingTitle).toHaveBeenLastCalledWith(collapsed);
    expect(useHeroMaskStore.getState().hidden).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: HIDE }));
    expect(screen.getByTestId('dashboard-hero-mask')).toBeInTheDocument();
    expect(useHeroMaskStore.getState().hidden).toBe(true);
  });

  it('reveals on a tap on the mask, and hides again on a tap on the figure', () => {
    renderHeadline();
    fireEvent.click(screen.getByTestId('dashboard-hero-mask'));
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent('$1.00');
    fireEvent.click(screen.getByText('$1.00'));
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent(HERO_FIGURE_MASK);
  });

  it('leaves a control inside the figure to its own tap', () => {
    renderHeadline();
    fireEvent.click(screen.getByTestId('dashboard-hero-mask'));
    fireEvent.click(screen.getByRole('button', { name: 'Why partial' }));
    fireEvent.click(screen.getByText('Popover text'));
    expect(screen.getByTestId('dashboard-hero-headline')).toHaveTextContent('$1.00');
  });

  it('hides both sets together: one flag, not one per figure', () => {
    useHeroMaskStore.setState({ hidden: false });
    render(
      <>
        <HeroHeadline negative={false} collapsed={collapsed}>
          $1.00
        </HeroHeadline>
        <HeroHeadline negative={false} collapsed={{ title: 'Portfolio value', figure: '$2.00' }}>
          $2.00
        </HeroHeadline>
      </>,
    );
    fireEvent.click(screen.getAllByRole('button', { name: HIDE })[0]);
    expect(screen.getAllByTestId('dashboard-hero-mask')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: SHOW })[1]);
    expect(screen.queryByTestId('dashboard-hero-mask')).not.toBeInTheDocument();
  });
});
