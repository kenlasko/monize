import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@/test/render";
import { useAuthStore } from "@/store/authStore";
import { transactionsApi } from "@/lib/transactions";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import { exchangeRatesApi } from "@/lib/exchange-rates";
import {
  sharedEntryFixture,
  sharedGroupFixture,
} from "@/components/shared-expenses/__fixtures__/shared-fixtures";
import ShareBankPage from "./page";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useParams: () => ({ transactionId: "bank-row" }),
  useRouter: () => ({ push }),
}));
vi.mock("@/components/auth/ProtectedRoute", () => ({
  ProtectedRoute: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/layout/PageLayout", () => ({
  PageLayout: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/transactions", () => ({
  transactionsApi: { getById: vi.fn() },
}));
vi.mock("@/lib/shared-expenses", async (original) => ({
  ...(await original<typeof import("@/lib/shared-expenses")>()),
  sharedExpensesApi: {
    groups: vi.fn(),
    group: vi.fn(),
    preview: vi.fn(),
    saveEntry: vi.fn(),
    transactionLink: vi.fn(),
    entryCandidates: vi.fn(),
    linkTransaction: vi.fn(),
    unlinkTransaction: vi.fn(),
  },
}));
vi.mock("@/lib/exchange-rates", async (original) => ({
  ...(await original<typeof import("@/lib/exchange-rates")>()),
  exchangeRatesApi: { getCurrencies: vi.fn() },
}));

const bankRow = (patch: Record<string, unknown> = {}) =>
  ({
    id: "bank-row",
    userId: "owner",
    accountId: "account",
    account: { id: "account", name: "Card", accountType: "CREDIT_CARD" },
    transactionDate: "2026-10-25",
    amount: -98.1,
    currencyCode: "USD",
    originalAmount: -90,
    originalCurrencyCode: "PLN",
    payeeName: "Harbour restaurant",
    payee: null,
    description: "Private memo",
    category: { id: "cat", name: "Meals" },
    tags: [{ id: "tag", name: "Holiday" }],
    attachmentCount: 1,
    status: "UNRECONCILED",
    isTransfer: false,
    ...patch,
  }) as never;

const group = sharedGroupFixture({ entries: [] });

async function open() {
  await act(async () => {
    render(<ShareBankPage />);
  });
}

async function choose(label: string, value: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  });
}

/** Opens the editor for the chosen group and returns once it is on screen. */
async function continueToEditor() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  });
  await screen.findByLabelText("Description");
}

describe("Split With People from a transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: { id: "owner" } as never,
      actingAsUserId: null,
    });
    vi.mocked(transactionsApi.getById).mockResolvedValue(bankRow());
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: null,
    });
    vi.mocked(sharedExpensesApi.groups).mockResolvedValue([
      sharedGroupFixture(),
      sharedGroupFixture({ id: "viewed", name: "Viewed", role: "VIEWER" }),
      sharedGroupFixture({
        id: "old",
        name: "Old",
        archivedAt: "2026-01-01T00:00:00Z",
      }),
    ]);
    vi.mocked(sharedExpensesApi.group).mockResolvedValue(group);
    vi.mocked(sharedExpensesApi.preview).mockResolvedValue(
      sharedEntryFixture({ originalAmount: "90.0000" }),
    );
    vi.mocked(exchangeRatesApi.getCurrencies).mockResolvedValue([
      { code: "PLN", name: "Polish zloty", decimalPlaces: 2, symbol: "zł" },
    ] as never);
  });

  it("offers to create an entry in a group or link an existing one", async () => {
    await open();
    expect(screen.getByText("Harbour restaurant")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Link to an Expense" }),
    ).toBeInTheDocument();
    const groups = screen.getByLabelText("Group") as HTMLSelectElement;
    // Only a group the reader can add to is offered for a new entry.
    expect([...groups.options].map((o) => o.value)).toEqual(["", "group"]);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("creates an entry from the original amount, linked, with nothing private sent", async () => {
    vi.mocked(sharedExpensesApi.saveEntry).mockResolvedValue(
      sharedEntryFixture(),
    );
    await open();
    await choose("Group", "group");
    await continueToEditor();
    expect(screen.getByLabelText("Description")).toHaveValue(
      "Harbour restaurant",
    );
    expect(screen.getByLabelText("Amount")).toHaveValue("90.00");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: {
        id: "link",
        groupId: "group",
        entryId: "entry",
        title: "Dinner",
        entry: null,
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const [groupId, sent, entryId] = vi.mocked(sharedExpensesApi.saveEntry)
      .mock.calls[0];
    expect(groupId).toBe("group");
    expect(entryId).toBeUndefined();
    expect(sent).toMatchObject({
      linkTransactionId: "bank-row",
      title: "Harbour restaurant",
      amount: "90",
      currencyCode: "PLN",
      date: "2026-10-25",
      contributions: [{ participantId: "me", value: "90" }],
    });
    expect(JSON.stringify(sent)).not.toMatch(/Private memo|Meals|Holiday/);
    expect(JSON.stringify(vi.mocked(sharedExpensesApi.preview).mock.calls)).not.toContain(
      "linkTransactionId",
    );
    // Once saved, the page shows the link rather than the two choices.
    expect(screen.getByRole("button", { name: "Unlink" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Continue" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the typed values and shows the refusal when the link is refused", async () => {
    vi.mocked(sharedExpensesApi.saveEntry).mockRejectedValue({
      response: {
        status: 400,
        data: { message: "This transaction is already linked to Lunch." },
      },
      isAxiosError: true,
    });
    await open();
    await choose("Group", "group");
    await continueToEditor();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled(),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue(
      "Harbour restaurant",
    );
  });

  it("leaves an amount with more than four decimals empty and says why", async () => {
    vi.mocked(transactionsApi.getById).mockResolvedValue(
      bankRow({
        amount: -0.12345678,
        originalAmount: null,
        originalCurrencyCode: null,
        currencyCode: "PLN",
      }),
    );
    await open();
    await choose("Group", "group");
    await continueToEditor();
    expect(screen.getByLabelText("Amount")).toHaveValue("");
    expect(
      screen.getByText(/more than four decimal places/),
    ).toBeInTheDocument();
  });

  it("asks what a deposit was, and records a refund against the chosen expense", async () => {
    vi.mocked(transactionsApi.getById).mockResolvedValue(
      bankRow({ amount: 30, originalAmount: null, originalCurrencyCode: null, currencyCode: "PLN" }),
    );
    vi.mocked(sharedExpensesApi.group).mockResolvedValue(
      sharedGroupFixture({
        entries: [
          sharedEntryFixture({ id: "draft", title: "Planned", state: "DRAFT" }),
          sharedEntryFixture(),
        ],
      }),
    );
    await open();
    await choose("Group", "group");
    const kind = screen.getByLabelText("What Was This?") as HTMLSelectElement;
    expect([...kind.options].map((o) => o.textContent)).toEqual([
      "A repayment I received",
      "Income to share",
      "A refund of an expense",
    ]);
    await choose("What Was This?", "REFUND");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /^Choose Planned/ }),
    ).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Choose Dinner/ }));
    });
    expect(sharedExpensesApi.group).toHaveBeenLastCalledWith("group", 0, {
      type: "EXPENSE",
      search: undefined,
    });
    await continueToEditor();
    expect(screen.getByLabelText("Amount")).toHaveValue("30.00");
  });

  const deposit = () =>
    bankRow({
      amount: 30,
      originalAmount: null,
      originalCurrencyCode: null,
      currencyCode: "PLN",
    });

  it.each([
    ["received", deposit(), "30.00", "", "me"],
    [
      "made",
      bankRow({ amount: -30, originalAmount: null, originalCurrencyCode: null, currencyCode: "PLN" }),
      "30.00",
      "me",
      "",
    ],
  ])(
    "opens a repayment %s with the amount, date and the reader's side filled in",
    async (direction, row, amount, from, to) => {
      vi.mocked(transactionsApi.getById).mockResolvedValue(row);
      await open();
      await choose("Group", "group");
      if (direction === "made") await choose("What Was This?", "REPAYMENT");
      await continueToEditor();
      expect(screen.getByLabelText("Amount")).toHaveValue(amount);
      expect(screen.getByLabelText("Date")).toHaveValue("10/25/2026");
      expect(screen.getByLabelText("From")).toHaveValue(from);
      expect(screen.getByLabelText("To")).toHaveValue(to);
    },
  );

  it("reads the group again after an unsaved close, so a retried repayment is current", async () => {
    vi.mocked(transactionsApi.getById).mockResolvedValue(deposit());
    vi.mocked(sharedExpensesApi.group)
      .mockResolvedValueOnce(sharedGroupFixture({ financialRevision: 1 }))
      .mockResolvedValue(sharedGroupFixture({ financialRevision: 2 }));
    const revisionSent = () =>
      vi.mocked(sharedExpensesApi.preview).mock.calls.at(-1)?.[1]
        .expectedGroupRevision;
    await open();
    await choose("Group", "group");
    await continueToEditor();
    await choose("From", "anna");
    await waitFor(() => expect(revisionSent()).toBe(1));
    // Closed without saving: the reader discards what was changed.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Discard Changes" }),
      );
    });
    expect(sharedExpensesApi.group).toHaveBeenCalledTimes(2);

    await continueToEditor();
    await choose("From", "anna");
    await waitFor(() => expect(revisionSent()).toBe(2));
  });

  it("shows the link instead of the choices on a linked transaction", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: {
        id: "link",
        groupId: "group",
        entryId: "entry",
        title: "Dinner",
        entry: {
          groupName: "Weekend",
          type: "EXPENSE",
          state: "POSTED",
          date: "2026-10-25",
          ownAmount: "-90.0000",
          currencyCode: "PLN",
        },
      },
    });
    await open();
    fireEvent.click(screen.getByRole("link", { name: "Open" }));
    expect(push).toHaveBeenCalledWith("/shared-expenses/group?entry=entry");
    expect(sharedExpensesApi.groups).not.toHaveBeenCalled();
  });

  it("offers both choices again after unlinking a row loaded as linked", async () => {
    const link = {
      id: "link",
      groupId: "group",
      entryId: "entry",
      title: "Dinner",
      entry: null,
    };
    vi.mocked(transactionsApi.getById).mockResolvedValue(
      bankRow({ sharedLink: link }),
    );
    vi.mocked(sharedExpensesApi.transactionLink)
      .mockResolvedValueOnce({ link })
      .mockResolvedValue({ link: null });
    vi.mocked(sharedExpensesApi.unlinkTransaction).mockResolvedValue(
      {} as never,
    );
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Unlink",
        }),
      );
    });
    expect(
      screen.getByRole("button", { name: "Link to an Expense" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["a transfer", { isTransfer: true }, /Transfers, void and investment/],
    ["another owner's row", { userId: "other" }, /belongs to someone else/],
  ])("offers nothing to create for %s", async (_name, patch, message) => {
    vi.mocked(transactionsApi.getById).mockResolvedValue(bankRow(patch));
    await open();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Link to an Expense" }),
    ).not.toBeInTheDocument();
    expect(sharedExpensesApi.groups).not.toHaveBeenCalled();
  });

  it("says a failed load of the link is one, with a retry", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockRejectedValueOnce(
      new Error("offline"),
    );
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The shared expense link could not be loaded",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    });
    expect(
      screen.getByRole("button", { name: "Link to an Expense" }),
    ).toBeInTheDocument();
  });

  it("asks for nothing in a delegated context", async () => {
    useAuthStore.setState({ actingAsUserId: "other-owner" });
    await open();
    expect(
      screen.queryByRole("button", { name: "Link to an Expense" }),
    ).not.toBeInTheDocument();
    expect(transactionsApi.getById).not.toHaveBeenCalled();
    expect(sharedExpensesApi.transactionLink).not.toHaveBeenCalled();
    expect(sharedExpensesApi.groups).not.toHaveBeenCalled();
  });
});
