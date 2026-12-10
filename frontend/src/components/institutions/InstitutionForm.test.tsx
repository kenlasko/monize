import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { InstitutionForm } from './InstitutionForm';

describe('InstitutionForm', () => {
  it('submits normalised data (country upper-cased)', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<InstitutionForm onSubmit={onSubmit} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'TD Bank' },
    });
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'td.com' },
    });
    fireEvent.change(screen.getByLabelText('Country (optional)'), {
      target: { value: 'ca' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Create Institution'));
    });

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        name: 'TD Bank',
        website: 'td.com',
        country: 'CA',
      }),
    );
  });

  it('omits an empty country', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<InstitutionForm onSubmit={onSubmit} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Acme' },
    });
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'acme.com' },
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Create Institution'));
    });

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        name: 'Acme',
        website: 'acme.com',
        country: undefined,
      }),
    );
  });

  it('shows a validation error for an empty name', async () => {
    const onSubmit = vi.fn();
    render(<InstitutionForm onSubmit={onSubmit} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'td.com' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Create Institution'));
    });

    await waitFor(() =>
      expect(screen.getByText('Name is required')).toBeInTheDocument(),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits without a website', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<InstitutionForm onSubmit={onSubmit} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Local Credit Union' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Create Institution'));
    });

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        name: 'Local Credit Union',
        website: '',
        country: undefined,
      }),
    );
  });

  it('rejects an invalid website', async () => {
    const onSubmit = vi.fn();
    render(<InstitutionForm onSubmit={onSubmit} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'X' },
    });
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'notaurl' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Create Institution'));
    });

    await waitFor(() =>
      expect(
        screen.getByText('Enter a valid website (e.g. td.com)'),
      ).toBeInTheDocument(),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('treats the website field as a URL on mobile (not normal text)', () => {
    render(<InstitutionForm onSubmit={vi.fn()} onCancel={() => {}} />);
    const website = screen.getByLabelText('Website');
    expect(website).toHaveAttribute('inputmode', 'url');
    expect(website).toHaveAttribute('autocapitalize', 'none');
    expect(website).toHaveAttribute('autocorrect', 'off');
    expect(website).toHaveAttribute('spellcheck', 'false');
  });

  it('forces the country code to uppercase while typing', async () => {
    render(<InstitutionForm onSubmit={vi.fn()} onCancel={() => {}} />);
    const country = screen.getByLabelText('Country (optional)') as HTMLInputElement;

    await act(async () => {
      fireEvent.change(country, { target: { value: 'ca' } });
    });

    await waitFor(() => expect(country).toHaveValue('CA'));
  });

  it('prefills the name for inline creation', () => {
    render(
      <InstitutionForm
        initialName="Acme Bank"
        onSubmit={vi.fn()}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByLabelText('Name')).toHaveValue('Acme Bank');
  });

  it('edits an existing institution', () => {
    render(
      <InstitutionForm
        institution={
          {
            id: 'i-1',
            name: 'Existing',
            website: 'https://existing.com',
            country: 'US',
          } as never
        }
        onSubmit={vi.fn()}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByLabelText('Name')).toHaveValue('Existing');
    expect(screen.getByText('Save Changes')).toBeInTheDocument();
  });
});
