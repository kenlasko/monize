import { describe, it, expect } from 'vitest';
import { render } from '@/test/render';
import { AppIcon } from '@/components/ui/AppIcon';

const drawing = (container: HTMLElement) => container.querySelector('svg')?.innerHTML;

describe('AppIcon', () => {
  it('draws a Lucide icon by name', () => {
    const { container } = render(<AppIcon name="utensils" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);
  });

  it('draws a legacy name as the icon it became', () => {
    const legacy = render(<AppIcon name="home" />).container;
    const lucide = render(<AppIcon name="house" />).container;
    expect(drawing(legacy)).toBe(drawing(lucide));
  });

  it('keeps a Lucide name that shares a legacy one', () => {
    // Legacy `bolt` was a lightning bolt (now `zap`); Lucide's `bolt` is
    // hardware, and a value picked from Lucide must draw that.
    const bolt = render(<AppIcon name="bolt" />).container;
    const zap = render(<AppIcon name="zap" />).container;
    expect(drawing(bolt)).not.toBe(drawing(zap));
  });

  it('draws a seeded emoji as its Lucide icon, with or without the variation selector', () => {
    const plain = render(<AppIcon name={'\u2708'} />).container;
    const selector = render(<AppIcon name={'\u2708\uFE0F'} />).container;
    const plane = render(<AppIcon name="plane" />).container;
    expect(drawing(plain)).toBe(drawing(plane));
    expect(drawing(selector)).toBe(drawing(plane));
  });

  it('draws the fallback for an unknown value', () => {
    const unknown = render(<AppIcon name="no-such-icon" />).container;
    const fallback = render(<AppIcon name="chart-column" />).container;
    expect(drawing(unknown)).toBe(drawing(fallback));
  });

  it('takes the caller size', () => {
    const { container } = render(<AppIcon name="car" className="w-3 h-3" />);
    expect(container.querySelector('svg')).toHaveClass('w-3', 'h-3');
  });
});
