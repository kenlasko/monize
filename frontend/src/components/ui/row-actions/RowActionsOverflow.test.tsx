import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { RowActionsOverflow } from './RowActionsOverflow';

const MENU = { height: 120, width: 224 };

/** jsdom lays nothing out: the button and the menu are given their boxes. */
function openAt(button: { top: number; right: number }) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MENU.height);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(MENU.width);
  vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(button.right - 24, button.top, 24, 24),
  );
  render(
    <RowActionsOverflow
      label="More actions"
      actions={[{ key: 'copy', label: 'Copy', icon: 'duplicate', tone: 'neutral', onClick: vi.fn() }]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  const { top, left } = screen.getByRole('menu').style;
  return { top, left };
}

describe('RowActionsOverflow', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens under its button, their right edges aligned', () => {
    expect(openAt({ top: 100, right: 900 })).toEqual({ top: '128px', left: '676px' });
  });

  it('opens above the button of the last row on screen, where below cannot be reached', () => {
    const top = window.innerHeight - 30;
    expect(openAt({ top, right: 900 })).toEqual({ top: `${top - 4 - MENU.height}px`, left: '676px' });
  });

  it('stays inside the window beside a button near its left edge', () => {
    expect(openAt({ top: 100, right: 60 }).left).toBe('8px');
  });

  it('stays open when the event of a scroll that came before the click arrives after it', () => {
    openAt({ top: 100, right: 900 });
    fireEvent.scroll(document);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('closes on a scroll that moves its button', () => {
    openAt({ top: 100, right: 900 });
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(876, 79, 24, 24),
    );
    fireEvent.scroll(document);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
