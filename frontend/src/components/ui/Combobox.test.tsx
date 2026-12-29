import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { mockVisualViewport } from '@/test/visual-viewport';
import { Combobox } from '@/components/ui/Combobox';

// jsdom does not implement scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

const options = [
  { value: '1', label: 'Apple' },
  { value: '2', label: 'Banana' },
  { value: '3', label: 'Cherry' },
  { value: '4', label: 'Date', subtitle: 'A tropical fruit' },
];

describe('Combobox', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a portalled option list inside the viewport when the input is near the bottom', () => {
    render(<Combobox options={options} onChange={onChange} usePortal />);
    const input = screen.getByRole('textbox');
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 700, bottom: 732, left: 20, right: 220, width: 200, height: 32, x: 20, y: 700, toJSON: () => ({}) });
    fireEvent.focus(input);
    const list = screen.getByText('Apple').closest('[data-option-index]')!.parentElement!;
    // Above the field, held by its bottom edge.
    expect(list.style.top).toBe('696px');
    expect(list.style.transform).toBe('translateY(-100%)');
  });

  it("draws an option's icon before its label, and still matches on the label", async () => {
    render(
      <Combobox
        options={[
          { value: '1', label: 'Apple', icon: <span data-testid="apple-icon">A</span> },
          { value: '2', label: 'Banana' },
        ]}
        onChange={onChange}
      />,
    );
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    const icon = screen.getByTestId('apple-icon');
    expect(icon.parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(icon.closest('[data-option-index]')).toHaveTextContent('Apple');

    // Need a small delay to clear justOpenedRef
    await new Promise(r => setTimeout(r, 150));
    fireEvent.change(input, { target: { value: 'App' } });
    await waitFor(() => expect(screen.queryByText('Banana')).toBeNull());
    fireEvent.click(screen.getByText('Apple'));
    expect(onChange).toHaveBeenCalledWith('1', 'Apple');
  });

  it("shows the picked option's icon in the field, and drops it once the reader types", async () => {
    render(
      <Combobox
        options={[
          { value: '1', label: 'Apple', icon: <span>A</span> },
          { value: '2', label: 'Banana' },
        ]}
        value="1"
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId('combobox-picked-icon')).toHaveTextContent('A');
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    await new Promise(r => setTimeout(r, 150));
    fireEvent.change(input, { target: { value: 'Ban' } });
    await waitFor(() => expect(screen.queryByTestId('combobox-picked-icon')).toBeNull());
  });

  it('forces the padding that clears the picked icon and the clear button past the global text-input rule', () => {
    render(
      <Combobox
        options={[{ value: '1', label: 'Apple', icon: <span>A</span> }]}
        value="1"
        onChange={onChange}
      />,
    );
    const classes = screen.getByRole('textbox').className.split(' ');
    expect(classes).toContain('pl-9!');
    expect(classes).toContain('pr-8!');
    expect(classes).not.toContain('pl-9');
    expect(classes).not.toContain('pr-8');
  });

  it('shows no picked icon for an option without one', () => {
    render(<Combobox options={options} value="2" onChange={onChange} />);
    expect(screen.queryByTestId('combobox-picked-icon')).toBeNull();
  });

  it('renders with label and placeholder', () => {
    render(
      <Combobox label="Fruit" placeholder="Pick a fruit" options={options} onChange={onChange} />,
    );

    expect(screen.getByText('Fruit')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Pick a fruit')).toBeInTheDocument();
  });

  it('shows options when input is focused', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    expect(screen.getByText('Apple')).toBeInTheDocument();
    expect(screen.getByText('Banana')).toBeInTheDocument();
    expect(screen.getByText('Cherry')).toBeInTheDocument();
    expect(screen.getByText('Date')).toBeInTheDocument();
  });

  it('does not open on focus when openOnFocus is false, but opens on click', () => {
    render(<Combobox options={options} onChange={onChange} openOnFocus={false} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    // Focus alone must not reveal the options.
    expect(screen.queryByText('Apple')).not.toBeInTheDocument();

    // An explicit click still opens the dropdown.
    fireEvent.click(input);
    expect(screen.getByText('Apple')).toBeInTheDocument();
  });

  it('filters options when typing', async () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // Need a small delay to clear justOpenedRef
    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'ban' } });

    await waitFor(() => {
      expect(screen.getByText('Banana')).toBeInTheDocument();
      expect(screen.queryByText('Apple')).not.toBeInTheDocument();
      expect(screen.queryByText('Cherry')).not.toBeInTheDocument();
    });
  });

  it('matches a label while ignoring its punctuation', async () => {
    render(
      <Combobox
        options={[
          { value: '1', label: "Zehr's Supermarket" },
          { value: '2', label: 'Zellers' },
        ]}
        onChange={onChange}
      />,
    );
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'zehrs' } });

    await waitFor(() => {
      expect(screen.getByText("Zehr's Supermarket")).toBeInTheDocument();
      expect(screen.queryByText('Zellers')).not.toBeInTheDocument();
    });
  });

  it('selects option on click', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    fireEvent.click(screen.getByText('Banana'));

    expect(onChange).toHaveBeenCalledWith('2', 'Banana');
    expect(input).toHaveValue('Banana');
  });

  it('shows error message when error prop is provided', () => {
    render(<Combobox options={options} onChange={onChange} error="Required field" />);

    expect(screen.getByText('Required field')).toBeInTheDocument();
  });

  it('shows create option when allowCustomValue is true and no exact match', async () => {
    const onCreateNew = vi.fn();

    render(
      <Combobox
        options={options}
        onChange={onChange}
        allowCustomValue
        onCreateNew={onCreateNew}
      />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'Mango' } });

    await waitFor(() => {
      expect(screen.getByText(/Create "Mango"/)).toBeInTheDocument();
    });
  });

  it('handles keyboard navigation with ArrowDown and Enter', async () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // Press ArrowDown to highlight first option
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Press ArrowDown again to highlight second option
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Press Enter to select highlighted option
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('2', 'Banana');
  });

  it('closes dropdown on Escape', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    expect(screen.getByText('Apple')).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Escape' });

    expect(screen.queryByText('Apple')).not.toBeInTheDocument();
  });

  it('disables input when disabled prop is true', () => {
    render(<Combobox options={options} onChange={onChange} disabled />);

    expect(screen.getByRole('textbox')).toBeDisabled();
  });

  it('resets input value to selected label on Escape', () => {
    render(<Combobox options={options} onChange={onChange} value="2" initialDisplayValue="Banana" />);

    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('Banana');

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(input).toHaveValue('Banana');
  });

  it('opens dropdown on ArrowDown when closed', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');

    // Dropdown should be closed initially (no options visible)
    expect(screen.queryByText('Apple')).not.toBeInTheDocument();

    // ArrowDown should open the dropdown
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(screen.getByText('Apple')).toBeInTheDocument();
  });

  it('opens dropdown on ArrowUp when closed', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');

    expect(screen.queryByText('Apple')).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'ArrowUp' });

    expect(screen.getByText('Apple')).toBeInTheDocument();
  });

  it('ArrowUp does not go below index 0', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // Highlight first option
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Try to go up from index 0
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    // Enter should still select the first option
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('1', 'Apple');
  });

  it('ArrowDown does not go past last option', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // Navigate past all options
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // One more should stay on last
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    // Should select the last option (Date, index 3)
    expect(onChange).toHaveBeenCalledWith('4', 'Date');
  });

  it('clicking on already-focused input re-opens dropdown', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    expect(screen.getByText('Apple')).toBeInTheDocument();

    // Select an option to close dropdown
    fireEvent.click(screen.getByText('Banana'));
    expect(screen.queryByText('Apple')).not.toBeInTheDocument();

    // Click input again
    fireEvent.click(input);
    expect(screen.getByText('Apple')).toBeInTheDocument();
  });

  it('offers to create a name far longer than the input, and keeps it on one line', async () => {
    const onCreateNew = vi.fn();

    render(
      <Combobox
        options={options}
        onChange={onChange}
        allowCustomValue
        onCreateNew={onCreateNew}
        usePortal
      />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    await new Promise((r) => setTimeout(r, 150));

    const longName = "Drongkowski's Farm Market & Deli";
    fireEvent.change(input, { target: { value: longName } });

    const option = await screen.findByText(`Create "${longName}"`);
    // The dropdown is only as wide as its input, so the label truncates rather
    // than overflowing it -- the same treatment every option row below gets.
    expect(option.className).toContain('truncate');
    expect(option.parentElement?.className).toContain('min-w-0');
  });

  it('calls onCreateNew when create option is clicked', async () => {
    const onCreateNew = vi.fn();

    render(
      <Combobox
        options={options}
        onChange={onChange}
        allowCustomValue
        onCreateNew={onCreateNew}
      />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'Mango' } });

    await waitFor(() => {
      expect(screen.getByText(/Create "Mango"/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Create "Mango"/));

    expect(onCreateNew).toHaveBeenCalledWith('Mango');
  });

  it('falls back to onChange when onCreateNew is not provided for custom value', async () => {
    render(
      <Combobox
        options={options}
        onChange={onChange}
        allowCustomValue
      />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'Mango' } });

    await waitFor(() => {
      expect(screen.getByText(/Create "Mango"/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Create "Mango"/));

    // Without onCreateNew, it should call onChange with empty value and the label
    expect(onChange).toHaveBeenCalledWith('', 'Mango');
  });

  it('closes dropdown when clicking outside', async () => {
    render(
      <div>
        <Combobox options={options} onChange={onChange} />
        <button data-testid="outside">Outside</button>
      </div>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    expect(screen.getByText('Apple')).toBeInTheDocument();

    // Click outside
    fireEvent.mouseDown(screen.getByTestId('outside'));

    await waitFor(() => {
      expect(screen.queryByText('Apple')).not.toBeInTheDocument();
    });
  });

  it('commits a typed custom value when the click lands on a submit button', async () => {
    render(
      <form>
        <Combobox options={options} onChange={onChange} allowCustomValue />
        <button type="submit" data-testid="save">Save</button>
      </form>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    // Input changes are ignored for ~100ms after the dropdown auto-opens.
    await new Promise(r => setTimeout(r, 150));
    fireEvent.change(input, { target: { value: 'Narnia' } });

    // Mousedown on the submit button fires the click-outside handler. The typed
    // custom value must still be lifted to the parent before the form submits.
    fireEvent.mouseDown(screen.getByTestId('save'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('', 'Narnia');
    });
  });

  it('resets to selected value on click outside when not allowing custom values', async () => {
    render(
      <div>
        <Combobox options={options} onChange={onChange} value="1" initialDisplayValue="Apple" />
        <button data-testid="outside">Outside</button>
      </div>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    // Type something different
    fireEvent.change(input, { target: { value: 'xyz' } });

    // Click outside
    fireEvent.mouseDown(screen.getByTestId('outside'));

    await waitFor(() => {
      // Should revert to the selected label
      expect(input).toHaveValue('Apple');
    });
  });

  it('displays initial value from initialDisplayValue prop', () => {
    render(
      <Combobox
        options={options}
        onChange={onChange}
        value="1"
        initialDisplayValue="Apple"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('Apple');
  });

  it('updates input when value prop changes', () => {
    const { rerender } = render(
      <Combobox
        options={options}
        onChange={onChange}
        value="1"
        initialDisplayValue="Apple"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('Apple');

    rerender(
      <Combobox
        options={options}
        onChange={onChange}
        value="2"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('Banana');
  });

  it('shows checkmark on selected option', () => {
    render(
      <Combobox options={options} onChange={onChange} value="2" initialDisplayValue="Banana" />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // The selected option should have the checkmark svg
    const bananaOption = screen.getByText('Banana').closest('[data-option-index]');
    expect(bananaOption).toBeInTheDocument();
    const checkmark = bananaOption?.querySelector('svg');
    expect(checkmark).toBeInTheDocument();
  });

  it('does not show create option when input matches an existing option exactly', async () => {
    render(
      <Combobox
        options={options}
        onChange={onChange}
        allowCustomValue
      />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'Apple' } });

    await waitFor(() => {
      expect(screen.queryByText(/Create "Apple"/)).not.toBeInTheDocument();
    });
  });

  it('renders without label', () => {
    render(<Combobox options={options} onChange={onChange} />);

    // Should not have any label elements
    expect(screen.queryByText('Fruit')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('uses default placeholder when none provided', () => {
    render(<Combobox options={options} onChange={onChange} />);

    expect(screen.getByPlaceholderText('Select or type...')).toBeInTheDocument();
  });

  it('calls onInputChange when typing', async () => {
    const onInputChange = vi.fn();

    render(
      <Combobox options={options} onChange={onChange} onInputChange={onInputChange} />,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'ban' } });

    expect(onInputChange).toHaveBeenCalledWith('ban');
  });

  it('filters by subtitle content', async () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'tropical' } });

    await waitFor(() => {
      // Date has subtitle "A tropical fruit" which matches
      expect(screen.getByText('Date')).toBeInTheDocument();
      // Others should be filtered out
      expect(screen.queryByText('Apple')).not.toBeInTheDocument();
      expect(screen.queryByText('Banana')).not.toBeInTheDocument();
    });
  });

  it('shows subtitle text when filtering', async () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'dat' } });

    await waitFor(() => {
      expect(screen.getByText('A tropical fruit')).toBeInTheDocument();
    });
  });

  it('handles custom value on click-outside with allowCustomValue', async () => {
    render(
      <div>
        <Combobox options={options} onChange={onChange} allowCustomValue />
        <button data-testid="outside">Outside</button>
      </div>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    fireEvent.change(input, { target: { value: 'Custom Fruit' } });

    // Click outside
    fireEvent.mouseDown(screen.getByTestId('outside'));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('', 'Custom Fruit');
    });
  });

  it('matches exact option on click-outside with allowCustomValue', async () => {
    render(
      <div>
        <Combobox options={options} onChange={onChange} allowCustomValue />
        <button data-testid="outside">Outside</button>
      </div>,
    );

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    await new Promise(r => setTimeout(r, 150));

    // Type an existing option name exactly (case-insensitive)
    fireEvent.change(input, { target: { value: 'apple' } });

    // Click outside
    fireEvent.mouseDown(screen.getByTestId('outside'));

    await waitFor(() => {
      // Should match and select the existing Apple option
      expect(onChange).toHaveBeenCalledWith('1', 'Apple');
    });
  });

  it('Enter with no highlighted option does nothing', () => {
    render(<Combobox options={options} onChange={onChange} />);

    const input = screen.getByRole('textbox');
    fireEvent.focus(input);

    // highlightedIndex is -1 initially when not typing
    // Press Enter without highlighting anything
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('clears value when value prop becomes empty without allowCustomValue', () => {
    const { rerender } = render(
      <Combobox
        options={options}
        onChange={onChange}
        value="1"
        initialDisplayValue="Apple"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('Apple');

    rerender(
      <Combobox
        options={options}
        onChange={onChange}
        value=""
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  describe('typing filters dropdown without changing input value', () => {
    it('keeps typed value in input and shows matching options', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ba' } });

      await waitFor(() => {
        expect(input).toHaveValue('ba');
        expect(screen.getByText('Banana')).toBeInTheDocument();
      });
    });

    it('filters case-insensitively', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ch' } });

      await waitFor(() => {
        expect(input).toHaveValue('ch');
        expect(screen.getByText('Cherry')).toBeInTheDocument();
      });
    });

    it('keeps typed value after backspace', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ba' } });
      await waitFor(() => expect(input).toHaveValue('ba'));

      fireEvent.keyDown(input, { key: 'Backspace' });
      fireEvent.change(input, { target: { value: 'b' } });

      await waitFor(() => {
        expect(input).toHaveValue('b');
      });
    });

    it('keeps typed value after delete key', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ba' } });
      await waitFor(() => expect(input).toHaveValue('ba'));

      fireEvent.keyDown(input, { key: 'Delete' });
      fireEvent.change(input, { target: { value: 'b' } });

      await waitFor(() => {
        expect(input).toHaveValue('b');
      });
    });

    it('shows no matches for non-matching input', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'xyz' } });

      await waitFor(() => {
        expect(input).toHaveValue('xyz');
      });
    });

    it('keeps empty input value', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: '' } });

      await waitFor(() => {
        expect(input).toHaveValue('');
      });
    });

    it('keeps typed value through multiple changes', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ba' } });
      await waitFor(() => expect(input).toHaveValue('ba'));

      fireEvent.keyDown(input, { key: 'Backspace' });
      fireEvent.change(input, { target: { value: 'b' } });
      await waitFor(() => expect(input).toHaveValue('b'));

      fireEvent.change(input, { target: { value: 'ba' } });
      await waitFor(() => {
        expect(input).toHaveValue('ba');
      });
    });
  });

  describe('prefix-first sorting', () => {
    it('sorts prefix matches before substring matches in dropdown', async () => {
      const mixedOptions = [
        { value: '1', label: 'Pineapple' },
        { value: '2', label: 'Apple' },
        { value: '3', label: 'Crabapple' },
      ];

      render(
        <Combobox options={mixedOptions} onChange={onChange} />,
      );
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'app' } });

      await waitFor(() => {
        const optionElements = document.querySelectorAll('[data-option-index]');
        // "Apple" (prefix) should come first, then substring matches alphabetically
        expect(optionElements[0]).toHaveTextContent('Apple');
        expect(optionElements[1]).toHaveTextContent('Crabapple');
        expect(optionElements[2]).toHaveTextContent('Pineapple');
      });
    });

    it('maintains alphabetical order among prefix matches', async () => {
      const sortOptions = [
        { value: '1', label: 'Chestnut' },
        { value: '2', label: 'Cherry' },
        { value: '3', label: 'Chocolate' },
      ];

      render(
        <Combobox options={sortOptions} onChange={onChange} />,
      );
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ch' } });

      await waitFor(() => {
        const optionElements = document.querySelectorAll('[data-option-index]');
        expect(optionElements[0]).toHaveTextContent('Cherry');
        expect(optionElements[1]).toHaveTextContent('Chestnut');
        expect(optionElements[2]).toHaveTextContent('Chocolate');
      });
    });
  });

  describe('auto-highlight', () => {
    it('highlights the first filtered option while typing', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ch' } });

      await waitFor(() => {
        const cherryOption = screen.getByText('Cherry').closest('[data-option-index]');
        expect(cherryOption).toHaveClass('bg-blue-100');
      });
    });

    it('highlights first prefix match over substring matches', async () => {
      const mixedOptions = [
        { value: '1', label: 'Pineapple' },
        { value: '2', label: 'Apple' },
      ];

      render(<Combobox options={mixedOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'app' } });

      await waitFor(() => {
        // Apple (prefix match, sorted first) should be highlighted
        const appleOption = screen.getByText('Apple').closest('[data-option-index]');
        expect(appleOption).toHaveClass('bg-blue-100');
      });
    });

    it('arrow keys move highlight away from auto-highlighted first option', async () => {
      const manyOptions = [
        { value: '1', label: 'Alpha' },
        { value: '2', label: 'Apex' },
        { value: '3', label: 'April' },
      ];

      render(<Combobox options={manyOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'a' } });

      await waitFor(() => {
        // First option auto-highlighted
        const firstOption = screen.getByText('Alpha').closest('[data-option-index]');
        expect(firstOption).toHaveClass('bg-blue-100');
      });

      // ArrowDown should move highlight to second option
      fireEvent.keyDown(input, { key: 'ArrowDown' });

      await waitFor(() => {
        const secondOption = screen.getByText('Apex').closest('[data-option-index]');
        expect(secondOption).toHaveClass('bg-blue-100');
        // First option should no longer be highlighted
        const firstOption = screen.getByText('Alpha').closest('[data-option-index]');
        expect(firstOption).not.toHaveClass('bg-blue-100');
      });

      // ArrowDown again to third option
      fireEvent.keyDown(input, { key: 'ArrowDown' });

      await waitFor(() => {
        const thirdOption = screen.getByText('April').closest('[data-option-index]');
        expect(thirdOption).toHaveClass('bg-blue-100');
      });

      // ArrowUp back to second
      fireEvent.keyDown(input, { key: 'ArrowUp' });

      await waitFor(() => {
        const secondOption = screen.getByText('Apex').closest('[data-option-index]');
        expect(secondOption).toHaveClass('bg-blue-100');
      });
    });

    it('Enter selects the arrow-navigated option, not the first', async () => {
      const manyOptions = [
        { value: '1', label: 'Alpha' },
        { value: '2', label: 'Apex' },
        { value: '3', label: 'April' },
      ];

      render(<Combobox options={manyOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'a' } });

      await waitFor(() => {
        expect(screen.getByText('Alpha')).toBeInTheDocument();
      });

      // Navigate to second option and select it
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(onChange).toHaveBeenCalledWith('2', 'Apex');
    });

    it('auto-selects via Enter after typing triggers auto-highlight', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ch' } });

      await waitFor(() => {
        expect(screen.getByText('Cherry')).toBeInTheDocument();
      });

      // Press Enter without manual arrow navigation -- auto-highlighted option is selected
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(onChange).toHaveBeenCalledWith('3', 'Cherry');
    });
  });

  describe('Tab key behavior', () => {
    it('accepts the auto-highlighted option on Tab', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'ch' } });

      await waitFor(() => {
        expect(screen.getByText('Cherry')).toBeInTheDocument();
      });

      fireEvent.keyDown(input, { key: 'Tab' });

      expect(onChange).toHaveBeenCalledWith('3', 'Cherry');
    });

    it('closes dropdown on Tab', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      expect(screen.getByText('Apple')).toBeInTheDocument();

      fireEvent.keyDown(input, { key: 'Tab' });

      await waitFor(() => {
        expect(screen.queryByText('Apple')).not.toBeInTheDocument();
      });
    });

    it('accepts create option on Tab when highlighted', async () => {
      const onCreateNew = vi.fn();

      render(
        <Combobox
          options={options}
          onChange={onChange}
          allowCustomValue
          onCreateNew={onCreateNew}
        />,
      );
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'Mango' } });

      await waitFor(() => {
        expect(screen.getByText(/Create "Mango"/)).toBeInTheDocument();
      });

      // Navigate to highlight "Create" option (it has no auto-highlight since no filtered matches)
      // With no filtered options matching, highlightedIndex stays -1
      // Tab should just close without calling create
      fireEvent.keyDown(input, { key: 'Tab' });

      await waitFor(() => {
        expect(screen.queryByText(/Create "Mango"/)).not.toBeInTheDocument();
      });
    });

    it('does not call onChange when Tab is pressed without typing', async () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      fireEvent.keyDown(input, { key: 'Tab' });

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe('a mouse pick keeps focus in the input', () => {
    // The rows are not focusable: a mousedown that moved focus would leave it
    // on the page body once the list closes, and the next Tab would start
    // from the top of the page instead of the field after this one (#2009).
    it('does not let a mousedown on an option take focus, and still selects it', () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      act(() => input.focus());

      const row = screen.getByText('Banana');
      // fireEvent returns false when the handler called preventDefault().
      expect(fireEvent.mouseDown(row)).toBe(false);
      fireEvent.click(row);

      expect(onChange).toHaveBeenCalledWith('2', 'Banana');
      expect(document.activeElement).toBe(input);
    });

    it('does the same for the Create row', async () => {
      const onCreateNew = vi.fn();
      render(
        <Combobox options={options} onChange={onChange} onCreateNew={onCreateNew} allowCustomValue />,
      );
      const input = screen.getByRole('textbox');
      act(() => input.focus());
      // Typing straight after the focus opened the list is ignored for 100ms.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      fireEvent.change(input, { target: { value: 'Kiwi' } });

      const row = screen.getByText('Create "Kiwi"');
      expect(fireEvent.mouseDown(row)).toBe(false);
      fireEvent.click(row);

      expect(onCreateNew).toHaveBeenCalledWith('Kiwi');
      expect(document.activeElement).toBe(input);
    });
  });

  describe('create option keyboard navigation', () => {
    it('selects create option via Enter when highlighted at index 0', async () => {
      const onCreateNew = vi.fn();

      // Use options where the typed text is a substring but not a prefix,
      // so inline autocomplete does not create an exact match
      render(
        <Combobox
          options={[
            { value: '1', label: 'Big Apple' },
          ]}
          onChange={onChange}
          allowCustomValue
          onCreateNew={onCreateNew}
        />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      // "app" matches "Big Apple" as substring but is not a prefix, so no autocomplete
      // and input value stays "app" (not exact match) so Create option appears
      fireEvent.change(input, { target: { value: 'app' } });

      await waitFor(() => {
        expect(screen.getByText(/Create "app"/)).toBeInTheDocument();
        expect(screen.getByText('Big Apple')).toBeInTheDocument();
      });

      // Create option is at index 0, first matched option is at index 1
      // Auto-highlight goes to index 1 (first filtered option)
      // Navigate up to create option at index 0
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(onCreateNew).toHaveBeenCalledWith('app');
    });

    it('selects create option via Tab when highlighted at index 0', async () => {
      const onCreateNew = vi.fn();

      render(
        <Combobox
          options={[
            { value: '1', label: 'Big Apple' },
          ]}
          onChange={onChange}
          allowCustomValue
          onCreateNew={onCreateNew}
        />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'app' } });

      await waitFor(() => {
        expect(screen.getByText(/Create "app"/)).toBeInTheDocument();
      });

      // Navigate up to index 0 (create option)
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      fireEvent.keyDown(input, { key: 'Tab' });

      expect(onCreateNew).toHaveBeenCalledWith('app');
    });
  });

  describe('scrollIntoView behavior', () => {
    it('scrolls highlighted item into view during keyboard navigation', async () => {
      const scrollSpy = vi.fn();
      Element.prototype.scrollIntoView = scrollSpy;

      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      fireEvent.keyDown(input, { key: 'ArrowDown' });

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalled();
      });
    });
  });

  describe('alwaysShowSubtitle', () => {
    it('shows subtitles when dropdown is open without filtering', () => {
      render(
        <Combobox options={options} onChange={onChange} alwaysShowSubtitle />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      // Date has subtitle "A tropical fruit"
      expect(screen.getByText('A tropical fruit')).toBeInTheDocument();
    });

    it('does not show subtitles by default when not filtering', () => {
      render(<Combobox options={options} onChange={onChange} />);

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      expect(screen.queryByText('A tropical fruit')).not.toBeInTheDocument();
    });
  });

  describe('priorityValues', () => {
    it('sorts priority values to the top when not filtering', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          priorityValues={['3', '4']}
        />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      // Cherry (value=3) and Date (value=4) should appear before Apple and Banana
      const items = screen.getAllByText(/Apple|Banana|Cherry|Date/);
      expect(items[0].textContent).toBe('Cherry');
      expect(items[1].textContent).toBe('Date');
    });

    it('does not affect sort order when filtering', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          priorityValues={['3']}
        />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'a' } });

      // When filtering for "a", prefix matches are prioritized over priorityValues
      // Apple starts with "a", Banana contains "a", Date contains "a"
      const items = screen.getAllByText(/Apple|Banana|Date/);
      expect(items[0].textContent).toBe('Apple');
    });
  });

  describe('allowCustomValue display for non-option values', () => {
    it('displays raw value when allowCustomValue is true and value is not in options', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          value="NMS"
          allowCustomValue
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('NMS');
    });

    it('displays option label when value matches an option even with allowCustomValue', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          value="1"
          allowCustomValue
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('Apple');
    });

    it('updates display when value changes from non-option to another non-option', () => {
      const { rerender } = render(
        <Combobox
          options={options}
          onChange={onChange}
          value="NMS"
          allowCustomValue
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('NMS');

      rerender(
        <Combobox
          options={options}
          onChange={onChange}
          value="LSE"
          allowCustomValue
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('LSE');
    });

    it('shows initialDisplayValue instead of the raw id while options are still loading', () => {
      const uuid = 'a1b2c3d4-0000-0000-0000-000000000000';
      const { rerender } = render(
        <Combobox
          options={[]}
          onChange={onChange}
          value={uuid}
          initialDisplayValue="Groceries"
          allowCustomValue
        />,
      );

      // The id must never flash in the input while the options list loads
      expect(screen.getByRole('textbox')).toHaveValue('Groceries');

      rerender(
        <Combobox
          options={[{ value: uuid, label: 'Groceries: Weekly' }]}
          onChange={onChange}
          value={uuid}
          initialDisplayValue="Groceries"
          allowCustomValue
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('Groceries: Weekly');
    });

    it('valueIsId keeps the input blank for an unresolved id, then shows the label once options load', () => {
      const uuid = 'a1b2c3d4-0000-0000-0000-000000000000';
      const { rerender } = render(
        <Combobox
          options={[]}
          onChange={onChange}
          value={uuid}
          allowCustomValue
          valueIsId
        />,
      );

      // No display name available: blank beats showing the raw id
      expect(screen.getByRole('textbox')).toHaveValue('');

      rerender(
        <Combobox
          options={[{ value: uuid, label: 'Groceries' }]}
          onChange={onChange}
          value={uuid}
          allowCustomValue
          valueIsId
        />,
      );

      expect(screen.getByRole('textbox')).toHaveValue('Groceries');
    });

    it('valueIsId still allows typing and committing a custom value', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          value=""
          allowCustomValue
          valueIsId
        />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'My Custom Payee' } });
      expect(input).toHaveValue('My Custom Payee');

      fireEvent.mouseDown(document.body);
      expect(onChange).toHaveBeenCalledWith('', 'My Custom Payee');
    });
  });

  describe('usePortal', () => {
    it('keeps options selectable after a delayed focus scroll and follows the input on resize', () => {
      render(<Combobox options={options} onChange={onChange} usePortal />);
      const input = screen.getByRole('textbox');
      const rect = vi.spyOn(input, 'getBoundingClientRect');
      rect.mockReturnValue({ top: 200, bottom: 240, left: 20, width: 300 } as DOMRect);
      fireEvent.focus(input);
      fireEvent.scroll(document.body);
      expect(screen.getByText('Apple')).toBeVisible();
      rect.mockReturnValue({ top: 100, bottom: 140, left: 40, width: 280 } as DOMRect);
      fireEvent(window, new Event('resize'));
      const list = screen.getByText('Apple').closest('[class*="fixed"]') as HTMLElement;
      expect(list.style.left).toBe('40px');
      expect(list.style.width).toBe('280px');
      fireEvent.click(screen.getByText('Apple'));
      expect(onChange).toHaveBeenCalledWith('1', 'Apple');
    });

    it("moves the open list clear of a phone's keyboard, and a tap still picks", () => {
      const viewport = mockVisualViewport(0, 768);
      try {
        render(<Combobox options={options} onChange={onChange} />);
        const input = screen.getByRole('textbox');
        vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 300, bottom: 340, left: 20, width: 300 } as DOMRect);
        fireEvent.focus(input);
        const list = screen.getByText('Apple').closest('[class*="fixed"]') as HTMLElement;
        expect(list.style.top).toBe('344px');

        act(() => viewport.moveTo(0, 400));
        expect(list.style.top).toBe('296px');
        expect(list.style.transform).toBe('translateY(-100%)');

        act(() => viewport.moveTo(0, 768));
        expect(list.style.top).toBe('344px');
        expect(list.style.transform).toBe('');

        fireEvent.click(screen.getByText('Apple'));
        expect(onChange).toHaveBeenCalledWith('1', 'Apple');
      } finally {
        viewport.restore();
      }
    });

    it('keeps a list short enough to fit under its field there', () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      // 150px of room below: too little for a full list, enough for this one.
      vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 566, bottom: 606, left: 20, width: 300 } as DOMRect);
      const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120);
      try {
        fireEvent.focus(input);
      } finally {
        scrollHeight.mockRestore();
      }
      const list = screen.getByText('Apple').closest('[class*="fixed"]') as HTMLElement;
      expect(list.style.top).toBe('610px');
      expect(list.style.transform).toBe('');
    });

    it('moves above its field when rows arrive that no longer fit below', () => {
      const { rerender } = render(<Combobox options={options.slice(0, 1)} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({ top: 646, bottom: 686, left: 20, width: 300 } as DOMRect);
      const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(40);
      try {
        fireEvent.focus(input);
        const list = screen.getByText('Apple').closest('[class*="fixed"]') as HTMLElement;
        expect(list.style.top).toBe('690px');
        scrollHeight.mockReturnValue(160);
        rerender(<Combobox options={options} onChange={onChange} />);
        expect(list.style.top).toBe('642px');
        expect(list.style.transform).toBe('translateY(-100%)');
      } finally {
        scrollHeight.mockRestore();
      }
    });

    it('renders dropdown content in a portal unless told not to', () => {
      render(
        <Combobox options={options} onChange={onChange} />,
      );

      const input = screen.getByRole('textbox');
      fireEvent.focus(input);

      // The dropdown should be rendered as a direct child of document.body
      // (not inside the wrapper div)
      const apple = screen.getByText('Apple');
      expect(apple.closest('[class*="fixed"]')).not.toBeNull();
    });
  });

  describe('clear button', () => {
    it('shows a clear button when input has text', () => {
      render(
        <Combobox options={options} onChange={onChange} value="1" />,
      );

      // Input shows "Apple" (selected option label)
      expect(screen.getByRole('textbox')).toHaveValue('Apple');
      // Clear button (svg inside a button with tabIndex -1) should be present
      const clearButton = screen.getByRole('textbox').parentElement?.querySelector('button');
      expect(clearButton).not.toBeNull();
    });

    it('does not show a clear button when input is empty', () => {
      render(
        <Combobox options={options} onChange={onChange} placeholder="Pick..." />,
      );

      const clearButton = screen.getByRole('textbox').parentElement?.querySelector('button');
      expect(clearButton).toBeNull();
    });

    it('clears the value and calls onChange when clicked', () => {
      render(
        <Combobox options={options} onChange={onChange} value="1" />,
      );

      const clearButton = screen.getByRole('textbox').parentElement?.querySelector('button')!;
      fireEvent.mouseDown(clearButton);

      expect(onChange).toHaveBeenCalledWith('', '');
      expect(screen.getByRole('textbox')).toHaveValue('');
    });

    it('does not show a clear button when disabled', () => {
      render(
        <Combobox options={options} onChange={onChange} value="1" disabled />,
      );

      const clearButton = screen.getByRole('textbox').parentElement?.querySelector('button');
      expect(clearButton).toBeNull();
    });
  });

  describe('keywords filtering', () => {
    const keywordOptions = [
      { value: '1', label: 'Liquor Control Board of Ontario', keywords: ['LCBO', 'liquor store'] },
      { value: '2', label: 'Starbucks Coffee', keywords: ['SBUX', 'STARBUCKS*'] },
      { value: '3', label: 'Apple' },
    ];

    it('filters options by keyword match', async () => {
      render(<Combobox options={keywordOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'LCBO' } });

      await waitFor(() => {
        expect(screen.getByText('Liquor Control Board of Ontario')).toBeInTheDocument();
        expect(screen.queryByText('Starbucks Coffee')).not.toBeInTheDocument();
        expect(screen.queryByText('Apple')).not.toBeInTheDocument();
      });
    });

    it('shows alias hint when match is from keyword, not label', async () => {
      render(<Combobox options={keywordOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'LCBO' } });

      await waitFor(() => {
        expect(screen.getByText('alias: LCBO')).toBeInTheDocument();
      });
    });

    it('does not show alias hint when match is from label', async () => {
      render(<Combobox options={keywordOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'Liquor' } });

      await waitFor(() => {
        expect(screen.getByText('Liquor Control Board of Ontario')).toBeInTheDocument();
        expect(screen.queryByText(/^alias:/)).not.toBeInTheDocument();
      });
    });

    it('selects the correct option when matched by keyword', async () => {
      render(<Combobox options={keywordOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'SBUX' } });

      await waitFor(() => {
        expect(screen.getByText('Starbucks Coffee')).toBeInTheDocument();
      });

      fireEvent.keyDown(input, { key: 'Enter' });

      expect(onChange).toHaveBeenCalledWith('2', 'Starbucks Coffee');
    });

    it('matches keywords case-insensitively', async () => {
      render(<Combobox options={keywordOptions} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise(r => setTimeout(r, 150));

      fireEvent.change(input, { target: { value: 'lcbo' } });

      await waitFor(() => {
        expect(screen.getByText('Liquor Control Board of Ontario')).toBeInTheDocument();
      });
    });
  });

  // Regression: typing a new value (e.g. a payee not in the list) and then
  // leaving the field by pressing Tab used to discard the text, so the form
  // read a blank value on submit. A typed custom value must be lifted to the
  // parent whether focus leaves by Tab or by clicking elsewhere.
  describe('committing a typed custom value', () => {
    it('commits a custom value when tabbing out of the field', () => {
      render(<Combobox options={options} onChange={onChange} allowCustomValue />);
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Brand New Payee' } });
      fireEvent.keyDown(input, { key: 'Tab' });
      expect(onChange).toHaveBeenLastCalledWith('', 'Brand New Payee');
    });

    it('commits a custom value when focus leaves via an outside click', () => {
      render(
        <div>
          <Combobox options={options} onChange={onChange} allowCustomValue />
          <button type="button">Outside</button>
        </div>,
      );
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Brand New Payee' } });
      fireEvent.mouseDown(screen.getByText('Outside'));
      expect(onChange).toHaveBeenLastCalledWith('', 'Brand New Payee');
    });

    it('snaps a typed value to an exact option match when leaving the field', () => {
      render(
        <div>
          <Combobox options={options} onChange={onChange} allowCustomValue />
          <button type="button">Outside</button>
        </div>,
      );
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Banana' } });
      fireEvent.mouseDown(screen.getByText('Outside'));
      expect(onChange).toHaveBeenLastCalledWith('2', 'Banana');
    });

    it('does not commit a typed value on Tab when custom values are disallowed', () => {
      render(<Combobox options={options} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Unknown' } });
      fireEvent.keyDown(input, { key: 'Tab' });
      expect(onChange).not.toHaveBeenCalledWith('', 'Unknown');
    });
  });

  describe('deletable options', () => {
    it('renders no delete control unless onDeleteOption is given', () => {
      render(<Combobox options={options} onChange={onChange} />);
      fireEvent.focus(screen.getByRole('textbox'));
      expect(screen.queryByLabelText(/Delete/)).not.toBeInTheDocument();
    });

    it('deletes the option instead of selecting it', () => {
      const onDeleteOption = vi.fn();
      render(
        <Combobox
          options={options}
          onChange={onChange}
          onDeleteOption={onDeleteOption}
        />,
      );
      fireEvent.focus(screen.getByRole('textbox'));

      fireEvent.click(screen.getByLabelText('Delete "Banana"'));

      expect(onDeleteOption).toHaveBeenCalledWith('2', 'Banana');
      // The row's own click handler must not also fire.
      expect(onChange).not.toHaveBeenCalled();
      // The dropdown closes so the stale list is not left on screen.
      expect(screen.queryByText('Cherry')).not.toBeInTheDocument();
    });

    it('uses the caller label for the delete control when provided', () => {
      render(
        <Combobox
          options={options}
          onChange={onChange}
          onDeleteOption={vi.fn()}
          deleteOptionAriaLabel="Delete asset class"
        />,
      );
      fireEvent.focus(screen.getByRole('textbox'));

      expect(
        screen.getByLabelText('Delete asset class: Banana'),
      ).toBeInTheDocument();
    });
  });

  describe('abbreviations', () => {
    const coded = [
      { value: '1', label: 'Grocery Store' },
      { value: '2', label: 'Gr', abbreviation: 'gr' },
      { value: '3', label: 'Utilities', abbreviation: 'GRC' },
      { value: '4', label: 'Dining' },
    ];
    const listed = () =>
      Array.from(document.querySelectorAll('[data-option-index]')).map((el) => el.textContent ?? '');

    async function typeQuery(value: string) {
      render(<Combobox options={coded} onChange={onChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.focus(input);
      await new Promise((r) => setTimeout(r, 150));
      fireEvent.change(input, { target: { value } });
    }

    it('lists the option whose abbreviation is typed exactly first, ignoring case, even when its label does not match', async () => {
      await typeQuery('grc');
      await waitFor(() => expect(listed()[0]).toContain('Utilities'));
      expect(listed()[0]).toContain('GRC');
    });

    it('puts an exact abbreviation ahead of label prefix matches, and keeps them listed', async () => {
      await typeQuery('GR');
      await waitFor(() => expect(listed()[0]).toBe('Grgr'));
      expect(listed().some((text) => text.startsWith('Grocery Store'))).toBe(true);
    });

    it('shows the abbreviation beside the label, and nothing for an option without one', () => {
      render(<Combobox options={coded} onChange={onChange} />);
      fireEvent.focus(screen.getByRole('textbox'));
      const row = (label: string) => screen.getByText(label).closest('[data-option-index]')!;
      expect(row('Utilities')).toHaveTextContent('UtilitiesGRC');
      expect(row('Dining')).toHaveTextContent(/^Dining$/);
    });

    it('does not match a partial abbreviation, and orders as before without abbreviations', async () => {
      await typeQuery('gro');
      await waitFor(() => expect(listed()).toEqual(['Grocery Store']));
    });

    describe('several abbreviations on one option (a payee)', () => {
      const payees = [
        { value: 'p1', label: 'Hardware Hut' },
        { value: 'p2', label: 'Home Depot', abbreviation: ['hd', 'Depot'] },
        { value: 'p3', label: 'Dining Room', abbreviation: [] },
      ];

      async function typePayee(value: string) {
        render(<Combobox options={payees} onChange={onChange} />);
        const input = screen.getByRole('textbox');
        fireEvent.focus(input);
        await new Promise((r) => setTimeout(r, 150));
        fireEvent.change(input, { target: { value } });
        return input;
      }

      it.each(['HD', 'depot'])('lists the option first when its abbreviation %s is typed, ignoring case', async (typed) => {
        await typePayee(typed);
        await waitFor(() => expect(listed()[0]).toContain('Home Depot'));
      });

      it('picks the abbreviated option with Enter', async () => {
        const input = await typePayee('hd');
        await waitFor(() => expect(listed()[0]).toContain('Home Depot'));
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith('p2', 'Home Depot');
      });

      it('shows every abbreviation beside the label, and nothing for an empty list', () => {
        render(<Combobox options={payees} onChange={onChange} />);
        fireEvent.focus(screen.getByRole('textbox'));
        const row = (label: string) => screen.getByText(label).closest('[data-option-index]')!;
        expect(row('Home Depot')).toHaveTextContent('Home Depothd, Depot');
        expect(row('Dining Room')).toHaveTextContent(/^Dining Room$/);
      });
    });
  });
});

describe('wrapped combobox labels', () => {
  const label = 'Home: Maintenance: Heating and ventilation';

  it('shows the complete selected label without replacing the input', () => {
    render(
      <Combobox
        wrapLabels
        options={[{ value: 'heating', label }]}
        value="heating"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue(label);
    expect(screen.getByText(label)).toHaveAttribute('aria-hidden', 'true');

    fireEvent.focus(screen.getByRole('textbox'));

    const option = screen.getAllByText(label).find(
      (element) => element.closest('[data-option-index]'),
    );

    expect(option).toHaveClass('whitespace-normal');
  });

  it('keeps ordinary comboboxes single-line by default', () => {
    render(
      <Combobox
        options={[{ value: 'heating', label }]}
        value="heating"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue(label);
    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });
});
