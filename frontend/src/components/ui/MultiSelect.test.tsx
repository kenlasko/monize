import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { mockVisualViewport } from '@/test/visual-viewport';
import { MultiSelect, MultiSelectOption } from '@/components/ui/MultiSelect';

const touch = vi.hoisted(() => ({ current: false }));
vi.mock('@/lib/touch-device', () => ({ isTouchDevice: () => touch.current }));

const flatOptions: MultiSelectOption[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
];

const hierarchicalOptions: MultiSelectOption[] = [
  {
    value: 'food',
    label: 'Food',
    children: [
      { value: 'fruit', label: 'Fruit', parentId: 'food' },
      { value: 'meat', label: 'Meat', parentId: 'food' },
    ],
  },
  {
    value: 'transport',
    label: 'Transport',
    children: [
      { value: 'bus', label: 'Bus', parentId: 'transport' },
      { value: 'train', label: 'Train', parentId: 'transport' },
    ],
  },
];

describe('MultiSelect', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("draws an option's icon between its checkbox and its label", () => {
    render(
      <MultiSelect
        placeholder="Choose"
        options={[{ value: 'a', label: 'Alpha', icon: <span data-testid="alpha-icon">A</span> }]}
        value={[]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText('Choose'));
    const icon = screen.getByTestId('alpha-icon');
    expect(icon.parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(icon.closest('label')).toHaveTextContent('Alpha');
  });

  it('renders with label and placeholder', () => {
    render(
      <MultiSelect
        label="Categories"
        placeholder="Choose categories"
        options={flatOptions}
        value={[]}
        onChange={onChange}
      />,
    );

    expect(screen.getByText('Categories')).toBeInTheDocument();
    expect(screen.getByText('Choose categories')).toBeInTheDocument();
  });

  it('shows selected count in trigger when multiple items selected', () => {
    render(
      <MultiSelect options={flatOptions} value={['a', 'b']} onChange={onChange} />,
    );

    expect(screen.getByText('2 selected')).toBeInTheDocument();
  });

  it('shows single option label when one item is selected', () => {
    render(
      <MultiSelect options={flatOptions} value={['b']} onChange={onChange} />,
    );

    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  it('opens dropdown and shows options when clicked', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText('Gamma')).toBeInTheDocument();
  });

  it('toggles selection when checkbox is clicked', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]); // Click Alpha

    expect(onChange).toHaveBeenCalledWith(['a']);
  });

  it('removes item from selection when unchecked', () => {
    render(
      <MultiSelect options={flatOptions} value={['a', 'b']} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    // Find the Alpha checkbox (first one)
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]); // Uncheck Alpha

    expect(onChange).toHaveBeenCalledWith(['b']);
  });

  it('filters options with search input', async () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'alp' } });

    await waitFor(() => {
      expect(screen.getByText('Alpha')).toBeInTheDocument();
      expect(screen.queryByText('Beta')).not.toBeInTheDocument();
      expect(screen.queryByText('Gamma')).not.toBeInTheDocument();
    });
  });

  it('shows "No options found" when search has no results', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'zzz' } });

    expect(screen.getByText('No options found')).toBeInTheDocument();
  });

  it('selects all visible options with Select All button', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(screen.getByText('Select All'));

    expect(onChange).toHaveBeenCalledWith(['a', 'b', 'c']);
  });

  it('clears all visible options with Clear button', () => {
    render(
      <MultiSelect options={flatOptions} value={['a', 'b', 'c']} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(screen.getByText('Clear'));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('handles hierarchical options - toggling parent selects children', () => {
    render(
      <MultiSelect options={hierarchicalOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    // Find the Food parent checkbox
    const checkboxes = screen.getAllByRole('checkbox');
    // Order: Food, Fruit, Meat, Transport, Bus, Train
    fireEvent.click(checkboxes[0]); // Click Food

    expect(onChange).toHaveBeenCalledWith(expect.arrayContaining(['food', 'fruit', 'meat']));
  });

  it('shows error message when error prop is provided', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} error="At least one required" />,
    );

    expect(screen.getByText('At least one required')).toBeInTheDocument();
  });

  it('is disabled when disabled prop is true', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} disabled />,
    );

    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
  });

  it('does not open dropdown when disabled and clicked', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} disabled />,
    );

    // The button is disabled so the click won't fire, but the inline guard
    // `!disabled && setIsOpen` should also prevent opening.
    const button = screen.getByRole('button');
    fireEvent.click(button);

    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('renders without label when label prop is omitted', () => {
    const { container } = render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    expect(container.querySelector('label')).toBeNull();
  });

  it('hides search input when showSearch is false', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} showSearch={false} />,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(screen.queryByPlaceholderText('Search...')).not.toBeInTheDocument();
    // Options are still displayed
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  it('shows placeholder text when no items are selected', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} placeholder="Pick one" />,
    );

    expect(screen.getByText('Pick one')).toBeInTheDocument();
  });

  it('shows "1 selected" when selected value does not match any option', () => {
    render(
      <MultiSelect options={flatOptions} value={['unknown']} onChange={onChange} />,
    );

    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('clears search text via the clear button inside the search input', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'alp' } });

    // The X clear button should appear
    const _clearBtn = screen.getAllByRole('button').find(
      (b) => !b.getAttribute('type') || b.getAttribute('type') === 'button',
    );
    // Find the svg-only clear button (it renders after the search input)
    const allButtons = screen.getAllByRole('button');
    // The clear-search button is the last button inside the dropdown area
    const clearSearchBtn = allButtons.find((b) => b.className.includes('absolute'));
    expect(clearSearchBtn).toBeDefined();
    fireEvent.click(clearSearchBtn!);

    expect(searchInput).toHaveValue('');
    // All options should be visible again after clearing
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  it('shows parent label context when searching hierarchical options', async () => {
    render(
      <MultiSelect options={hierarchicalOptions} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'fruit' } });

    await waitFor(() => {
      expect(screen.getByText('Fruit')).toBeInTheDocument();
      // Parent label "Food" should appear as context
      expect(screen.getByText(/food/i)).toBeInTheDocument();
    });
  });

  it('shows "No options found" with onCreateNew available still shows create button', () => {
    const onCreateNew = vi.fn();
    render(
      <MultiSelect
        options={flatOptions}
        value={[]}
        onChange={onChange}
        onCreateNew={onCreateNew}
        createNewLabel="Add category"
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    // Search for something that returns no results
    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'zzz' } });

    expect(screen.getByText('No options found')).toBeInTheDocument();
    expect(screen.getByText('Add category')).toBeInTheDocument();
  });

  it('calls onCreateNew and closes dropdown when create button clicked', () => {
    const onCreateNew = vi.fn();
    render(
      <MultiSelect
        options={flatOptions}
        value={[]}
        onChange={onChange}
        onCreateNew={onCreateNew}
        createNewLabel="Create new..."
      />,
    );

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('Create new...')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Create new...'));

    expect(onCreateNew).toHaveBeenCalledOnce();
    // Dropdown should have closed
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('shows "No options found" when no options and no onCreateNew', () => {
    render(
      <MultiSelect options={[]} value={[]} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('No options found')).toBeInTheDocument();
  });

  it('unchecks parent and all descendants when parent is deselected', () => {
    render(
      <MultiSelect
        options={hierarchicalOptions}
        value={['food', 'fruit', 'meat']}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    const checkboxes = screen.getAllByRole('checkbox');
    // Order: Food(0), Fruit(1), Meat(2), Transport(3), Bus(4), Train(5)
    fireEvent.click(checkboxes[0]); // Uncheck Food (currently selected)

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('shows indeterminate state when only some children are selected', () => {
    // Render with only one child selected - parent should be indeterminate
    render(
      <MultiSelect
        options={hierarchicalOptions}
        value={['fruit']} // only fruit, not meat
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    const checkboxes = screen.getAllByRole('checkbox');
    // Food checkbox (index 0) should be indeterminate
    expect((checkboxes[0] as HTMLInputElement).indeterminate).toBe(true);
  });

  it('adds parent when all children become selected via child toggle', () => {
    // Start with fruit selected, now select meat → parent food should also be added
    render(
      <MultiSelect
        options={hierarchicalOptions}
        value={['fruit']}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    const checkboxes = screen.getAllByRole('checkbox');
    // Meat is index 2
    fireEvent.click(checkboxes[2]); // Select Meat

    expect(onChange).toHaveBeenCalledWith(expect.arrayContaining(['fruit', 'meat', 'food']));
  });

  it('removes parent when a child is deselected (not all children selected)', () => {
    // Start with all food children + parent selected; deselect one child
    render(
      <MultiSelect
        options={hierarchicalOptions}
        value={['food', 'fruit', 'meat']}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button'));

    const checkboxes = screen.getAllByRole('checkbox');
    // Fruit is index 1
    fireEvent.click(checkboxes[1]); // Deselect Fruit

    const result = onChange.mock.calls[0][0] as string[];
    expect(result).toContain('meat');
    expect(result).not.toContain('fruit');
    expect(result).not.toContain('food'); // parent removed
  });

  it('closes dropdown and clears search on click outside', async () => {
    render(
      <div>
        <MultiSelect options={flatOptions} value={[]} onChange={onChange} />
        <div data-testid="outside">Outside</div>
      </div>,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'alp' } });
    expect(screen.getByText('Alpha')).toBeInTheDocument();

    await act(async () => {
      fireEvent.mouseDown(screen.getByTestId('outside'));
    });

    await waitFor(() => {
      expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    });
  });

  it('stays open and follows its trigger when the page scrolls or resizes', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );
    const trigger = screen.getByRole('button');
    const rect = vi.spyOn(trigger, 'getBoundingClientRect');
    rect.mockReturnValue({ top: 200, bottom: 240, left: 20, width: 300 } as DOMRect);
    fireEvent.click(trigger);
    const menu = screen.getByText('Alpha').closest('.fixed') as HTMLElement;
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'Al' } });
    expect(menu.style.top).toBe('244px');

    rect.mockReturnValue({ top: 100, bottom: 140, left: 20, width: 300 } as DOMRect);
    fireEvent.scroll(document.documentElement);
    expect(menu.style.top).toBe('144px');

    rect.mockReturnValue({ top: 60, bottom: 100, left: 20, width: 280 } as DOMRect);
    fireEvent(window, new Event('resize'));
    expect(menu.style.top).toBe('104px');
    expect(menu.style.width).toBe('280px');
    expect(screen.getByPlaceholderText('Search...')).toHaveValue('Al');

    fireEvent.click(screen.getByText('Alpha'));
    expect(onChange).toHaveBeenCalledWith(['a']);
  });

  it("moves the open list clear of a phone's keyboard", () => {
    const viewport = mockVisualViewport(0, 768);
    try {
      render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
      const trigger = screen.getByRole('button');
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ top: 300, bottom: 340, left: 20, width: 300 } as DOMRect);
      fireEvent.click(trigger);
      const menu = screen.getByText('Alpha').closest('.fixed') as HTMLElement;
      act(() => viewport.moveTo(0, 400));
      expect(menu.style.top).toBe('296px');
      expect(menu.style.transform).toBe('translateY(-100%)');
      expect(menu.style.maxHeight).toBe('288px');
    } finally {
      viewport.restore();
    }
  });

  it('focuses the search box for a mouse, and leaves the keyboard down for a finger', () => {
    // Opened, closed and opened again: the first open has no box to focus yet.
    const reopen = () => {
      const trigger = screen.getByRole('button');
      fireEvent.click(trigger);
      fireEvent.click(trigger);
      fireEvent.click(trigger);
    };
    const { unmount } = render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
    reopen();
    expect(screen.getByPlaceholderText('Search...')).toHaveFocus();
    unmount();

    touch.current = true;
    try {
      render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
      reopen();
      expect(screen.getByPlaceholderText('Search...')).not.toHaveFocus();
    } finally {
      touch.current = false;
    }
  });

  it('closes dropdown when trigger is clicked a second time (toggle off)', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    // This also implicitly validates that re-opening works after the same trigger
    const trigger = screen.getByRole('button');
    fireEvent.click(trigger); // open
    expect(screen.getByText('Alpha')).toBeInTheDocument();

    fireEvent.click(trigger); // close via toggle
    expect(screen.queryByPlaceholderText('Search...')).not.toBeInTheDocument();
  });

  it('toggles dropdown closed when trigger is clicked again', () => {
    render(
      <MultiSelect options={flatOptions} value={[]} onChange={onChange} />,
    );

    const trigger = screen.getByRole('button');
    fireEvent.click(trigger);
    expect(screen.getByText('Alpha')).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });

  it('only removes visible (filtered) options on Clear when search is active', () => {
    render(
      <MultiSelect options={flatOptions} value={['a', 'b', 'c']} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    // Search to filter down to only Beta
    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'beta' } });

    fireEvent.click(screen.getByText('Clear'));

    // Only 'b' (Beta) should be removed; 'a' and 'c' should remain
    expect(onChange).toHaveBeenCalledWith(['a', 'c']);
  });

  it('only adds visible (filtered) options on Select All when search is active', () => {
    render(
      <MultiSelect options={flatOptions} value={['c']} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole('button'));

    const searchInput = screen.getByPlaceholderText('Search...');
    fireEvent.change(searchInput, { target: { value: 'alpha' } });

    fireEvent.click(screen.getByText('Select All'));

    // Only 'a' (Alpha) should be added; 'c' should be preserved
    expect(onChange).toHaveBeenCalledWith(expect.arrayContaining(['a', 'c']));
    expect(onChange).not.toHaveBeenCalledWith(expect.arrayContaining(['b']));
  });

  describe('sizeToLongestOption', () => {
    /**
     * The trigger is as wide as whatever is selected unless something wider
     * anchors it, so picking a long-named security stretched the report's
     * toolbar and picking a short one shrank it back. The sizer is invisible
     * zero-height copies of the widest labels inside the button: they set the
     * intrinsic width once, from the options, and the selection cannot move it.
     */
    it('renders an invisible sizer holding the longest option labels', () => {
      render(
        <MultiSelect
          options={[
            { value: 'a', label: 'AB' },
            { value: 'b', label: 'A very long security name indeed' },
            { value: 'c', label: 'Mid-length name' },
          ]}
          value={[]}
          onChange={onChange}
          placeholder="Pick..."
          sizeToLongestOption
        />,
      );

      const sizer = screen.getByTestId('multiselect-sizer');
      expect(sizer).toHaveAttribute('aria-hidden', 'true');
      expect(sizer.className).toContain('h-0');
      expect(sizer.className).toContain('overflow-hidden');
      const labels = [...sizer.querySelectorAll('[data-sizer]')].map((node) =>
        node.getAttribute('data-sizer'),
      );
      expect(labels).toContain('A very long security name indeed');
      // Via CSS content, never as DOM text: text nodes would duplicate every
      // option label for text queries, find-in-page, and any tooling that
      // reads textContent -- 37 report tests found that out at once.
      expect(sizer.textContent).toBe('');
    });

    it('does not duplicate option labels as queryable text', () => {
      render(
        <MultiSelect
          options={[{ value: 'a', label: 'Unique Option Label' }]}
          value={[]}
          onChange={onChange}
          sizeToLongestOption
        />,
      );
      // Closed dropdown: the label must appear zero times as text.
      expect(screen.queryByText('Unique Option Label')).not.toBeInTheDocument();
    });

    it('includes group children in the sizer, since they are options too', () => {
      render(
        <MultiSelect
          options={[
            {
              value: 'region',
              label: 'Region',
              children: [
                {
                  value: 'idx',
                  label: 'The longest index name in the whole catalog',
                  parentId: 'region',
                },
              ],
            },
          ]}
          value={[]}
          onChange={onChange}
          sizeToLongestOption
        />,
      );
      const labels = [
        ...screen
          .getByTestId('multiselect-sizer')
          .querySelectorAll('[data-sizer]'),
      ].map((node) => node.getAttribute('data-sizer'));
      expect(labels).toContain('The longest index name in the whole catalog');
    });

    /**
     * The sizer's copies never wrap, so an uncapped one makes the trigger's
     * MINIMUM width the longest label: no ancestor can shrink the control, and
     * a security whose name is wider than a phone carried the report's whole
     * toolbar off the right of the screen. The cap is a definite length, so it
     * clamps that intrinsic contribution; a percentage would not, because the
     * width it resolves against is the one being computed.
     */
    it('caps each sizer copy against the viewport so the trigger can still shrink', () => {
      render(
        <MultiSelect
          options={[
            {
              value: 'a',
              label:
                'VERYLONGSYMBOL - A security whose name is wider than any phone screen',
            },
          ]}
          value={[]}
          onChange={onChange}
          sizeToLongestOption
        />,
      );

      const copies = [
        ...screen.getByTestId('multiselect-sizer').querySelectorAll('[data-sizer]'),
      ];
      expect(copies.length).toBeGreaterThan(0);
      for (const copy of copies) {
        expect(copy.className).toContain('max-w-[calc(100vw-12rem)]');
        // The cap only works while the copy refuses to wrap -- a wrapping copy
        // would size the trigger to a word instead of to the label.
        expect(copy.className).toContain('whitespace-nowrap');
      }
    });

    it('renders no sizer by default, leaving other call sites untouched', () => {
      render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
      expect(screen.queryByTestId('multiselect-sizer')).not.toBeInTheDocument();
    });
  });

  describe('separatorAfter', () => {
    // The rule is drawn on the row *below* the boundary, so it cannot survive
    // as a stray line when the rows on one side of it stop being rendered.
    const ruleClass = 'border-t';
    const groupedOptions: MultiSelectOption[] = [
      { value: 'a', label: 'Alpha', separatorAfter: true },
      { value: 'b', label: 'Beta' },
      { value: 'c', label: 'Gamma' },
    ];
    const rowFor = (label: string) => screen.getByText(label).closest('label')!;

    it('rules the row after the marked option, and no other row', () => {
      render(<MultiSelect options={groupedOptions} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));

      expect(rowFor('Beta').className).toContain(ruleClass);
      expect(rowFor('Alpha').className).not.toContain(ruleClass);
      expect(rowFor('Gamma').className).not.toContain(ruleClass);
    });

    it('draws no rule when the marked option is the last one left', () => {
      render(
        <MultiSelect
          options={[{ value: 'a', label: 'Alpha', separatorAfter: true }]}
          value={[]}
          onChange={onChange}
        />,
      );
      fireEvent.click(screen.getByRole('button'));

      expect(rowFor('Alpha').className).not.toContain(ruleClass);
    });

    it('drops the rule while searching, where the boundary no longer holds', () => {
      render(<MultiSelect options={groupedOptions} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));
      fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'a' } });

      // Alpha, Beta and Gamma all match 'a', so the rows are the same three --
      // only the grouping they were in has gone.
      expect(rowFor('Beta').className).not.toContain(ruleClass);
    });

    it('leaves an unmarked list with no rules at all', () => {
      render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));

      for (const label of ['Alpha', 'Beta', 'Gamma']) {
        expect(rowFor(label).className).not.toContain(ruleClass);
      }
    });
  });

  describe('group', () => {
    const sectioned: MultiSelectOption[] = [
      { value: 'a', label: 'Alpha', group: 'Favourites' },
      { value: 'b', label: 'Beta', group: 'Other accounts' },
      { value: 'c', label: 'Gamma', group: 'Other accounts' },
    ];

    it('draws one heading above each run of options sharing a group', () => {
      render(<MultiSelect options={sectioned} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));

      expect(screen.getAllByText('Favourites')).toHaveLength(1);
      expect(screen.getAllByText('Other accounts')).toHaveLength(1);
      const text = screen.getByText('Favourites').parentElement!.textContent!;
      expect(text.indexOf('Favourites')).toBeLessThan(text.indexOf('Alpha'));
      expect(text.indexOf('Alpha')).toBeLessThan(text.indexOf('Other accounts'));
      expect(text.indexOf('Other accounts')).toBeLessThan(text.indexOf('Beta'));
    });

    it('drops the heading of a group a search emptied', () => {
      render(<MultiSelect options={sectioned} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));
      fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'gam' } });

      expect(screen.queryByText('Favourites')).not.toBeInTheDocument();
      expect(screen.getByText('Other accounts')).toBeInTheDocument();
    });

    it('draws no heading on an ungrouped list', () => {
      render(<MultiSelect options={flatOptions} value={[]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button'));

      expect(document.querySelector('p.uppercase')).toBeNull();
    });
  });

  describe('caret variant', () => {
    it('draws only a named chevron, and opens the same checklist', () => {
      render(
        <MultiSelect
          variant="caret"
          ariaLabel="Choose accounts"
          options={flatOptions}
          value={['a']}
          onChange={onChange}
          placeholder="All"
          showSearch={false}
        />,
      );
      const caret = screen.getByRole('button', { name: 'Choose accounts' });
      // The selection is named by the text beside it, not by the caret.
      expect(caret).not.toHaveTextContent('Alpha');
      expect(caret).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(caret);
      expect(caret).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByLabelText('Beta'));
      expect(onChange).toHaveBeenCalledWith(['a', 'b']);
    });

    it('gives the menu a usable width and keeps it inside the viewport', () => {
      render(
        <MultiSelect
          variant="caret"
          ariaLabel="Choose accounts"
          options={flatOptions}
          value={[]}
          onChange={onChange}
        />,
      );
      const caret = screen.getByRole('button', { name: 'Choose accounts' });
      vi.spyOn(caret, 'getBoundingClientRect').mockReturnValue({
        left: window.innerWidth - 30,
        right: window.innerWidth - 2,
        top: 10,
        bottom: 38,
        width: 28,
        height: 28,
        x: window.innerWidth - 30,
        y: 10,
        toJSON: () => ({}),
      });
      fireEvent.click(caret);
      const menu = screen.getByText('Alpha').closest('.fixed') as HTMLElement;
      expect(menu.style.width).toBe('256px');
      expect(menu.style.left).toBe(`${window.innerWidth - 256 - 8}px`);
    });
  });

  describe('menuFitsOptions', () => {
    const rectOf = (left: number, width: number) =>
      ({ left, right: left + width, width, top: 10, bottom: 38, height: 28, x: left, y: 10, toJSON: () => ({}) }) as DOMRect;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const openWith = (menuWidth: number, triggerLeft: number) => {
      render(
        <MultiSelect
          menuFitsOptions
          placeholder="Accounts"
          options={[{ value: 'a', label: 'Joint Tax-Free Savings Account (Questrade)' }]}
          value={[]}
          onChange={onChange}
        />,
      );
      const trigger = screen.getByRole('button', { name: /Accounts/ });
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rectOf(triggerLeft, 192));
      const original = HTMLElement.prototype.getBoundingClientRect;
      // jsdom lays nothing out: the open list measures as `menuWidth` wide
      // wherever its left edge was put.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('fixed')) return rectOf(parseFloat(this.style.left), menuWidth);
        return original.call(this);
      });
      fireEvent.click(trigger);
      return screen.getByText('Joint Tax-Free Savings Account (Questrade)');
    };

    it('lets the list grow past the trigger to the longest name, kept on one line', () => {
      const label = openWith(320, 100);
      const menu = label.closest('.fixed') as HTMLElement;
      expect(label.className).toContain('whitespace-nowrap');
      // The trigger's width is the floor; the measured width is then fixed, so
      // a search that hides the longest name does not narrow the list.
      expect(menu.style.minWidth).toBe('192px');
      expect(menu.style.width).toBe('320px');
      expect(menu.style.left).toBe('100px');
    });

    it('measures again when options arrive while the list is open', () => {
      let menuWidth = 200;
      const longName = 'Joint Tax-Free Savings Account (Questrade)';
      const { rerender } = render(
        <MultiSelect menuFitsOptions placeholder="Accounts" options={[{ value: 'a', label: 'Cash' }]} value={[]} onChange={onChange} />,
      );
      const trigger = screen.getByRole('button', { name: /Accounts/ });
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rectOf(100, 192));
      const original = HTMLElement.prototype.getBoundingClientRect;
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('fixed')) return rectOf(parseFloat(this.style.left), menuWidth);
        return original.call(this);
      });
      fireEvent.click(trigger);
      const menu = screen.getByText('Cash').closest('.fixed') as HTMLElement;
      expect(menu.style.width).toBe('200px');

      menuWidth = 340;
      rerender(
        <MultiSelect
          menuFitsOptions
          placeholder="Accounts"
          options={[{ value: 'a', label: 'Cash' }, { value: 'b', label: longName }]}
          value={[]}
          onChange={onChange}
        />,
      );
      expect(menu.style.width).toBe('340px');

      // The same options rebuilt by a parent's render, mid-search, do not
      // re-measure the narrower filtered list.
      menuWidth = 150;
      fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'Cash' } });
      rerender(
        <MultiSelect
          menuFitsOptions
          placeholder="Accounts"
          options={[{ value: 'a', label: 'Cash' }, { value: 'b', label: longName }]}
          value={['a']}
          onChange={onChange}
        />,
      );
      expect(menu.style.width).toBe('340px');

      // Nor does a scroll that moves the open list up with its trigger.
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ ...rectOf(100, 192), top: 40, bottom: 80 });
      fireEvent.scroll(document.documentElement);
      expect(menu.style.top).toBe('84px');
      expect(menu.style.width).toBe('340px');
    });

    it('slides the list left to keep it inside the window', () => {
      const menu = openWith(320, window.innerWidth - 200).closest('.fixed') as HTMLElement;
      expect(menu.style.left).toBe(`${window.innerWidth - 320 - 8}px`);
    });
  });

  it('keeps an ordinary list as wide as its trigger, names wrapping', () => {
    render(
      <MultiSelect
        placeholder="Accounts"
        options={[{ value: 'a', label: 'Joint Tax-Free Savings Account (Questrade)' }]}
        value={[]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText('Accounts'));
    const label = screen.getByText('Joint Tax-Free Savings Account (Questrade)');
    expect(label.className).not.toContain('whitespace-nowrap');
  });
});

describe('MultiSelect "all except" mode', () => {
  // The trigger is the first button drawn; its text depends on the selection.
  const open = () => fireEvent.click(screen.getAllByRole('button')[0]);

  it('Select All with no search reports an empty exclude list; Clear reports an empty ticked list', () => {
    const onSelectionChange = vi.fn();
    const { rerender } = render(
      <MultiSelect placeholder="Choose" options={flatOptions} value={['a']} onSelectionChange={onSelectionChange} />,
    );
    open();
    fireEvent.click(screen.getByText('Select All'));
    expect(onSelectionChange).toHaveBeenLastCalledWith([], true);

    rerender(
      <MultiSelect placeholder="Choose" options={flatOptions} value={[]} exclude onSelectionChange={onSelectionChange} />,
    );
    fireEvent.click(screen.getByText('Clear'));
    expect(onSelectionChange).toHaveBeenLastCalledWith([], false);
  });

  it('ticks every option but the ones left out, and the trigger counts them', () => {
    render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={['b']}
        exclude
        onSelectionChange={vi.fn()}
        allExceptLabel={(count) => `All payees except ${count}`}
      />,
    );
    open();
    expect(screen.getByRole('checkbox', { name: 'Alpha' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Beta' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Gamma' })).toBeChecked();
    expect(screen.getAllByText('All payees except 1').length).toBeGreaterThan(0);
  });

  it('with a search typed, Clear leaves out only the matches and Select All frees only them', () => {
    const onSelectionChange = vi.fn();
    render(
      <MultiSelect placeholder="Choose" options={flatOptions} value={['c']} exclude onSelectionChange={onSelectionChange} />,
    );
    open();
    const search = screen.getByPlaceholderText('Search...');
    fireEvent.change(search, { target: { value: 'alp' } });
    fireEvent.click(screen.getByText('Clear'));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['c', 'a'], true);

    fireEvent.change(search, { target: { value: 'gam' } });
    fireEvent.click(screen.getByText('Select All'));
    expect(onSelectionChange).toHaveBeenLastCalledWith([], true);
  });

  it('refuses a ticked list past maxSelected and points at Select All', () => {
    const onSelectionChange = vi.fn();
    render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={['a', 'b']}
        maxSelected={2}
        onSelectionChange={onSelectionChange}
      />,
    );
    open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gamma' }));
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Use Select All');

    // Shrinking the list is always allowed.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Alpha' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['b'], false);
  });

  it('caps the list left out too, in "all except" mode', () => {
    const onSelectionChange = vi.fn();
    render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={['a']}
        exclude
        maxSelected={1}
        onSelectionChange={onSelectionChange}
      />,
    );
    open();
    // A search then Clear would leave out a second option: refused.
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'bet' } });
    fireEvent.click(screen.getByText('Clear'));
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose 1 or fewer');
  });

  it('with a search typed, a Select All past the cap says to clear the search first', () => {
    const onSelectionChange = vi.fn();
    render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={[]}
        maxSelected={1}
        onSelectionChange={onSelectionChange}
      />,
    );
    open();
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'a' } });
    fireEvent.click(screen.getByText('Select All'));
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Clear the search');
  });

  it('drops a refusal message once the search changes or the list closes', () => {
    render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={[]}
        maxSelected={1}
        onSelectionChange={vi.fn()}
      />,
    );
    open();
    const search = screen.getByPlaceholderText('Search...');
    fireEvent.change(search, { target: { value: 'a' } });
    fireEvent.click(screen.getByText('Select All'));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'al' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'a' } });
    fireEvent.click(screen.getByText('Select All'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    open(); // close
    open(); // reopen
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('names the state where every option is left out', () => {
    const { rerender } = render(
      <MultiSelect
        placeholder="Choose"
        options={flatOptions}
        value={['a', 'b', 'c']}
        exclude
        onSelectionChange={vi.fn()}
        allExceptLabel={(count) => `All payees except ${count}`}
        allExcludedLabel="Only transactions with no payee"
      />,
    );
    expect(screen.getAllByText('Only transactions with no payee').length).toBeGreaterThan(0);
    expect(screen.queryByText('All payees except 3')).not.toBeInTheDocument();

    rerender(
      <MultiSelect placeholder="Choose" options={flatOptions} value={['a', 'b', 'c']} exclude onSelectionChange={vi.fn()} />,
    );
    expect(screen.getAllByText('None').length).toBeGreaterThan(0);
  });

  it('keeps the plain onChange contract when no onSelectionChange is given', () => {
    const onChange = vi.fn();
    render(<MultiSelect placeholder="Choose" options={flatOptions} value={[]} onChange={onChange} />);
    open();
    fireEvent.click(screen.getByText('Select All'));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b', 'c']);
  });
});
