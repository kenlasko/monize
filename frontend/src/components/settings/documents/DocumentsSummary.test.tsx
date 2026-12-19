import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@/test/render';
import { DocumentsSummary } from './DocumentsSummary';
import { groupContentTypes, typeGroupOf } from './document-groups';
import type { DocumentLibrarySummary } from '@/types/document-library';

const summary: DocumentLibrarySummary = {
  totalItems: 4,
  totalBytes: 10240,
  scanOriginals: { count: 1, bytes: 4096 },
  byContentType: [
    { contentType: 'application/pdf', count: 2, bytes: 4096 },
    { contentType: 'image/png', count: 1, bytes: 1024 },
    { contentType: 'image/jpeg', count: 1, bytes: 1024 },
    { contentType: 'text/plain', count: 1, bytes: 10 },
  ],
  byParentKind: [{ kind: 'shared-entry', count: 5, bytes: 6144 }],
  byStorageProvider: [
    { provider: 'local', count: 3, bytes: 8192 },
    { provider: 'weird', count: 1, bytes: 2048 },
  ],
  activeStorageProvider: 'database',
  largest: { id: 'big', filename: 'big.pdf', byteSize: 5000 },
};

const props = { isLoading: false, failed: false, onRetry: vi.fn() };

// The real donut needs a measured area to place its labels; this stand-in
// prints the label each slice would get, so the summary's figures are checked.
vi.mock('./DocumentsDonut', () => ({
  default: ({
    slices,
    countAndSize,
  }: {
    slices: Array<{ key: string; label: string; count: number; bytes: number }>;
    countAndSize: (slice: { key: string; label: string; count: number; bytes: number }) => string;
  }) => (
    <ul data-testid="donut">
      {slices.map((slice) => (
        <li key={slice.key}>
          <span>{slice.label}</span>
          <span>{countAndSize(slice)}</span>
        </li>
      ))}
    </ul>
  ),
}));

describe('document-groups', () => {
  it('folds content types into images, pdf and other', () => {
    expect(typeGroupOf('image/webp')).toBe('images');
    expect(typeGroupOf('Application/PDF; charset=x')).toBe('pdf');
    expect(typeGroupOf('text/csv')).toBe('other');
    expect(groupContentTypes(summary.byContentType)).toEqual([
      { group: 'images', count: 2, bytes: 2048 },
      { group: 'pdf', count: 2, bytes: 4096 },
      { group: 'other', count: 1, bytes: 10 },
    ]);
  });

  it('omits groups with nothing in them', () => {
    expect(groupContentTypes([])).toEqual([]);
  });
});

describe('DocumentsSummary', () => {
  it('shows the headline figures and the active provider', () => {
    render(<DocumentsSummary summary={summary} {...props} />);
    expect(screen.getByText('Total items')).toBeInTheDocument();
    expect(screen.getByText('Total size')).toBeInTheDocument();
    expect(screen.getByText('Scan originals').nextSibling).toHaveTextContent('1 file');
    expect(screen.getByText('Largest file').nextSibling).toHaveTextContent('big.pdf');
    expect(screen.getByText('New uploads are stored in').nextSibling).toHaveTextContent(
      'Database',
    );
  });

  it('breaks down by type, attached-to kind and location', () => {
    render(<DocumentsSummary summary={summary} {...props} />);
    const byType = screen.getByText('By type').parentElement as HTMLElement;
    expect(within(byType).getByText('Images')).toBeInTheDocument();
    expect(within(byType).getByText('PDF')).toBeInTheDocument();
    expect(within(byType).getByText('Other')).toBeInTheDocument();
    const byKind = screen.getByText('By attached to').parentElement as HTMLElement;
    expect(within(byKind).getByText('Shared expense')).toBeInTheDocument();
    const byLocation = screen.getByText('By storage location').parentElement as HTMLElement;
    expect(within(byLocation).getByText('Local folder')).toBeInTheDocument();
    expect(within(byLocation).getByText(/scan originals included/)).toBeInTheDocument();
    expect(within(byLocation).getByText('weird')).toBeInTheDocument();
  });

  it('labels each slice with its count and size, and draws a donut per breakdown', () => {
    render(<DocumentsSummary summary={summary} {...props} />);
    const byType = screen.getByText('By type').parentElement as HTMLElement;
    // Two image rows fold into one Images slice: 2 files, 2 kB of bytes.
    expect(within(byType).getByText(/^2 files, 2\.0 kB$/, { selector: 'span' })).toBeInTheDocument();
    expect(within(byType).getByText(/^1 file, 10 byte$/)).toBeInTheDocument();
    expect(screen.getAllByTestId('donut')).toHaveLength(3);
    expect(screen.getByText('Total size').nextSibling).toHaveTextContent('10.0 kB');
    expect(screen.getByText('Includes the original photos kept with scans.')).toBeInTheDocument();
  });

  it('lists the figures without a donut when a breakdown has no bytes to size one by', () => {
    render(
      <DocumentsSummary
        summary={{
          ...summary,
          byContentType: [{ contentType: 'text/plain', count: 2, bytes: 0 }],
        }}
        {...props}
      />,
    );
    const byType = screen.getByText('By type').parentElement as HTMLElement;
    expect(within(byType).queryByTestId('donut')).not.toBeInTheDocument();
    expect(within(byType).getByText('Other')).toBeInTheDocument();
    expect(within(byType).getByText(/^2 files, 0 bytes?$/)).toBeInTheDocument();
  });

  it('says None for an empty library, with zero totals that are real zeros', () => {
    render(
      <DocumentsSummary
        summary={{
          ...summary,
          totalItems: 0,
          totalBytes: 0,
          scanOriginals: { count: 0, bytes: 0 },
          byContentType: [],
          byParentKind: [],
          byStorageProvider: [],
          largest: null,
        }}
        {...props}
      />,
    );
    expect(screen.getByText('Largest file').nextSibling).toHaveTextContent('None');
    expect(screen.getAllByText('Nothing stored')).toHaveLength(3);
    expect(screen.queryByTestId('donut')).not.toBeInTheDocument();
  });

  it('shows an error with a retry rather than zero totals when it failed', () => {
    const onRetry = vi.fn();
    render(<DocumentsSummary summary={null} isLoading={false} failed onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The totals could not be loaded');
    expect(screen.queryByText('Total items')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows a placeholder while loading', () => {
    render(<DocumentsSummary summary={null} isLoading failed={false} onRetry={vi.fn()} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Total items')).not.toBeInTheDocument();
  });
});
