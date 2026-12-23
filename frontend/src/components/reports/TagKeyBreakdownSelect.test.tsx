import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@/test/render';
import { TagKeyBreakdownSelect } from './TagKeyBreakdownSelect';

describe('TagKeyBreakdownSelect', () => {
  it('renders nothing when the user has no KEY:VALUE tags', () => {
    const { container } = render(
      <TagKeyBreakdownSelect tagKeys={[]} value="" onChange={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('reads "Tag key" until a key is chosen, with "None" and each key below it', () => {
    render(
      <TagKeyBreakdownSelect tagKeys={['scope', 'project']} value="" onChange={vi.fn()} />,
    );
    const select = screen.getByRole('combobox', { name: 'Break down by tag key' });
    expect(select).toHaveDisplayValue('Tag key');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Tag key',
      'None',
      'scope',
      'project',
    ]);
    expect(screen.getByRole('option', { name: 'Tag key' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'None' })).toBeEnabled();
  });

  it('shows the chosen key, and "None" clears it back to "Tag key"', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState('');
      return (
        <TagKeyBreakdownSelect
          tagKeys={['scope']}
          value={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Harness />);
    const select = screen.getByRole('combobox', { name: 'Break down by tag key' });

    await user.selectOptions(select, 'scope');
    expect(onChange).toHaveBeenLastCalledWith('scope');
    expect(select).toHaveDisplayValue('scope');

    await user.selectOptions(select, 'None');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(select).toHaveDisplayValue('Tag key');

    // Choosing "None" with nothing selected leaves the value at ''; the control
    // must still fall back to its placeholder rather than stay on "None".
    await user.selectOptions(select, 'None');
    expect(select).toHaveDisplayValue('Tag key');
  });
});
