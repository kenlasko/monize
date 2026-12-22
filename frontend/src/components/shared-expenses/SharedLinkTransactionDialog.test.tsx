import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@/test/render";
import { __resetModalStateForTesting } from "@/components/ui/Modal";
import { accountsApi } from "@/lib/accounts";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedTransactionCandidates } from "@/types/shared-expense";
import { SharedLinkTransactionDialog } from "./SharedLinkTransactionDialog";
import { sharedLinkTransactionFixture } from "./__fixtures__/shared-fixtures";

vi.mock("@/lib/shared-expenses", async (original) => ({
  ...(await original<typeof import("@/lib/shared-expenses")>()),
  sharedExpensesApi: { transactionCandidates: vi.fn(), linkTransaction: vi.fn() },
}));
vi.mock("@/lib/accounts", () => ({ accountsApi: { getAll: vi.fn() } }));

const page = (
  patch: Partial<SharedTransactionCandidates> = {},
): SharedTransactionCandidates => ({
  items: [sharedLinkTransactionFixture()],
  nextOffset: null,
  startDate: "2026-08-26",
  endDate: "2026-12-24",
  ...patch,
});
const asked = () =>
  vi.mocked(sharedExpensesApi.transactionCandidates).mock.lastCall?.[2];
const press = (name: string | RegExp) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));

async function show() {
  const onLinked = vi.fn();
  const onClose = vi.fn();
  await act(async () =>
    render(
      <SharedLinkTransactionDialog
        groupId="group"
        entry={{ id: "entry" }}
        onClose={onClose}
        onLinked={onLinked}
      />,
    ),
  );
  return { onLinked, onClose };
}

describe("SharedLinkTransactionDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sharedExpensesApi.transactionCandidates).mockResolvedValue(page());
    vi.mocked(accountsApi.getAll).mockResolvedValue([
      { id: "card", name: "Visa" },
      { id: "joint", name: "Household", isJoint: true },
    ] as never);
  });

  it("keeps the server's order and links the chosen row", async () => {
    vi.mocked(sharedExpensesApi.transactionCandidates).mockResolvedValue(
      page({
        items: [
          sharedLinkTransactionFixture({ transactionId: "a", payeeName: "Zebra" }),
          sharedLinkTransactionFixture({ transactionId: "b", payeeName: "Apple" }),
        ],
      }),
    );
    vi.mocked(sharedExpensesApi.linkTransaction).mockResolvedValue({ id: "l" });
    const { onLinked } = await show();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Zebra");
    expect(rows[1]).toHaveTextContent("Apple");
    await press(/^Link Apple/);
    expect(sharedExpensesApi.linkTransaction).toHaveBeenCalledWith(
      "group",
      "entry",
      "b",
    );
    expect(onLinked).toHaveBeenCalledOnce();
  });

  it("asks the server for every filter, and offers no joint account", async () => {
    await show();
    expect(asked()).toEqual({});
    const account = screen.getByLabelText("Account");
    expect(account).not.toHaveTextContent("Household");
    await act(async () =>
      fireEvent.change(account, { target: { value: "card" } }),
    );
    expect(asked()).toEqual({ accountId: "card" });
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Search your transactions"), {
        target: { value: " bistro " },
      }),
    );
    // What was typed has not been asked yet: the old rows are not its answer.
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual({ accountId: "card", search: "bistro" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("listitem")).toBeInTheDocument(),
    );
  });

  it("walks the pages by the offsets the server gave, and starts over on a new filter", async () => {
    vi.mocked(sharedExpensesApi.transactionCandidates).mockImplementation(
      async (_group, _entry, query) =>
        page({ nextOffset: query.offset === 100 ? null : (query.offset ?? 0) + 50 }),
    );
    await show();
    expect(screen.getByRole("button", { name: "Previous Page" })).toBeDisabled();
    await press("Next Page");
    await press("Next Page");
    expect(asked()).toEqual({ offset: 100 });
    expect(screen.getByRole("button", { name: "Next Page" })).toBeDisabled();
    await press("Previous Page");
    expect(asked()).toEqual({ offset: 50 });
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Account"), {
        target: { value: "card" },
      }),
    );
    expect(asked()).toEqual({ accountId: "card" });
  });

  it("names the dates searched when nothing matches, and widens them", async () => {
    vi.mocked(sharedExpensesApi.transactionCandidates).mockResolvedValue(
      page({ items: [] }),
    );
    await show();
    expect(
      screen.getByRole("heading", { name: /No matching transactions from .*2026/ }),
    ).toBeInTheDocument();
    await press("Search a Wider Period");
    expect(asked()).toEqual({ startDate: "2025-08-26", endDate: "2027-12-24" });
  });

  it("reads a failed load as a failure with a retry, never as no matches", async () => {
    vi.mocked(sharedExpensesApi.transactionCandidates).mockRejectedValueOnce(
      new Error("down"),
    );
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("down");
    expect(screen.queryByText(/No matching transactions/)).not.toBeInTheDocument();
    await press("Try Again");
    expect(screen.getByRole("listitem")).toBeInTheDocument();
  });

  it("stays open on Back while a link is saving, and keeps its history entry", async () => {
    __resetModalStateForTesting();
    vi.mocked(sharedExpensesApi.linkTransaction).mockReturnValue(
      new Promise(() => {}),
    );
    const { onClose } = await show();
    await press(/^Link Bistro/);
    const pushed = vi.spyOn(window.history, "pushState");
    try {
      await act(async () => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(pushed).toHaveBeenCalledOnce();
    } finally {
      pushed.mockRestore();
    }
  });

  it("shows the server's refusal and stays open", async () => {
    vi.mocked(sharedExpensesApi.linkTransaction).mockRejectedValue({
      response: { data: { message: "Already linked to Brunch." } },
    });
    const { onLinked } = await show();
    await press(/^Link Bistro/);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Already linked to Brunch.",
    );
    expect(onLinked).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Link Bistro/ })).toBeEnabled();
  });
});
