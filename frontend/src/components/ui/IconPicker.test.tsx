import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@/test/render';
import { IconPicker, getIconComponent } from '@/components/ui/IconPicker';
import { AppIcon } from '@/components/ui/AppIcon';
import { COMMON_ICONS } from '@/lib/icons/icon-lists';
import { loadIconTags } from '@/lib/icons/icon-search';

// The panel reads the search tags; loaded up front so the first render of an
// open picker is final (the icon drawings are preloaded by src/test/setup.ts).
beforeAll(async () => {
  await loadIconTags();
});

const panel = () => screen.getByRole('dialog');
const search = () => screen.getByRole('searchbox', { name: 'Search icons' });
const openPicker = () => fireEvent.click(screen.getAllByRole('button')[0]);

describe('IconPicker', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders with a label that names the trigger', () => {
    render(<IconPicker value={null} onChange={onChange} label="Select Icon" />);
    expect(screen.getByRole('button', { name: 'Select Icon' })).toBeInTheDocument();
  });

  it('draws the selected icon in the trigger', () => {
    const { container } = render(<IconPicker value="utensils" onChange={onChange} />);
    expect(container.querySelector('button svg path')).not.toBeNull();
  });

  it('shows an empty placeholder for no value when the icon is optional', () => {
    const { container } = render(
      <IconPicker value={null} onChange={onChange} onClear={vi.fn()} clearLabel="No icon" />,
    );
    expect(container.querySelector('button span.border-dashed')).not.toBeNull();
  });

  it('draws an inherited icon faded while the value is unset', () => {
    const { container, rerender } = render(
      <IconPicker value={null} onChange={onChange} onClear={vi.fn()} clearLabel="No icon" inheritedIcon="car" />,
    );
    expect(screen.getByTestId('icon-picker-inherited')).toHaveClass('opacity-40');
    expect(container.querySelector('button span.border-dashed')).toBeNull();
    rerender(
      <IconPicker value="utensils" onChange={onChange} onClear={vi.fn()} clearLabel="No icon" inheritedIcon="car" />,
    );
    expect(screen.queryByTestId('icon-picker-inherited')).toBeNull();
  });

  it('opens with a search field, the Common icons and no search results', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    expect(search()).toBeInTheDocument();
    expect(within(panel()).getByText('Common')).toBeInTheDocument();
    // With no value and no clear row, the field shows the fallback, so that cell is the pressed one.
    expect(within(panel()).getAllByRole('button', { pressed: false })).toHaveLength(COMMON_ICONS.length - 1);
    expect(within(panel()).getByRole('button', { pressed: true })).toHaveAccessibleName('chart column');
    expect(within(panel()).queryByText('Suggested')).not.toBeInTheDocument();
  });

  it('picks an icon, reports its Lucide name and closes', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.click(within(panel()).getByRole('button', { name: 'house' }));

    expect(onChange).toHaveBeenCalledWith('house');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('marks the current icon as pressed, resolving a legacy name to its Lucide icon', () => {
    render(<IconPicker value="home" onChange={onChange} />);
    openPicker();

    expect(within(panel()).getByRole('button', { name: 'house' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('leads with icons that fit the element name', () => {
    render(<IconPicker value={null} onChange={onChange} suggestFor="Groceries" />);
    openPicker();

    const suggested = within(panel()).getByText('Suggested').closest('section') as HTMLElement;
    const names = within(suggested).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names[0]).toBe('shopping cart');
  });

  it('searches every icon by name and tag', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.change(search(), { target: { value: 'gas' } });

    expect(within(panel()).queryByText('Common')).not.toBeInTheDocument();
    const first = within(panel()).getAllByRole('button')[0];
    expect(first).toHaveAccessibleName('fuel');
  });

  it('says so when nothing matches', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.change(search(), { target: { value: 'zzqqxx' } });

    expect(within(panel()).getByText('No icons match \u201Czzqqxx\u201D.')).toBeInTheDocument();
  });

  it('caps a broad search and says how many matched', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.change(search(), { target: { value: 'a' } });

    expect(within(panel()).getByText(/^Showing 120 of [\d,]+ icons\./)).toBeInTheDocument();
    expect(within(panel()).getAllByRole('button')).toHaveLength(120);
  });

  it('picks the first result on Enter without submitting a surrounding form', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <IconPicker value={null} onChange={onChange} />
      </form>,
    );
    openPicker();

    fireEvent.change(search(), { target: { value: 'fuel' } });
    fireEvent.keyDown(search(), { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('fuel');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('closes on Escape from an icon, not only from the search field, and leaves a host dialog open', () => {
    const onHostEscape = vi.fn();
    render(<IconPicker value={null} onChange={onChange} />);
    document.addEventListener('keydown', onHostEscape);
    openPicker();

    const icon = within(panel()).getByRole('button', { name: 'house' });
    icon.focus();
    fireEvent.keyDown(icon, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onHostEscape).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onHostEscape);
  });

  it('closes on Escape without picking', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.keyDown(search(), { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stays open through a scroll or resize, following the field', () => {
    // A phone's keyboard opening for the search field resizes the viewport
    // and can scroll the page; the picker must survive both.
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();
    const trigger = screen.getAllByRole('button')[0];
    const rect = (top: number) =>
      ({ left: 20, top, bottom: top + 40, right: 220, width: 200, height: 40, x: 20, y: top, toJSON: () => ({}) }) as DOMRect;

    fireEvent.scroll(panel().querySelector('.overflow-y-auto') as Element);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect(100));
    fireEvent.scroll(window);
    expect(panel()).toHaveStyle({ top: '144px' });

    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect(60));
    fireEvent(window, new Event('resize'));
    expect(panel()).toHaveStyle({ top: '104px' });
  });

  it('names its panel even without a field label', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();
    expect(screen.getByRole('dialog', { name: 'Search icons' })).toBeInTheDocument();
  });

  it('closes when clicking the backdrop', () => {
    render(<IconPicker value={null} onChange={onChange} />);
    openPicker();

    fireEvent.click(document.body.querySelector('.fixed.inset-0') as Element);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers a clear row when the icon is optional, and hides it while searching', () => {
    const onClear = vi.fn();
    render(<IconPicker value="car" onChange={onChange} onClear={onClear} clearLabel="No icon" />);
    openPicker();

    fireEvent.change(search(), { target: { value: 'car' } });
    expect(within(panel()).queryByRole('button', { name: 'No icon' })).not.toBeInTheDocument();

    fireEvent.change(search(), { target: { value: '' } });
    fireEvent.click(within(panel()).getByRole('button', { name: 'No icon' }));

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('getIconComponent', () => {
  it('returns the stored value drawn by AppIcon', () => {
    expect(getIconComponent('house')).toEqual(<AppIcon name="house" />);
  });
});
