import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { ValueBackdrop } from './ValueBackdrop';

describe('ValueBackdrop', () => {
  it('draws the series as a faint line over a fill, hidden from assistive technology', () => {
    render(<ValueBackdrop values={[100, 300, 200]} testId="backdrop" />);
    const backdrop = screen.getByTestId('backdrop');
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    expect(backdrop).toHaveClass('absolute', 'inset-0', 'pointer-events-none');
    expect(backdrop.querySelector('svg')).toHaveAttribute('preserveAspectRatio', 'none');
    const line = backdrop.querySelector('path[fill="none"]');
    expect(line).toHaveAttribute('d', 'M0,100 L50,12 L100,56');
    expect(line).toHaveAttribute('stroke-opacity', '0.4');
    const area = backdrop.querySelector('path[stroke="none"]');
    expect(area?.getAttribute('fill')).toMatch(/^url\(#value-backdrop-/);
  });

  it('breaks the line at a point that could not be valued', () => {
    render(<ValueBackdrop values={[100, 200, null, 300, 400]} testId="backdrop" />);
    expect(screen.getByTestId('backdrop').querySelectorAll('path[fill="none"]')).toHaveLength(2);
  });

  it('draws nothing for fewer than two known values', () => {
    const { rerender } = render(<ValueBackdrop values={[]} testId="backdrop" />);
    expect(screen.queryByTestId('backdrop')).not.toBeInTheDocument();
    rerender(<ValueBackdrop values={[null, 5, null]} testId="backdrop" />);
    expect(screen.queryByTestId('backdrop')).not.toBeInTheDocument();
  });
});
