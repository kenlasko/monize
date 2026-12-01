import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import type { Toast } from 'react-hot-toast';
import toast from 'react-hot-toast';
import { render, screen, fireEvent } from '@/test/render';
import { toastTransactionsDeleted } from './deleted-toast';

type ToastRenderer = (instance: Toast) => ReactElement;

describe('toastTransactionsDeleted', () => {
  beforeEach(() => {
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.dismiss).mockClear();
  });

  it('links to the Deleted Transactions record and dismisses itself when the link is followed', () => {
    toastTransactionsDeleted('Transaction deleted', 'View deleted transactions');

    expect(toast.success).toHaveBeenCalledTimes(1);
    const [content, options] = vi.mocked(toast.success).mock.calls[0];
    expect(options).toEqual({ duration: 6000 });

    render((content as ToastRenderer)({ id: 'toast-1' } as Toast));
    expect(screen.getByText(/Transaction deleted/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'View deleted transactions' });
    expect(link).toHaveAttribute('href', '/transactions/deleted');

    fireEvent.click(link);
    expect(toast.dismiss).toHaveBeenCalledWith('toast-1');
  });

  it('is a plain success toast without a label (an acting delegate)', () => {
    toastTransactionsDeleted('Transaction deleted', null);

    expect(toast.success).toHaveBeenCalledWith('Transaction deleted');
  });
});
