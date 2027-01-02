import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { RateCell } from './RateCell';

describe('RateCell', () => {
  it.each([
    [5.5, '5.50%'],
    [3.127, '3.127%'],
    [3.1275, '3.1275%'],
    [0, '0.00%'],
    [null, '—'],
  ])('shows %s as %s', (annualRate, text) => {
    render(<RateCell annualRate={annualRate} editLabel="Edit" />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
