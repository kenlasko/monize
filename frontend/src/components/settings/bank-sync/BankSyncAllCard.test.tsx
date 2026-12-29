import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@/test/render";
import toast from "react-hot-toast";
import messages from "@/i18n/messages/en/settings.json";
import type { BankSyncAccount, BankSyncConnection } from "@/types/bank-sync";
import { BankSyncAllCard, TIME_SAVE_DELAY_MS } from "./BankSyncAllCard";

vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const syncAll = vi.fn();
const getSchedule = vi.fn();
const updateSchedule = vi.fn();
vi.mock("@/lib/bank-sync", () => ({
  bankSyncApi: {
    syncAll: (...args: unknown[]) => syncAll(...args),
    getSchedule: (...args: unknown[]) => getSchedule(...args),
    updateSchedule: (...args: unknown[]) => updateSchedule(...args),
  },
}));

const account = (id: string, over: Partial<BankSyncAccount> = {}) =>
  ({
    id,
    displayName: `Account ${id}`,
    identifierMasked: null,
    accountId: `m-${id}`,
    needsPreview: false,
    ...over,
  }) as BankSyncAccount;

const connection = (
  id: string,
  accounts: BankSyncAccount[],
  over: Partial<BankSyncConnection> = {},
) =>
  ({ id, provider: "simplefin", status: "active", accounts, ...over }) as BankSyncConnection;

const result = (bankAccountId: string, imported: number) => ({
  bankAccountId,
  imported,
  skipped: 0,
  refused: {},
});

const onChanged = vi.fn();
async function renderCard(
  connections: BankSyncConnection[] = [
    connection("c1", [account("a")]),
    connection("c2", [account("b")], { provider: "enable_banking" }),
  ],
  disabled = false,
) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <BankSyncAllCard
        connections={connections}
        disabled={disabled}
        onChanged={onChanged}
      />,
    );
  });
  return view;
}
const button = () => screen.getByRole("button", { name: "Sync all banks" });
const time = () => screen.getByLabelText("Daily sync time (America/New_York)");

beforeEach(() => {
  vi.clearAllMocks();
  getSchedule.mockResolvedValue({
    time: "00:17",
    timezone: "America/New_York",
  });
});

describe("Sync all banks", () => {
  it("syncs every bank with one request, whichever the provider, and reports them together", async () => {
    syncAll.mockResolvedValue([result("a", 2), result("b", 3)]);
    await renderCard();
    await act(async () => {
      fireEvent.click(button());
    });
    expect(syncAll).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("5"),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("names the account left out until its preview, by the bank's own label", async () => {
    syncAll.mockResolvedValue([
      result("a", 1),
      { bankAccountId: "b", error: { code: "needs_preview", message: "x" } },
    ]);
    await renderCard([
      connection("c1", [account("a"), account("b", { needsPreview: true })]),
    ]);
    expect(button()).toBeEnabled();
    await act(async () => {
      fireEvent.click(button());
    });
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("Account b"),
      expect.anything(),
    );
  });

  it("has nothing to sync while every account waits for its preview, and says so", async () => {
    await renderCard([
      connection("c1", [account("a", { needsPreview: true })]),
    ]);
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription(/Preview and import each/);
  });

  it("names the accounts that wait, by bank, and only those a sync would read", async () => {
    const waiting = { needsPreview: true };
    await renderCard([
      connection(
        "c1",
        [
          account("a", waiting),
          account("b", { ...waiting, displayName: null, identifierMasked: "*42" }),
          account("unlinked", { accountId: null }),
        ],
        { institutionName: "First Bank" },
      ),
      connection("c2", [account("c", waiting)], {
        institutionName: "Stopped Bank",
        status: "revoked",
      }),
    ]);
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(
      ["First Bank: Account a and *42"],
    );
  });

  it.each([
    [
      { isAxiosError: true, response: { status: 504 } },
      messages.bankSync.sync.outcomeUnknown,
    ],
    [new Error(""), messages.bankSync.all.syncFailed],
  ])("tells a lost answer from a refusal (%#)", async (error, message) => {
    syncAll.mockRejectedValue(error);
    await renderCard();
    await act(async () => {
      fireEvent.click(button());
    });
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("is not shown with no active linked account, and is off in demo mode", async () => {
    await renderCard([
      connection("c1", [account("a", { accountId: null })]),
      connection("c2", [account("b")], { status: "expired" }),
    ]);
    expect(screen.queryByText("All banks")).toBeNull();
    expect(getSchedule).not.toHaveBeenCalled();

    await renderCard(undefined, true);
    expect(button()).toBeDisabled();
    expect(time()).toBeDisabled();
  });
});

describe("the daily sync time", () => {
  it("saves once, when the reader leaves the box, not on each part typed", async () => {
    updateSchedule.mockResolvedValue({
      time: "20:00",
      timezone: "America/New_York",
    });
    await renderCard();
    expect(time()).toHaveValue("00:17");
    fireEvent.change(time(), { target: { value: "20:17" } });
    fireEvent.change(time(), { target: { value: "20:00" } });
    expect(updateSchedule).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.blur(time());
    });
    expect(updateSchedule.mock.calls).toEqual([["20:00"]]);
    expect(toast.success).toHaveBeenCalledWith("Daily sync time saved");

    // Leaving it again unchanged writes nothing.
    await act(async () => {
      fireEvent.blur(time());
    });
    expect(updateSchedule).toHaveBeenCalledTimes(1);
  });

  it("saves a picked time after a pause, though the box never loses focus", async () => {
    updateSchedule.mockResolvedValue({});
    await renderCard();
    vi.useFakeTimers();
    try {
      fireEvent.change(time(), { target: { value: "20:17" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIME_SAVE_DELAY_MS - 1);
      });
      fireEvent.change(time(), { target: { value: "20:00" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIME_SAVE_DELAY_MS - 1);
      });
      expect(updateSchedule).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(updateSchedule.mock.calls).toEqual([["20:00"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a change still waiting when the reader leaves the page", async () => {
    updateSchedule.mockResolvedValue({});
    const view = await renderCard();
    fireEvent.change(time(), { target: { value: "20:00" } });
    await act(async () => {
      view.unmount();
    });
    expect(updateSchedule.mock.calls).toEqual([["20:00"]]);
  });

  it("goes back to the stored time when the save is refused or the box is emptied", async () => {
    updateSchedule.mockRejectedValue(new Error("no"));
    await renderCard();
    fireEvent.change(time(), { target: { value: "20:00" } });
    await act(async () => {
      fireEvent.keyDown(time(), { key: "Enter" });
    });
    expect(updateSchedule).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(time()).toHaveValue("00:17");

    fireEvent.change(time(), { target: { value: "" } });
    await act(async () => {
      fireEvent.blur(time());
    });
    expect(updateSchedule).toHaveBeenCalledTimes(1);
    expect(time()).toHaveValue("00:17");
  });

  describe("with a second time picked while the first is still being saved", () => {
    /** Pick each time in turn; the answers are given later, in order. */
    const pickAll = async (times: string[]) => {
      const answers: { resolve: () => void; reject: () => void }[] = [];
      updateSchedule.mockImplementation(
        () =>
          new Promise((resolve, reject) =>
            answers.push({
              resolve: () => resolve({}),
              reject: () => reject(new Error("no")),
            }),
          ),
      );
      await renderCard();
      for (const value of times) await pick(value);
      return async (index: number, how: "resolve" | "reject") => {
        await act(async () => answers[index][how]());
      };
    };
    const pick = async (value: string) => {
      fireEvent.change(time(), { target: { value } });
      await act(async () => {
        fireEvent.blur(time());
      });
    };

    it("goes back to the time the server holds when both are refused, and can save the first again", async () => {
      const answer = await pickAll(["20:00", "21:00"]);
      await answer(0, "reject");
      expect(time()).toHaveValue("21:00");
      await answer(1, "reject");
      expect(time()).toHaveValue("00:17");

      await pick("20:00");
      expect(updateSchedule.mock.calls).toEqual([
        ["20:00"],
        ["21:00"],
        ["20:00"],
      ]);
    });

    it("goes back to the first when only the second is refused", async () => {
      const answer = await pickAll(["20:00", "21:00"]);
      await answer(0, "resolve");
      await answer(1, "reject");
      expect(time()).toHaveValue("20:00");
    });

    it("keeps a time picked twice when only its first save is refused", async () => {
      const answer = await pickAll(["20:00", "21:00", "20:00"]);
      await answer(0, "reject");
      expect(time()).toHaveValue("20:00");
      await answer(1, "resolve");
      await answer(2, "resolve");
      expect(time()).toHaveValue("20:00");
    });
  });

  it("says a time that could not be read was not read, and offers a retry", async () => {
    getSchedule.mockRejectedValueOnce(new Error("down"));
    await renderCard();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load the daily sync time.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(time()).toHaveValue("00:17");
  });
});
