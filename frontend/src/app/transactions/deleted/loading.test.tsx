import { describe, it, expect } from 'vitest';
import { render } from '@/test/render';
import DeletedTransactionsLoading from './loading';

describe('DeletedTransactionsLoading', () => {
  it('renders its own skeleton', () => {
    const { container } = render(<DeletedTransactionsLoading />);
    expect(container.firstChild).toBeTruthy();
  });
});
