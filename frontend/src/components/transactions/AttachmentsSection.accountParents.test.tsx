import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import toast from 'react-hot-toast';
import { AttachmentsSection } from './AttachmentsSection';
import { attachmentsApi } from '@/lib/attachments';
import {
  Attachment,
  MAX_ACCOUNT_ATTACHMENTS,
  MAX_STATEMENT_ATTACHMENTS,
  StagedAttachment,
} from '@/types/attachment';

/**
 * An account's documents and a statement's files: `AttachmentsSection` with
 * the two parents docs/future-plans/account-documents.md adds (task F1). The
 * transaction and warranty behaviour is AttachmentsSection.test.tsx's.
 */

// The dialogs have their own suites; nothing here opens them.
vi.mock('./DocumentScanDialog', () => ({ DocumentScanDialog: () => null }));
vi.mock('./AttachmentPreviewDialog', () => ({ AttachmentPreviewDialog: () => null }));

vi.mock('@/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments')>()),
  attachmentsApi: {
    list: vi.fn(),
    upload: vi.fn(),
    delete: vi.fn(),
    updateDocumentKind: vi.fn(),
    listWarrantyCandidates: vi.fn(() => Promise.resolve({ data: [], hasMore: false })),
  },
}));

const mockIsTouch = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/touch-device', () => ({ isTouchDevice: mockIsTouch }));

const mockList = attachmentsApi.list as ReturnType<typeof vi.fn>;
const mockUpload = attachmentsApi.upload as ReturnType<typeof vi.fn>;
const mockDelete = attachmentsApi.delete as ReturnType<typeof vi.fn>;

function makeDocument(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'a-1',
    transactionId: null,
    warrantyId: null,
    documentKind: 'other',
    filename: 'terms.pdf',
    contentType: 'application/pdf',
    byteSize: 2048,
    sha256: 'abc',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function documents(count: number): Attachment[] {
  return Array.from({ length: count }, (_, i) =>
    makeDocument({ id: `a-${i}`, filename: `doc-${i}.pdf` }),
  );
}

function pdf(): File {
  return new File(['x'], 'letter.pdf', { type: 'application/pdf' });
}

async function renderParent(ui: React.ReactElement) {
  await act(async () => {
    render(ui);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockIsTouch.mockReturnValue(true);
  mockList.mockResolvedValue([]);
});

describe('AttachmentsSection with an account parent', () => {
  it("lists the account's documents under a Documents heading", async () => {
    mockList.mockResolvedValue([makeDocument()]);
    await renderParent(<AttachmentsSection accountId="acc-1" />);

    expect(mockList).toHaveBeenCalledWith({ accountId: 'acc-1' });
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview terms.pdf' })).toBeInTheDocument();
    // No warranty chrome: no kind picker, no kind badge, no Add Existing.
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('document-kind-a-1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Existing' })).not.toBeInTheDocument();
  });

  it('says there are no documents yet when the list is empty', async () => {
    await renderParent(<AttachmentsSection accountId="acc-1" />);
    expect(screen.getByText('No documents yet')).toBeInTheDocument();
  });

  it('is a field label rather than a heading inside a form', async () => {
    await renderParent(<AttachmentsSection accountId="acc-1" asField />);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByText('Documents')).toBeInTheDocument();
  });

  it('uploads with no document kind and tells the caller', async () => {
    mockUpload.mockResolvedValue(makeDocument());
    const onChanged = vi.fn();
    await renderParent(<AttachmentsSection accountId="acc-1" onChanged={onChanged} />);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Add attachment'), {
        target: { files: [pdf()] },
      });
    });

    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockUpload.mock.calls[0]).toEqual([
      { accountId: 'acc-1' },
      expect.any(File),
      undefined,
    ]);
    expect(toast.success).toHaveBeenCalledWith('Attachment added');
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('does not tell the caller about an upload the server refused', async () => {
    mockUpload.mockRejectedValue(new Error('nope'));
    const onChanged = vi.fn();
    await renderParent(<AttachmentsSection accountId="acc-1" onChanged={onChanged} />);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Add attachment'), {
        target: { files: [pdf()] },
      });
    });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("holds an account's fifty documents, not a transaction's ten", async () => {
    mockList.mockResolvedValue(documents(10));
    await renderParent(<AttachmentsSection accountId="acc-1" />);
    expect(screen.getByRole('button', { name: 'Add attachment' })).toBeEnabled();
  });

  it('stops at the account cap', async () => {
    mockList.mockResolvedValue(documents(MAX_ACCOUNT_ATTACHMENTS));
    await renderParent(<AttachmentsSection accountId="acc-1" />);
    expect(screen.getByRole('button', { name: 'Add attachment' })).toBeDisabled();
  });
});

describe('AttachmentsSection with a statement parent', () => {
  it("lists the statement's files and uploads to the statement with no kind", async () => {
    mockList.mockResolvedValue([makeDocument({ filename: 'march.pdf' })]);
    mockUpload.mockResolvedValue(makeDocument());
    await renderParent(<AttachmentsSection accountStatementId="st-1" />);

    expect(mockList).toHaveBeenCalledWith({ accountStatementId: 'st-1' });
    expect(screen.getByRole('heading', { name: 'Statement files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview march.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Add attachment'), {
        target: { files: [pdf()] },
      });
    });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockUpload.mock.calls[0]).toEqual([
      { accountStatementId: 'st-1' },
      expect.any(File),
      undefined,
    ]);
  });

  it('says there are no statement files yet when the list is empty', async () => {
    await renderParent(<AttachmentsSection accountStatementId="st-1" asField />);
    expect(screen.getByText('No statement files yet')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('tells the caller after a delete, so a file count can refresh', async () => {
    mockList.mockResolvedValue([makeDocument({ filename: 'march.pdf' })]);
    mockDelete.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    await renderParent(
      <AttachmentsSection accountStatementId="st-1" onChanged={onChanged} />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    // The confirmation's own Delete is the last one.
    const confirmButtons = screen.getAllByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    });

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('a-1'));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('stops at the statement cap', async () => {
    mockList.mockResolvedValue(documents(MAX_STATEMENT_ATTACHMENTS));
    await renderParent(<AttachmentsSection accountStatementId="st-1" />);
    expect(screen.getByRole('button', { name: 'Add attachment' })).toBeDisabled();
  });
});

describe('AttachmentsSection staged for a new account', () => {
  function renderStaged(files: StagedAttachment[], onChange = vi.fn()) {
    render(
      <AttachmentsSection
        stagedFiles={files}
        onStagedFilesChange={onChange}
        stagedFor="account"
      />,
    );
    return onChange;
  }

  it("speaks of the account's documents and touches no server", () => {
    renderStaged([]);
    expect(screen.getByText('Documents')).toBeInTheDocument();
    expect(screen.getByText('No documents yet')).toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('says the documents upload when the account is saved', () => {
    renderStaged([{ file: pdf() }]);
    expect(
      screen.getByText('Documents will be uploaded when you save the account.'),
    ).toBeInTheDocument();
  });

  it('stages past ten files, up to the account cap', () => {
    const staged = Array.from({ length: 10 }, () => ({ file: pdf() }));
    const onChange = renderStaged(staged);
    const file = pdf();
    fireEvent.change(screen.getByLabelText('Add attachment'), {
      target: { files: [file] },
    });
    expect(onChange).toHaveBeenCalledWith([...staged, { file }]);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});
