import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { GainTooltip } from './RealizedGainsChart';

const fmtValue = (v: number) => `$${v.toFixed(2)}`;

describe('GainTooltip', () => {
  it('shows a known gain with its sign', () => {
    render(
      <GainTooltip
        active
        payload={[{ value: 0, payload: { label: 'Jul 2025', gain: 0 } }]}
        fmtValue={fmtValue}
      />,
    );
    expect(screen.getByText('Jul 2025')).toBeInTheDocument();
    expect(screen.getByText('+$0.00')).toBeInTheDocument();
    expect(screen.queryByText('Gain unknown')).not.toBeInTheDocument();
  });

  it('says a period of unknown gain is unknown, with why and the known part', () => {
    render(
      <GainTooltip
        active
        payload={[{ value: null, payload: { label: 'Jun 2025', gain: null, knownPart: 120 } }]}
        fmtValue={fmtValue}
      />,
    );
    expect(screen.getByText('Jun 2025')).toBeInTheDocument();
    expect(screen.getByText('Gain unknown')).toBeInTheDocument();
    expect(screen.getByText('Known part: $120.00')).toBeInTheDocument();
    expect(screen.getByText(/the position holds shares that were added with no cost/)).toBeInTheDocument();
    expect(screen.queryByText('+$0.00')).not.toBeInTheDocument();
  });

  it('renders nothing when inactive', () => {
    const { container } = render(
      <GainTooltip active={false} payload={[]} fmtValue={fmtValue} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
