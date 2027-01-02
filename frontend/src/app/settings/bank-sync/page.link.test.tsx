import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import toast from "react-hot-toast";
import { act, fireEvent, render, screen, waitFor, within } from "@/test/render";
import { __resetModalStateForTesting } from "@/components/ui/Modal";
import BankSyncSettingsPage from "./page";
import type { BankSyncAccount, BankSyncConnection } from "@/types/bank-sync";
import { nativeSelectOf } from "@/test/icon-select";

// A notification's link (docs/specs/bank-sync-notifications.md section 5).

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/settings/bank-sync",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const mockDemoMode = vi.fn(() => false);
vi.mock("@/hooks/useDemoMode", () => ({ useDemoMode: () => mockDemoMode() }));

const mockInvalidateBalances = vi.fn();
vi.mock("@/lib/apiCache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/apiCache")>()),
  invalidateBalanceCaches: () => mockInvalidateBalances(),
}));

vi.mock("@/components/auth/ProtectedRoute", () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("@/components/layout/PageLayout", () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

// The review itself has its own tests; this keeps its dialog and history entry.
vi.mock("@/components/settings/bank-sync/BankSyncPreviewModal", async () => {
  const { Modal } = await import("@/components/ui/Modal");
  return {
    BankSyncPreviewModal: (props: {
      mode: string;
      bankAccountId: string;
      onClose: () => void;
    }) => (
      <Modal isOpen pushHistory onClose={props.onClose} label="review dialog">
        <p>{`${props.mode}:${props.bankAccountId}`}</p>
        <button type="button" onClick={props.onClose}>
          Close review
        </button>
      </Modal>
    ),
  };
});

vi.mock("@/lib/simplefin", () => ({
  simplefinApi: {
    getStatus: vi.fn().mockResolvedValue({
      provider: "simplefin",
      credentialSet: false,
      encryptionAvailable: true,
      quota: null,
    }),
  },
}));

const mockListConnections = vi.fn();
const mockSync = vi.fn();
vi.mock("@/lib/bank-sync", () => ({
  bankSyncApi: {
    getStatus: vi.fn().mockResolvedValue({
      encryptionAvailable: true,
      providers: ["enable_banking"],
      credentials: null,
      redirectUrl: "https://monize.example/settings/bank-sync/callback",
    }),
    listConnections: () => mockListConnections(),
    listInstitutions: vi.fn().mockResolvedValue([]),
    getSchedule: vi.fn().mockResolvedValue({ time: "20:00", timezone: "UTC" }),
    listDecisions: vi.fn().mockResolvedValue([]),
    syncAccount: (...args: unknown[]) => mockSync(...args),
    syncConnection: (...args: unknown[]) => mockSync(...args),
    previewAccount: (...args: unknown[]) => mockSync(...args),
  },
}));

const monize = (id: string) => ({
  id,
  name: `Monize ${id}`,
  accountType: "CHEQUING",
  currencyCode: "CAD",
  currentBalance: 0,
  isClosed: false,
});

vi.mock("@/lib/accounts", () => ({
  accountsApi: {
    getAll: vi.fn(() =>
      Promise.resolve(["m1", "m2", "m3"].map((id) => monize(id))),
    ),
  },
}));

const bankAccount = (
  id: string,
  accountId: string,
  over: Partial<BankSyncAccount> = {},
): BankSyncAccount => ({
  id,
  connectionId: "c-sf",
  displayName: `Bank ${id}`,
  identifierMasked: null,
  accountIdentifier: null,
  cashAccountType: null,
  currencyCode: "CAD",
  accountId,
  syncFromDate: "2026-01-01",
  lastSyncedAt: "2026-12-31T05:17:00.000Z",
  lastSyncStatus: "succeeded",
  lastSyncError: null,
  lastImportedCount: 0,
  lastSkippedCount: 0,
  lastRefusedCount: 0,
  bankBalance: null,
  bankBalanceCurrency: null,
  bankBalanceDate: null,
  needsPreview: false,
  waitingRowCount: 0,
  ...over,
});

const connection = (
  id: string,
  provider: string,
  accounts: BankSyncAccount[],
): BankSyncConnection => ({
  id,
  provider,
  institutionName: provider === "simplefin" ? "Beta Bank" : "Alpha Bank",
  institutionCountry: "CA",
  status: "active",
  validUntil: null,
  autoSync: true,
  notifySuccess: "when_imported",
  tagOperationType: true,
  lastError: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { id: "default", version: 1, notes: [] },
  accounts,
});

// Enable Banking is the page's default while it has a live account.
const connections = (simplefin: BankSyncAccount[]) => [
  connection("c-eb", "enable_banking", [bankAccount("eb", "m3")]),
  connection("c-sf", "simplefin", simplefin),
];

const scrollIntoView = vi.fn();
let pushedFrom: string[] = [];

const open = async (url: string) => {
  window.history.replaceState(null, "", url);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<BankSyncSettingsPage />);
  });
  return view;
};

const provider = () =>
  nativeSelectOf(screen.getByLabelText("Data provider")).value;

beforeEach(() => {
  vi.clearAllMocks();
  mockDemoMode.mockReturnValue(false);
  __resetModalStateForTesting();
  Element.prototype.scrollIntoView = scrollIntoView;
  pushedFrom = [];
  const push = window.history.pushState.bind(window.history);
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => {
    pushedFrom.push(window.location.search);
    push(...args);
  });
  mockListConnections.mockResolvedValue(
    connections([bankAccount("b1", "m1", { waitingRowCount: 2 })]),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("a held-duplicates link", () => {
  it("selects the account's provider, brings it into view and opens its review", async () => {
    await open("/settings/bank-sync?review=b1");

    await screen.findByText("review:b1");
    expect(provider()).toBe("simplefin");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(mockSync).not.toHaveBeenCalled();
    // The dialog's history entry sits on an address that names nothing, so Back
    // cannot land on the link again.
    expect(window.location.search).toBe("");
    expect(pushedFrom).toEqual([""]);
    expect(toast).not.toHaveBeenCalled();
    // The sync behind the notice moved money this browser has not seen.
    expect(mockInvalidateBalances).toHaveBeenCalled();
  });

  it("opens no review the row's own button would not open, in demo mode", async () => {
    mockDemoMode.mockReturnValue(true);
    await open("/settings/bank-sync?review=b1");

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Bank b1").closest("li")).toHaveFocus();
  });

  it("opens no review while a sync of the account runs", async () => {
    mockSync.mockReturnValue(new Promise(() => {}));
    const view = await open("/settings/bank-sync");
    fireEvent.change(nativeSelectOf(screen.getByLabelText("Data provider")), {
      target: { value: "simplefin" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    });

    window.history.replaceState(null, "", "/settings/bank-sync?review=b1");
    await act(async () => {
      view.rerender(<BankSyncSettingsPage />);
    });

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Bank b1").closest("li")).toHaveFocus();
  });

  it.each([
    ["its Close button", () => fireEvent.click(screen.getByText("Close review"))],
    ["the Back button", () => window.history.back()],
  ])("stays closed after %s", async (_name, close) => {
    const view = await open("/settings/bank-sync?review=b1");
    await screen.findByText("review:b1");

    await act(async () => {
      close();
    });

    await waitFor(() => expect(screen.queryByText("review:b1")).toBeNull());
    expect(window.location.search).toBe("");
    // A keyboard reader carries on from the account, not from the top.
    expect(screen.getByText("Bank b1").closest("li")).toHaveFocus();
    // Switching away and back remounts the row; the link was already used.
    fireEvent.change(nativeSelectOf(screen.getByLabelText("Data provider")), {
      target: { value: "enable_banking" },
    });
    fireEvent.change(nativeSelectOf(screen.getByLabelText("Data provider")), {
      target: { value: "simplefin" },
    });
    await act(async () => {
      view.rerender(<BankSyncSettingsPage />);
    });
    expect(screen.queryByText("review:b1")).toBeNull();
  });

  it("is applied to a fresh read when it arrives on the open page", async () => {
    mockListConnections.mockResolvedValueOnce(
      connections([bankAccount("b1", "m1")]),
    );
    const view = await open("/settings/bank-sync");
    expect(provider()).toBe("enable_banking");

    window.history.replaceState(null, "", "/settings/bank-sync?review=b1");
    await act(async () => {
      view.rerender(<BankSyncSettingsPage />);
    });

    await screen.findByText("review:b1");
    expect(provider()).toBe("simplefin");
  });

  it.each([
    ["an unknown id", "nobody", "The link points to an account that is not linked to a bank here."],
    ["an account with nothing left", "eb", "Nothing is left to review there."],
  ])("opens the page as usual with a short message for %s", async (_name, id, message) => {
    await open(`/settings/bank-sync?review=${id}`);

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        message,
        expect.objectContaining({ id: "bank-sync-link" }),
      ),
    );
    expect(provider()).toBe("enable_banking");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("opens the plain page for a notification written before the link", async () => {
    await open("/settings/bank-sync");
    expect(mockInvalidateBalances).not.toHaveBeenCalled();

    expect(provider()).toBe("enable_banking");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it("lists several accounts to work through, and opens the one chosen", async () => {
    mockListConnections.mockResolvedValue(
      connections([
        bankAccount("b1", "m1", { waitingRowCount: 2 }),
        bankAccount("b2", "m2", { waitingRowCount: 1 }),
      ]),
    );
    await open("/settings/bank-sync?reviewConnection=c-sf");

    const list = await screen.findByRole("list", {
      name: "Accounts to review at Beta Bank",
    });
    expect(provider()).toBe("simplefin");
    expect(within(list).getByText("Bank b1")).toBeInTheDocument();
    expect(within(list).getByText("Bank b2")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      fireEvent.click(within(list).getAllByRole("button", { name: "Review" })[1]);
    });

    await screen.findByText("review:b2");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an expired connection", "expired", false],
    ["demo mode", "active", true],
  ] as const)("lists accounts only to be shown on %s", async (_name, status, demo) => {
    mockDemoMode.mockReturnValue(demo);
    const [enableBanking, simplefin] = connections([
      bankAccount("b1", "m1", { waitingRowCount: 2 }),
      bankAccount("b2", "m2", { waitingRowCount: 1 }),
    ]);
    mockListConnections.mockResolvedValue([
      enableBanking,
      { ...simplefin, status },
    ]);
    await open("/settings/bank-sync?reviewConnection=c-sf");

    const list = await screen.findByRole("list", {
      name: "Accounts to review at Beta Bank",
    });
    expect(
      within(list).queryByRole("button", { name: "Review" }),
    ).toBeNull();
    if (status === "expired") {
      expect(toast).toHaveBeenCalledWith(
        "The bank connection is not active, so its rows cannot be reviewed now.",
        expect.objectContaining({ id: "bank-sync-link" }),
      );
    } else {
      expect(toast).not.toHaveBeenCalled();
    }

    await act(async () => {
      fireEvent.click(within(list).getAllByRole("button", { name: "Show" })[0]);
    });

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a failed-sync link", () => {
  it("only brings the failed account into view", async () => {
    mockListConnections.mockResolvedValue(
      connections([
        bankAccount("b1", "m1", { lastSyncStatus: "failed", waitingRowCount: 2 }),
      ]),
    );
    await open("/settings/bank-sync?account=b1");

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(provider()).toBe("simplefin");
    const row = screen.getByText("Bank b1").closest("li");
    expect(row).toHaveAttribute("aria-current", "true");
    expect(row).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("lists several failed accounts, each only to be shown", async () => {
    mockListConnections.mockResolvedValue(
      connections([
        bankAccount("b1", "m1", { lastSyncStatus: "failed" }),
        bankAccount("b2", "m2", { lastSyncStatus: "failed" }),
      ]),
    );
    await open("/settings/bank-sync?failedConnection=c-sf");

    const list = await screen.findByRole("list", {
      name: "Accounts whose sync failed at Beta Bank",
    });
    await act(async () => {
      fireEvent.click(within(list).getAllByRole("button", { name: "Show" })[0]);
    });

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockSync).not.toHaveBeenCalled();
  });
});
