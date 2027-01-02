import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { RegisterLoadError } from './FilteredRegisterStates';

describe('RegisterLoadError', () => {
  it('announces the failure and offers another try', () => {
    const onRetry = vi.fn();
    render(<RegisterLoadError onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('These transactions could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
