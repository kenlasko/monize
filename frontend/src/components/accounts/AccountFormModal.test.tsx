import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@/test/render';
import toast from 'react-hot-toast';
import { AccountFormModal } from './AccountFormModal';
import { Account } from '@/types/account';
import { showErrorToast } from '@/lib/errors';

let capturedOnSubmit: ((data: any) => Promise<void>) | null = null;
let capturedInitialValues: unknown;
let capturedPreselectedMortgageType: string | undefined;
let capturedStagedDocuments: unknown;
let capturedOnStagedDocumentsChange: ((files: any[]) => void) | undefined;

// Stand-in for the dynamically loaded AccountForm: captures the onSubmit so the
// test can drive the modal's submit logic directly.
vi.mock('next/dynamic', () => ({
  default: () => (props: any) => {
    capturedOnSubmit = props.onSubmit ?? null;
    capturedInitialValues = props.initialValues;
    capturedPreselectedMortgageType = props.preselectedMortgageType;
    capturedStagedDocuments = props.stagedDocuments;
    capturedOnStagedDocumentsChange = props.onStagedDocumentsChange;
    return <div data-testid="account-form" />;
  },
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children, isOpen }: any) =>
    isOpen ? <div data-testid="modal">{children}</div> : null,
}));

vi.mock('@/components/ui/UnsavedChangesDialog', () => ({
  UnsavedChangesDialog: () => null,
}));

const mockCreate = vi.fn();
const mockUpdate = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    create: (...args: any[]) => mockCreate(...args),
    update: (...args: any[]) => mockUpdate(...args),
  },
}));

vi.mock('@/lib/errors', () => ({ showErrorToast: vi.fn() }));

const mockUpload = vi.fn();
vi.mock('@/lib/attachments', () => ({
  attachmentsApi: {
    upload: (...args: any[]) => mockUpload(...args),
  },
}));

const buildFormModal = (overrides: Partial<any> = {}) => ({
  showForm: true,
  editingItem: undefined as Account | undefined,
  isEditing: false,
  close: vi.fn(),
  modalProps: { pushHistory: true, onBeforeClose: vi.fn() },
  setFormDirty: vi.fn(),
  unsavedChangesDialog: { isOpen: false, onSave: vi.fn(), onDiscard: vi.fn(), onCancel: vi.fn() },
  formSubmitRef: { current: null },
  ...overrides,
});

describe('AccountFormModal', () => {
  beforeEach(() => {
    capturedOnSubmit = null;
    capturedPreselectedMortgageType = undefined;
    capturedStagedDocuments = undefined;
    capturedOnStagedDocumentsChange = undefined;
    vi.clearAllMocks();
  });

  it('renders nothing when the form is closed', () => {
    render(<AccountFormModal formModal={buildFormModal({ showForm: false })} onSaved={vi.fn()} />);
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
  });

  it('shows the New Account heading when creating', () => {
    render(<AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />);
    expect(screen.getByText('New Account')).toBeInTheDocument();
  });

  it('shows the Edit Account heading when editing', () => {
    render(
      <AccountFormModal
        formModal={buildFormModal({ editingItem: { id: 'a-1' } as Account, isEditing: true })}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByText('Edit Account')).toBeInTheDocument();
  });

  it('hands a detected mortgage type to the form', () => {
    render(
      <AccountFormModal
        formModal={buildFormModal({ editingItem: { id: 'a-1' } as Account, isEditing: true })}
        onSaved={vi.fn()}
        preselectedMortgageType="LINEAR"
      />,
    );
    expect(capturedPreselectedMortgageType).toBe('LINEAR');
  });

  it('creates an account and notifies the caller on submit', async () => {
    mockCreate.mockResolvedValue({ id: 'new' });
    const onSaved = vi.fn();
    const close = vi.fn();
    render(<AccountFormModal formModal={buildFormModal({ close })} onSaved={onSaved} />);

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' });
    });

    expect(mockCreate).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalled();
  });

  it('warns when the created account could not create its Payment matching rule', async () => {
    mockCreate.mockResolvedValue({
      id: 'new',
      paymentMatchingError: { errorCode: 'RULE_LIMIT_REACHED', message: 'Too many rules already exist.' },
    });
    render(<AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />);

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'New', accountType: 'MORTGAGE' });
    });

    // The account is saved either way (docs/specs/loan-installment-settlement.md
    // decision 5), so the success toast still fires, and the rule failure is a
    // second, separate warning rather than a replacement for it.
    expect(toast.success).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Too many rules already exist.');
  });

  it('surfaces the server refusing a wallet in a fiat currency like any other save error', async () => {
    const refusal = Object.assign(new Error('A crypto wallet must hold a cryptocurrency'), {
      response: { status: 400, data: { message: 'A crypto wallet must hold a cryptocurrency' } },
    });
    mockCreate.mockRejectedValue(refusal);
    const close = vi.fn();
    const onSaved = vi.fn();
    render(<AccountFormModal formModal={buildFormModal({ close })} onSaved={onSaved} />);

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    let thrown: unknown;
    await act(async () => {
      await capturedOnSubmit!({ name: 'Wallet', accountType: 'CRYPTO', currencyCode: 'CAD' }).catch(
        (error: unknown) => {
          thrown = error;
        },
      );
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ accountType: 'CRYPTO', currencyCode: 'CAD' }),
    );
    expect(showErrorToast).toHaveBeenCalledWith(refusal, 'Failed to create account');
    // The form stays open with what was entered, as for any refused save.
    expect(thrown).toBe(refusal);
    expect(close).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('does not warn about Payment matching when the create had none to report', async () => {
    mockCreate.mockResolvedValue({ id: 'new' });
    render(<AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />);

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' });
    });

    expect(toast.error).not.toHaveBeenCalled();
  });

  it('hands the account it created to onCreated, after onSaved, and only on a create', async () => {
    const created = { id: 'new', name: 'New' } as Account;
    mockCreate.mockResolvedValue(created);
    const order: string[] = [];
    const onSaved = vi.fn(() => {
      order.push('saved');
    });
    const onCreated = vi.fn(() => {
      order.push('created');
    });
    render(
      <AccountFormModal formModal={buildFormModal()} onSaved={onSaved} onCreated={onCreated} />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' });
    });

    expect(onCreated).toHaveBeenCalledWith(created);
    // onSaved takes no argument: a refresh function with parameters of its own
    // is never handed an account.
    expect(onSaved).toHaveBeenCalledWith();
    expect(order).toEqual(['saved', 'created']);
  });

  it('does not call onCreated for an update, or when the create fails', async () => {
    const onCreated = vi.fn();
    mockUpdate.mockResolvedValue({});
    const { unmount } = render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
        onCreated={onCreated}
      />,
    );
    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING' });
    });
    expect(onCreated).not.toHaveBeenCalled();
    unmount();

    capturedOnSubmit = null;
    mockCreate.mockRejectedValue(new Error('nope'));
    render(
      <AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} onCreated={onCreated} />,
    );
    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' }).catch(() => undefined);
    });
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('passes the initial values to the form', async () => {
    const initialValues = { name: 'From the bank', accountType: 'SAVINGS' as const };
    render(
      <AccountFormModal
        formModal={buildFormModal()}
        onSaved={vi.fn()}
        initialValues={initialValues}
      />,
    );
    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    expect(capturedInitialValues).toBe(initialValues);
  });

  it('updates an existing account on submit', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({ editingItem: { id: 'a-1', accountType: 'CHEQUING' } as Account, isEditing: true })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING' });
    });

    expect(mockUpdate).toHaveBeenCalledWith('a-1', expect.any(Object));
  });

  it('clears a previously set description by sending null when blanked on edit', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', description: 'Old note' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING', description: '' });
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      'a-1',
      expect.objectContaining({ description: null }),
    );
  });

  it('clears a previously set account number by sending null when blanked on edit', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', accountNumber: '12345' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING', accountNumber: '' });
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      'a-1',
      expect.objectContaining({ accountNumber: null }),
    );
  });

  it('clears a previously set institution when the form reports an explicit null', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', institutionId: 'inst-1' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING', institutionId: null });
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      'a-1',
      expect.objectContaining({ institutionId: null }),
    );
  });

  it('keeps the stored institution when institutionId is merely absent on edit (issue #806)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'INVESTMENT', institutionId: 'inst-1' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'INVESTMENT', institutionId: undefined });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).not.toHaveProperty('institutionId');
  });

  it('omits an empty description when the account never had one', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Renamed', accountType: 'CHEQUING', description: '' });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).not.toHaveProperty('description');
  });
  it('clears stored credit limit, interest rate and statement days with null when emptied on edit (issue #2712 M-2)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: {
            id: 'a-1',
            accountType: 'CREDIT_CARD',
            creditLimit: 5000,
            interestRate: 19.9,
            statementDueDay: 15,
            statementSettlementDay: 20,
          } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({
        name: 'Card',
        accountType: 'CREDIT_CARD',
        creditLimit: undefined,
        interestRate: undefined,
        statementDueDay: NaN,
        statementSettlementDay: '',
      });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).toHaveProperty('creditLimit', null);
    expect(payload).toHaveProperty('interestRate', null);
    expect(payload).toHaveProperty('statementDueDay', null);
    expect(payload).toHaveProperty('statementSettlementDay', null);
  });

  it('does not send null for optional numbers the account never had (issue #2712 M-2)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', creditLimit: null } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Chq', accountType: 'CHEQUING', creditLimit: undefined });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    for (const key of ['creditLimit', 'interestRate', 'statementDueDay', 'statementSettlementDay']) {
      expect(payload).not.toHaveProperty(key);
    }
  });

  it('does not null a stored 0 credit limit that the form loaded as empty (issue #2712 M-2)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CREDIT_CARD', creditLimit: 0 } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Card', accountType: 'CREDIT_CARD', creditLimit: undefined });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).not.toHaveProperty('creditLimit');
  });

  it('keeps a stored number the form did not submit (issue #2712 M-2)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', statementDueDay: 15 } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Chq', accountType: 'CHEQUING' });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).not.toHaveProperty('statementDueDay');
  });

  it('keeps the account number and FX fee of a settlement account whose form omits them (issue #2712 M-2)', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'a-1', accountType: 'CHEQUING', accountNumber: '1234', fxFeePercent: 2.5 } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'Settle', description: '', accountType: 'CHEQUING', currencyCode: 'CAD' });
    });

    const [, payload] = mockUpdate.mock.calls[0];
    expect(payload).not.toHaveProperty('accountNumber');
    expect(payload).not.toHaveProperty('fxFeePercent');
  });

  // A pair is one account with two ledgers, so the form can carry edits to
  // both. The account's own update goes first, since a rename is what the
  // server propagates to the partner.
  it('saves the cash ledger edits as a second update, account first', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'brok-1', accountType: 'INVESTMENT' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({
        name: 'TFSA',
        accountType: 'INVESTMENT',
        cashAccountId: 'cash-1',
        cashOpeningBalance: 250,
        cashAccountNumber: '12345',
      });
    });

    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockUpdate.mock.calls[0][0]).toBe('brok-1');
    expect(mockUpdate.mock.calls[1][0]).toBe('cash-1');
    expect(mockUpdate.mock.calls[1][1]).toMatchObject({
      openingBalance: 250,
      accountNumber: '12345',
    });
    // The cash fields describe the other ledger, not this one.
    expect(mockUpdate.mock.calls[0][1]).not.toHaveProperty('cashAccountId');
    expect(mockUpdate.mock.calls[0][1]).not.toHaveProperty('cashOpeningBalance');
  });

  it('issues one update when the form carried no cash ledger edits', async () => {
    mockUpdate.mockResolvedValue({});
    render(
      <AccountFormModal
        formModal={buildFormModal({
          editingItem: { id: 'brok-1', accountType: 'INVESTMENT' } as Account,
          isEditing: true,
        })}
        onSaved={vi.fn()}
      />,
    );

    await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
    await act(async () => {
      await capturedOnSubmit!({ name: 'TFSA', accountType: 'INVESTMENT' });
    });

    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
  describe('documents staged on a new account', () => {
    const terms = new File(['t'], 'terms.pdf', { type: 'application/pdf' });
    const letter = new File(['l'], 'letter.jpg', { type: 'image/jpeg' });
    const photo = new File(['p'], 'photo.jpg', { type: 'image/jpeg' });

    async function stage(files: any[]) {
      await waitFor(() => expect(capturedOnStagedDocumentsChange).toBeDefined());
      act(() => {
        capturedOnStagedDocumentsChange!(files);
      });
      expect(capturedStagedDocuments).toEqual(files);
    }

    it('uploads each staged document to the account once it is created, a scan pair in one request', async () => {
      const order: string[] = [];
      mockCreate.mockImplementation(async () => {
        order.push('create');
        return { id: 'new' };
      });
      mockUpload.mockImplementation(async () => {
        order.push('upload');
        return {};
      });
      const onSaved = vi.fn();
      render(<AccountFormModal formModal={buildFormModal()} onSaved={onSaved} />);
      await stage([{ file: terms }, { file: letter, original: photo }]);

      await act(async () => {
        await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' });
      });

      expect(order).toEqual(['create', 'upload', 'upload']);
      expect(mockUpload).toHaveBeenNthCalledWith(1, { accountId: 'new' }, terms, undefined);
      expect(mockUpload).toHaveBeenNthCalledWith(2, { accountId: 'new' }, letter, photo);
      expect(toast.error).not.toHaveBeenCalled();
      expect(onSaved).toHaveBeenCalled();
    });

    it('keeps the account and names the files that failed, retrying nothing', async () => {
      mockCreate.mockResolvedValue({ id: 'new' });
      mockUpload
        .mockRejectedValueOnce(new Error('store down'))
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('too large'));
      const close = vi.fn();
      const onSaved = vi.fn();
      const onCreated = vi.fn();
      render(
        <AccountFormModal
          formModal={buildFormModal({ close })}
          onSaved={onSaved}
          onCreated={onCreated}
        />,
      );
      await stage([{ file: terms }, { file: photo }, { file: letter }]);

      let thrown: unknown;
      await act(async () => {
        await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' }).catch(
          (error: unknown) => {
            thrown = error;
          },
        );
      });

      // One attempt each, and the create stands.
      expect(mockUpload).toHaveBeenCalledTimes(3);
      expect(thrown).toBeUndefined();
      expect(showErrorToast).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith('Account created successfully');
      expect(toast.error).toHaveBeenCalledTimes(1);
      const message = (toast.error as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
      expect(message).toContain('terms.pdf');
      expect(message).toContain('letter.jpg');
      expect(message).not.toContain('photo.jpg');
      expect(close).toHaveBeenCalled();
      expect(onSaved).toHaveBeenCalled();
      expect(onCreated).toHaveBeenCalledWith({ id: 'new' });
    });

    it('uploads nothing when the create is refused', async () => {
      mockCreate.mockRejectedValue(new Error('refused'));
      render(<AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />);
      await stage([{ file: terms }]);

      await act(async () => {
        await capturedOnSubmit!({ name: 'New', accountType: 'CHEQUING' }).catch(() => undefined);
      });

      expect(mockUpload).not.toHaveBeenCalled();
    });

    it('drops the staged documents when the window closes', async () => {
      const { rerender } = render(
        <AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />,
      );
      await stage([{ file: terms }]);

      rerender(<AccountFormModal formModal={buildFormModal({ showForm: false })} onSaved={vi.fn()} />);
      rerender(<AccountFormModal formModal={buildFormModal()} onSaved={vi.fn()} />);

      expect(capturedStagedDocuments).toEqual([]);
    });

    it('stages nothing on an edit, where the form manages saved documents', async () => {
      mockUpdate.mockResolvedValue({});
      render(
        <AccountFormModal
          formModal={buildFormModal({ editingItem: { id: 'a-1' } as Account, isEditing: true })}
          onSaved={vi.fn()}
        />,
      );
      await waitFor(() => expect(capturedOnSubmit).not.toBeNull());
      expect(capturedStagedDocuments).toBeUndefined();
      expect(capturedOnStagedDocumentsChange).toBeUndefined();

      await act(async () => {
        await capturedOnSubmit!({ name: 'Renamed' });
      });
      expect(mockUpload).not.toHaveBeenCalled();
    });
  });
});
