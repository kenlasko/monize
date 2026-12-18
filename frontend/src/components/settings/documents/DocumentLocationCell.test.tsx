import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test/render';
import { DocumentLocationCell } from './DocumentLocationCell';
import type { DocumentLocation } from '@/types/document-library';

const loc = (over: Partial<DocumentLocation>): DocumentLocation => ({
  provider: 'local',
  path: null,
  pathKind: null,
  pathWithheld: false,
  ...over,
});

const HINT = 'Only an administrator can see where files are stored on the server.';

describe('DocumentLocationCell', () => {
  it('shows the provider and a hint, no path, when withheld (local)', () => {
    render(<DocumentLocationCell location={loc({ pathWithheld: true })} />);
    expect(screen.getByText('Local folder')).toBeInTheDocument();
    expect(screen.getByText(HINT, { selector: 'div' })).toBeInTheDocument();
    expect(screen.queryByText('No path is available for this file')).not.toBeInTheDocument();
  });

  it('shows S3 object storage when withheld (s3)', () => {
    render(<DocumentLocationCell location={loc({ provider: 's3', pathWithheld: true })} />);
    expect(screen.getByText('S3 object storage')).toBeInTheDocument();
  });

  it('shows the raw name of an unknown provider when withheld', () => {
    render(<DocumentLocationCell location={loc({ provider: 'ftp', pathWithheld: true })} />);
    expect(screen.getByText('ftp')).toBeInTheDocument();
  });

  it('keeps "Stored in the database" for the database provider, withheld or not', () => {
    const { unmount } = render(
      <DocumentLocationCell location={loc({ provider: 'database', pathWithheld: true })} />,
    );
    expect(screen.getByText('Stored in the database')).toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    unmount();
    render(<DocumentLocationCell location={loc({ provider: 'database' })} />);
    expect(screen.getByText('Stored in the database')).toBeInTheDocument();
  });

  it('shows a host path with its label and full value in the title', () => {
    render(
      <DocumentLocationCell
        location={loc({ path: '/srv/files/ab/cd/key', pathKind: 'host' })}
      />,
    );
    expect(screen.getByText('Host path')).toBeInTheDocument();
    expect(screen.getByText('/srv/files/ab/cd/key')).toHaveAttribute('title', '/srv/files/ab/cd/key');
  });

  it('shows a container path labelled as such', () => {
    render(
      <DocumentLocationCell location={loc({ path: '/data/ab/cd/key', pathKind: 'container' })} />,
    );
    expect(screen.getByText('Container path')).toBeInTheDocument();
  });

  it('says no path is available when revealed with a null path', () => {
    render(<DocumentLocationCell location={loc({})} />);
    expect(screen.getByText('No path is available for this file')).toBeInTheDocument();
  });
});
