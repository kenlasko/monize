import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@/test/render";
import { useAuthStore } from "@/store/authStore";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import { TransactionStatus, type Transaction } from "@/types/transaction";
import type { SharedTransactionLink } from "@/types/shared-expense";
import { SharedExpenseSection } from "./SharedExpenseSection";

vi.mock("@/lib/shared-expenses", async (original) => ({
  ...(await original<typeof import("@/lib/shared-expenses")>()),
  sharedExpensesApi: {
    transactionLink: vi.fn(),
    unlinkTransaction: vi.fn(),
    linkTransaction: vi.fn(),
    entryCandidates: vi.fn(),
    groups: vi.fn(),
  },
}));

const transaction = (patch: Partial<Transaction> = {}) =>
  ({
    id: "row",
    userId: "me",
    amount: -300,
    currencyCode: "PLN",
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    ...patch,
  }) as unknown as Transaction;

const link: SharedTransactionLink = {
  id: "link",
  groupId: "group",
  entryId: "entry",
  title: "Dinner",
  entry: {
    groupName: "Weekend",
    type: "EXPENSE",
    state: "REVERSED",
    date: "2026-10-25",
    ownAmount: "-120.0000",
    currencyCode: "PLN",
  },
};

async function show(
  props: Partial<React.ComponentProps<typeof SharedExpenseSection>> = {},
) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
      <SharedExpenseSection transaction={transaction()} {...props} />,
    );
  });
  return result;
}

describe("SharedExpenseSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: "me" } as never, actingAsUserId: null });
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({ link });
    vi.mocked(sharedExpensesApi.unlinkTransaction).mockResolvedValue(
      {} as never,
    );
    vi.mocked(sharedExpensesApi.groups).mockResolvedValue([]);
  });

  it("shows the group, title, date, state and the reader's own amount", async () => {
    await show();
    const section = screen.getByRole("region", { name: "Shared Expense" });
    expect(within(section).getByText("Dinner")).toBeInTheDocument();
    expect(within(section).getByText("Cancelled")).toBeInTheDocument();
    expect(section).toHaveTextContent("Weekend");
    expect(section).toHaveTextContent("Expense");
    expect(section).toHaveTextContent(/You paid .*120/);
    expect(within(section).getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      "/shared-expenses/group?entry=entry",
    );
  });

  it("lets the host follow Open, so it can ask about unsaved changes", async () => {
    const onNavigate = vi.fn();
    await show({ onNavigate });
    fireEvent.click(screen.getByRole("link", { name: "Open" }));
    expect(onNavigate).toHaveBeenCalledWith(
      "/shared-expenses/group?entry=entry",
    );
  });

  it("unlinks after confirming, saying both records stay", async () => {
    const onChanged = vi.fn();
    await show({ onChanged });
    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Unlink Transaction");
    expect(dialog).toHaveTextContent("Both records stay as they are.");
    expect(sharedExpensesApi.unlinkTransaction).not.toHaveBeenCalled();
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: null,
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    });
    expect(sharedExpensesApi.unlinkTransaction).toHaveBeenCalledWith("link");
    expect(onChanged).toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Link to an Expense" }),
    ).toBeInTheDocument();
  });

  it("says when the linked expense can no longer be opened, and offers Unlink", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: { ...link, title: null, entry: null },
    });
    await show();
    expect(screen.getByText(/you can no longer open/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unlink" })).toBeInTheDocument();
  });

  it("offers to link or create on a row with no link", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: null,
    });
    await show();
    expect(
      screen.getByRole("link", { name: "Create A Shared Expense" }),
    ).toHaveAttribute("href", "/shared-expenses/from-transaction/row");
    vi.mocked(sharedExpensesApi.entryCandidates).mockResolvedValue({
      items: [],
      nextOffset: null,
      startDate: "2026-08-26",
      endDate: "2026-12-24",
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Link to an Expense" }),
      );
    });
    expect(
      screen.getByRole("dialog", { name: "Link to an Expense" }),
    ).toHaveTextContent("No matching expenses from");
  });

  it("links the entry chosen in the picker and refreshes the row", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValueOnce({
      link: null,
    });
    vi.mocked(sharedExpensesApi.entryCandidates).mockResolvedValue({
      items: [
        {
          groupId: "group",
          groupName: "Weekend",
          entryId: "entry",
          title: "Dinner",
          type: "EXPENSE",
          state: "POSTED",
          date: "2026-10-25",
          ownAmount: "-300.0000",
          currencyCode: "PLN",
        },
      ],
      nextOffset: null,
      startDate: "2026-08-26",
      endDate: "2026-12-24",
    });
    vi.mocked(sharedExpensesApi.linkTransaction).mockResolvedValue({
      id: "link",
    });
    const onChanged = vi.fn();
    await show({ onChanged });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Link to an Expense" }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Link Dinner,/ }));
    });
    expect(sharedExpensesApi.linkTransaction).toHaveBeenCalledWith(
      "group",
      "entry",
      "row",
    );
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Open" })).toBeInTheDocument();
  });

  it.each([
    ["a transfer", { isTransfer: true }],
    ["a void row", { status: TransactionStatus.VOID }],
    ["an investment row", { linkedInvestmentTransactionId: "inv" }],
  ])("draws nothing on %s that has no link", async (_name, patch) => {
    vi.mocked(sharedExpensesApi.transactionLink).mockResolvedValue({
      link: null,
    });
    await show({ transaction: transaction(patch as Partial<Transaction>) });
    expect(screen.queryByTestId("shared-expense-section")).toBeNull();
  });

  it("still shows the link of a row voided afterwards", async () => {
    await show({
      transaction: transaction({ status: TransactionStatus.VOID }),
    });
    expect(screen.getByRole("link", { name: "Open" })).toBeInTheDocument();
  });

  it("says a failed load is one, never that nothing is linked", async () => {
    vi.mocked(sharedExpensesApi.transactionLink).mockRejectedValueOnce(
      new Error("offline"),
    );
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The shared expense link could not be loaded",
    );
    expect(
      screen.queryByRole("button", { name: "Link to an Expense" }),
    ).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    });
    expect(screen.getByRole("link", { name: "Open" })).toBeInTheDocument();
  });

  it.each([
    ["a delegate", { actingAsUserId: "owner" }, {}],
    ["another owner's row", { actingAsUserId: null }, { userId: "other" }],
  ])("draws nothing and asks nothing for %s", async (_name, auth, patch) => {
    useAuthStore.setState(auth);
    await show({ transaction: transaction(patch) });
    expect(screen.queryByTestId("shared-expense-section")).toBeNull();
    expect(sharedExpensesApi.transactionLink).not.toHaveBeenCalled();
  });
});
