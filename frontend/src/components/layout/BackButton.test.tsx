import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { BackButton, ForwardButton, canGoBack, canGoForward } from './BackButton';

const mockBack = vi.fn();
const mockForward = vi.fn();
let mockPathname = '/accounts';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: mockBack,
    forward: mockForward,
    prefetch: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

function setNavigation(value: unknown) {
  Object.defineProperty(window, 'navigation', {
    value,
    configurable: true,
    writable: true,
  });
}

describe('BackButton', () => {
  beforeEach(() => {
    mockBack.mockReset();
    mockPathname = '/accounts';
  });

  afterEach(() => {
    delete (window as unknown as { navigation?: unknown }).navigation;
  });

  it('goes back to the previous screen when clicked', () => {
    setNavigation({ canGoBack: true });
    render(<BackButton />);
    const button = screen.getByRole('button', { name: 'Back' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('is disabled on the first screen, with nothing to go back to', () => {
    setNavigation({ canGoBack: false });
    render(<BackButton />);
    const button = screen.getByRole('button', { name: 'Back' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('re-checks after a route change', () => {
    const nav = { canGoBack: false };
    setNavigation(nav);
    const { rerender } = render(<BackButton />);
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    nav.canGoBack = true;
    mockPathname = '/transactions';
    rerender(<BackButton />);
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
  });
});

describe('canGoBack', () => {
  afterEach(() => {
    delete (window as unknown as { navigation?: unknown }).navigation;
  });

  it('prefers the Navigation API', () => {
    setNavigation({ canGoBack: false });
    expect(canGoBack()).toBe(false);
    setNavigation({ canGoBack: true });
    expect(canGoBack()).toBe(true);
  });

  it('falls back to history length without the Navigation API', () => {
    const spy = vi.spyOn(window.history, 'length', 'get');
    spy.mockReturnValue(1);
    expect(canGoBack()).toBe(false);
    spy.mockReturnValue(3);
    expect(canGoBack()).toBe(true);
    spy.mockRestore();
  });
});

describe('ForwardButton', () => {
  beforeEach(() => {
    mockForward.mockReset();
    mockPathname = '/accounts';
  });

  afterEach(() => {
    delete (window as unknown as { navigation?: unknown }).navigation;
  });

  it('moves forward when clicked', () => {
    setNavigation({ canGoForward: true });
    render(<ForwardButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
    expect(mockForward).toHaveBeenCalledTimes(1);
  });

  it('is not shown when there is nowhere to move forward to', () => {
    setNavigation({ canGoForward: false });
    render(<ForwardButton />);
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
  });

  it('appears after going back, on the route change', () => {
    const nav = { canGoForward: false };
    setNavigation(nav);
    const { rerender } = render(<ForwardButton />);
    expect(screen.queryByRole('button', { name: 'Forward' })).toBeNull();
    nav.canGoForward = true;
    mockPathname = '/dashboard';
    rerender(<ForwardButton />);
    expect(screen.getByRole('button', { name: 'Forward' })).toBeInTheDocument();
  });
});

describe('canGoForward', () => {
  afterEach(() => {
    delete (window as unknown as { navigation?: unknown }).navigation;
  });

  it('reads the Navigation API', () => {
    setNavigation({ canGoForward: true });
    expect(canGoForward()).toBe(true);
    setNavigation({ canGoForward: false });
    expect(canGoForward()).toBe(false);
  });

  it('is false without the Navigation API, which history cannot answer', () => {
    expect(canGoForward()).toBe(false);
  });
});
