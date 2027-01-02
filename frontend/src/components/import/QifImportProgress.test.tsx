import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import type { QifImportJob } from '@/lib/import';
import { QifImportProgress } from './QifImportProgress';

const job = (over: Partial<QifImportJob> = {}): QifImportJob => ({
  id: 'job-1',
  status: 'running',
  progress: null,
  result: null,
  errorKey: null,
  errorMessage: null,
  dataCommitted: false,
  ...over,
});

describe('QifImportProgress', () => {
  it('shows how many transactions are done', () => {
    render(
      <QifImportProgress
        job={job({ progress: { phase: 'transactions', processed: 10625, total: 42500 } })}
        onStartOver={vi.fn()}
      />,
    );
    expect(screen.getByText(/10,625 of 42,500/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('shows no bar for a phase with nothing to count', () => {
    render(<QifImportProgress job={job()} onStartOver={vi.fn()} />);
    expect(screen.getByText('Preparing')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('gives the reason of a refused import and a way back to the review', () => {
    const onBackToReview = vi.fn();
    render(
      <QifImportProgress
        job={job({ status: 'failed', errorKey: 'qifImportRefused', errorMessage: 'The account is closed.' })}
        onStartOver={vi.fn()}
        onBackToReview={onBackToReview}
      />,
    );
    expect(screen.getByText('The account is closed. Nothing was saved.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to review' }));
    expect(onBackToReview).toHaveBeenCalledTimes(1);
  });

  it('never says nothing was saved, nor offers another import, over saved transactions', () => {
    render(
      <QifImportProgress
        job={job({ status: 'failed', errorKey: 'mnyJobStalledAfterCommit', dataCommitted: true })}
        onStartOver={vi.fn()}
        onBackToReview={vi.fn()}
      />,
    );
    expect(screen.getByText(/The import saved your data/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was saved/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to review' })).not.toBeInTheDocument();
  });

  it('has only Start over for an import whose file went with a reload', () => {
    const onStartOver = vi.fn();
    render(<QifImportProgress job={job({ status: 'failed' })} onStartOver={onStartOver} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(onStartOver).toHaveBeenCalledTimes(1);
  });
});
