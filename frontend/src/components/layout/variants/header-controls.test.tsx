import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { useCommandPaletteStore } from '@/store/commandPaletteStore';
import {
  HEADER_HISTORY_VARIANTS,
  HEADER_HOME_TAB_VARIANTS,
  HEADER_SEARCH_VARIANTS,
  HEADER_USER_VARIANTS,
  type HeaderUserSlotProps,
} from './header-controls';

const router = vi.hoisted(() => ({ back: vi.fn(), forward: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const userProps = (onOpen = vi.fn()): HeaderUserSlotProps => ({
  standard: <button type="button">standard settings</button>,
  name: 'Demo',
  active: false,
  onOpen,
  anchor: { 'data-tour-id': 'nav-settings' },
});

describe('header search slot', () => {
  beforeEach(() => useCommandPaletteStore.setState({ open: false }));

  it.each(['standard', 'folio', 'pebble', 'money'] as const)('opens the command palette in the %s style', (style) => {
    render(createElement(HEADER_SEARCH_VARIANTS[style]!, {}));
    // Standard is the bare magnifying glass; the others carry the visible field.
    const label = screen.getByText('Search or jump to');
    if (style === 'standard') expect(label).toHaveClass('sr-only');
    else {
      // The label collapses to the magnifying glass where the header row is
      // too narrow for the text (below md, and from xl to 2xl).
      expect(label).toHaveClass('max-md:sr-only', 'xl:max-2xl:sr-only');
      expect(label).not.toHaveClass('sr-only');
    }
    const trigger = screen.getByRole('button', { name: /Search or jump to/ });
    expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    fireEvent.click(trigger);
    expect(useCommandPaletteStore.getState().open).toBe(true);
  });
});

describe('header user slot', () => {
  it('keeps the Standard settings button as given', () => {
    render(createElement(HEADER_USER_VARIANTS.standard, userProps()));
    expect(screen.getByRole('button', { name: 'standard settings' })).toBeInTheDocument();
  });

  it.each(['folio', 'pebble', 'money'] as const)(
    'names the reader and opens settings in the %s style, carrying the tour anchor',
    (style) => {
      const onOpen = vi.fn();
      render(createElement(HEADER_USER_VARIANTS[style]!, userProps(onOpen)));
      const button = screen.getByRole('button', { name: 'Demo, settings' });
      expect(button).toHaveAttribute('data-tour-id', 'nav-settings');
      fireEvent.click(button);
      expect(onOpen).toHaveBeenCalled();
    },
  );
});

describe('Money header slots', () => {
  beforeEach(() => {
    router.back.mockClear();
    router.forward.mockClear();
  });

  it('steps the browser history back and forward', () => {
    render(createElement(HEADER_HISTORY_VARIANTS.money!, {}));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(router.forward).toHaveBeenCalledTimes(1);
  });

  it('draws a Home tab, current on the dashboard', () => {
    const onOpen = vi.fn();
    render(createElement(HEADER_HOME_TAB_VARIANTS.money!, { active: true, onOpen }));
    const tab = screen.getByRole('button', { name: 'Home' });
    expect(tab).toHaveAttribute('aria-current', 'page');
    expect(tab).toHaveClass('ui-nav-link');
    fireEvent.click(tab);
    expect(onOpen).toHaveBeenCalled();
  });

  it.each(['standard', 'folio', 'pebble'] as const)('adds neither in the %s style', (style) => {
    const { container } = render(
      <>
        {createElement(HEADER_HISTORY_VARIANTS[style] ?? HEADER_HISTORY_VARIANTS.standard, {})}
        {createElement(HEADER_HOME_TAB_VARIANTS[style] ?? HEADER_HOME_TAB_VARIANTS.standard, {
          active: false,
          onOpen: vi.fn(),
        })}
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
