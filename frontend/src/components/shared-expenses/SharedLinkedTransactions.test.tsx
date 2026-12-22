import { flushSync } from "react-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@/test/render";
import type { TransactionFormDraft } from "@/components/transactions/transaction-form-draft";
import { __resetModalStateForTesting } from "@/components/ui/Modal";
import { payeesApi } from "@/lib/payees";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntry, SharedEntryLinks } from "@/types/shared-expense";
import { TransactionStatus } from "@/types/transaction";
import { SharedLinkedTransactions } from "./SharedLinkedTransactions";
import {
  sharedEntryFixture,
  sharedGroupFixture,
  sharedLinkTransactionFixture,
} from "./__fixtures__/shared-fixtures";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("@/lib/shared-expenses", async (original) => ({
  ...(await original<typeof import("@/lib/shared-expenses")>()),
  sharedExpensesApi: {
    entryLinks: vi.fn(),
    unlinkTransaction: vi.fn(),
    people: vi.fn(),
  },
}));
vi.mock("@/lib/payees", () => ({ payeesApi: { getById: vi.fn() } }));
/** The money form, reduced to what it was opened with and its two ways out. */
const forms = vi.hoisted(() => ({ draft: null as unknown }));
vi.mock("next/dynamic", () => ({
  default: () =>
    function FormStub({
      draft,
      onSuccess,
    }: {
      draft: unknown;
      onSuccess: () => void;
    }) {
      forms.draft = draft;
      return <button onClick={onSuccess}>Save the transaction</button>;
    },
}));

const linked = (patch: Partial<SharedEntryLinks> = {}): SharedEntryLinks => ({
  ownAmount: "-300.0000",
  currencyCode: "USD",
  items: [],
  ...patch,
});
const group = sharedGroupFixture({ currencyCode: "USD" });

async function show(
  answer: SharedEntryLinks,
  entry: SharedEntry = sharedEntryFixture({ currencyCode: "USD" }),
) {
  vi.mocked(sharedExpensesApi.entryLinks).mockResolvedValue(answer);
  const onOpen = vi.fn();
  const onChanged = vi.fn();
  await act(async () =>
    render(
      <SharedLinkedTransactions
        entry={entry}
        group={group}
        onOpen={onOpen}
        onChanged={onChanged}
      />,
    ),
  );
  return { onOpen, onChanged };
}
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole("button", { name })));
const createdDraft = async () => {
  await press("Create a Transaction");
  return forms.draft as TransactionFormDraft;
};

describe("SharedLinkedTransactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A dialog closed by an earlier test leaves its history pop outstanding.
    __resetModalStateForTesting();
    forms.draft = null;
  });

  describe("creating a transaction from the entry", () => {
    it("opens with the reader's own payment, not the entry's total (example 6)", async () => {
      await show(linked({ ownAmount: "-120.0000" }));
      expect(await createdDraft()).toEqual({
        mode: "normal",
        originalAmount: -120,
        originalCurrencyCode: "USD",
        date: "2026-10-25",
        description: "Dinner",
        sharedEntryId: "entry",
      });
      expect(sharedExpensesApi.people).not.toHaveBeenCalled();
    });

    it("keeps the entry's currency for the form to convert (example 8)", async () => {
      await show(linked({ ownAmount: "-90.0000", currencyCode: "EUR" }));
      expect(await createdDraft()).toMatchObject({
        originalAmount: -90,
        originalCurrencyCode: "EUR",
        date: "2026-10-25",
      });
    });

    it("offers nothing to somebody who paid nothing, and says why (example 7)", async () => {
      await show(linked({ ownAmount: "0.0000" }));
      expect(
        screen.getByText(/You did not pay or receive money in this entry/),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Create a Transaction" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Link a Transaction" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("No linked transactions yet."),
      ).not.toBeInTheDocument();
    });

    describe("from a repayment", () => {
      const repayment = (from: string, to: string) =>
        sharedEntryFixture({
          type: "REPAYMENT",
          title: "Repayment",
          currencyCode: "USD",
          fromParticipantId: from,
          toParticipantId: to,
          allocations: [],
        });
      const anna = {
        id: "person",
        name: "Anna",
        payeeId: "payee-anna",
        groups: [
          {
            groupId: "group",
            groupName: "Weekend",
            currencyCode: "USD",
            participantId: "anna",
            position: {} as never,
          },
        ],
      };

      it.each([
        ["sent", "me", "anna", "-100.0000", -100],
        ["received", "anna", "me", "100.0000", 100],
      ])(
        "is signed and names the other person's payee when %s",
        async (_direction, from, to, ownAmount, amount) => {
          vi.mocked(sharedExpensesApi.people).mockResolvedValue([anna]);
          vi.mocked(payeesApi.getById).mockResolvedValue({
            id: "payee-anna",
            name: "Anna Nowak",
          } as never);
          await show(linked({ ownAmount }), repayment(from, to));
          expect(await createdDraft()).toMatchObject({
            originalAmount: amount,
            payeeId: "payee-anna",
            payeeName: "Anna Nowak",
          });
          expect(payeesApi.getById).toHaveBeenCalledWith("payee-anna");
        },
      );

      it("opens without a payee when that person has none", async () => {
        vi.mocked(sharedExpensesApi.people).mockResolvedValue([
          { ...anna, payeeId: null },
        ]);
        await show(linked({ ownAmount: "-100.0000" }), repayment("me", "anna"));
        expect(await createdDraft()).not.toHaveProperty("payeeId");
        expect(toast.error).not.toHaveBeenCalled();
      });

      it("says the payee could not be loaded, and still opens the form", async () => {
        vi.mocked(sharedExpensesApi.people).mockRejectedValue(new Error("down"));
        await show(linked({ ownAmount: "-100.0000" }), repayment("me", "anna"));
        expect(await createdDraft()).toMatchObject({ originalAmount: -100 });
        expect(toast.error).toHaveBeenCalledWith(
          "The payee for this person could not be loaded. Choose it in the form.",
        );
      });
    });

    it("reads the links again once the transaction is saved", async () => {
      const { onChanged } = await show(linked());
      await press("Create a Transaction");
      await press("Save the transaction");
      expect(sharedExpensesApi.entryLinks).toHaveBeenCalledTimes(2);
      expect(onChanged).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole("button", { name: "Save the transaction" }),
      ).not.toBeInTheDocument();
    });
  });

  it("reads a failed load as a failure with a retry, never as no links", async () => {
    vi.mocked(sharedExpensesApi.entryLinks).mockRejectedValueOnce(
      new Error("Network Error"),
    );
    await act(async () =>
      render(
        <SharedLinkedTransactions
          entry={sharedEntryFixture()}
          group={group}
          onOpen={vi.fn()}
          onChanged={vi.fn()}
        />,
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your linked transactions could not be loaded",
    );
    expect(
      screen.queryByText("No linked transactions yet."),
    ).not.toBeInTheDocument();
    vi.mocked(sharedExpensesApi.entryLinks).mockResolvedValue(linked());
    await press("Try Again");
    expect(screen.getByText("No linked transactions yet.")).toBeInTheDocument();
  });

  it("shows both amounts of a foreign row and its current state", async () => {
    await show(
      linked({
        items: [
          {
            id: "link",
            ...sharedLinkTransactionFixture({
              amount: -98.1,
              originalAmount: -90,
              originalCurrencyCode: "EUR",
              status: TransactionStatus.VOID,
            }),
          },
        ],
      }),
    );
    const row = within(
      screen.getByRole("region", { name: "Linked Transactions" }),
    ).getByRole("listitem");
    expect(row).toHaveTextContent("Bistro");
    expect(row).toHaveTextContent("Visa");
    expect(row).toHaveTextContent(/98\.10/);
    expect(row).toHaveTextContent(/90\.00/);
    expect(row).toHaveTextContent("Void");
  });

  it("opens a linked transaction, and unlinks it only once confirmed", async () => {
    const item = { id: "link", ...sharedLinkTransactionFixture() };
    const { onOpen, onChanged } = await show(linked({ items: [item] }));
    await press("Open Bistro");
    expect(onOpen).toHaveBeenCalledWith("tx");

    await press("Unlink Bistro");
    expect(screen.getByText(/Both records stay as they are/)).toBeVisible();
    await press("Cancel");
    expect(sharedExpensesApi.unlinkTransaction).not.toHaveBeenCalled();

    await press("Unlink Bistro");
    vi.mocked(sharedExpensesApi.entryLinks).mockResolvedValue(linked());
    await press("Unlink");
    expect(sharedExpensesApi.unlinkTransaction).toHaveBeenCalledWith("link");
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.getByText("No linked transactions yet.")).toBeInTheDocument();
  });

  it("keeps the link on screen when unlinking fails", async () => {
    vi.mocked(sharedExpensesApi.unlinkTransaction).mockRejectedValue(
      new Error(""),
    );
    const item = { id: "link", ...sharedLinkTransactionFixture() };
    const { onChanged } = await show(linked({ items: [item] }));
    await press("Unlink Bistro");
    await press("Unlink");
    expect(toast.error).toHaveBeenCalledWith(
      "The transaction could not be unlinked. Try again.",
    );
    expect(onChanged).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Open Bistro" }),
    ).toBeInTheDocument();
  });

  it("keeps a cancelled entry's links but offers no new one", async () => {
    const item = { id: "link", ...sharedLinkTransactionFixture() };
    await show(
      linked({ items: [item] }),
      sharedEntryFixture({ state: "REVERSED" }),
    );
    expect(
      screen.getByRole("button", { name: "Unlink Bistro" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/This entry is cancelled/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Link a Transaction" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["beside the payee", "Bistro"],
    ["in place of a missing payee", null],
  ])("makes an address in the description a link %s", async (_where, payeeName) => {
    const row = sharedLinkTransactionFixture({
      payeeName,
      description: "Receipt https://example.com/r/1",
    });
    await show(linked({ items: [{ id: "link", ...row }] }));
    expect(
      screen.getByRole("link", { name: "https://example.com/r/1" }),
    ).toHaveAttribute("href", "https://example.com/r/1");
  });

  it("closes the unlink confirmation on Back while the page re-renders", async () => {
    vi.mocked(sharedExpensesApi.entryLinks).mockResolvedValue(
      linked({ items: [{ id: "link", ...sharedLinkTransactionFixture() }] }),
    );
    // A new tree each time, as the router makes one.
    const section = () => (
      <SharedLinkedTransactions
        entry={sharedEntryFixture({ currencyCode: "USD" })}
        group={group}
        onOpen={() => {}}
        onChanged={() => {}}
      />
    );
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(section());
    });
    // The router listens before any dialog does, and what it re-renders is
    // committed before the next listener of the same event runs.
    const router = () => flushSync(() => view.rerender(section()));
    window.addEventListener("popstate", router);
    try {
      await act(async () =>
        fireEvent.click(screen.getByRole("button", { name: /^Unlink / })),
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      await act(async () => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally {
      window.removeEventListener("popstate", router);
    }
  });
});
