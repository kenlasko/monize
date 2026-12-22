import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@/test/render";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import {
  sharedEntryFixture,
  sharedGroupFixture,
} from "@/components/shared-expenses/__fixtures__/shared-fixtures";
import type { SharedEntry } from "@/types/shared-expense";
import SharedGroupPage from "./page";

const ENTRY_ID = "5f0c8a52-3f0e-4a0c-9d0c-1f8f6f1f2a11";
const nav = vi.hoisted(() => ({ query: "", push: vi.fn() }));

vi.mock("@/components/auth/ProtectedRoute", () => ({
  ProtectedRoute: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/layout/PageLayout", () => ({
  PageLayout: ({ children }: { children: ReactNode }) => children,
}));
/** Every dialog the page loads, reduced to the entry the detail was given. */
vi.mock("next/dynamic", () => ({
  default: () =>
    function Stub({
      entry,
      onOpenTransaction,
    }: {
      entry?: SharedEntry;
      onOpenTransaction?: (id: string) => void;
    }) {
      return entry && onOpenTransaction ? (
        <button onClick={() => onOpenTransaction("tx")}>
          Detail of {entry.title}
        </button>
      ) : null;
    },
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useParams: () => ({ groupId: "group" }),
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));
vi.mock("@/lib/shared-expenses", async (original) => ({
  ...(await original<typeof import("@/lib/shared-expenses")>()),
  sharedExpensesApi: { group: vi.fn(), groups: vi.fn(), entry: vi.fn() },
}));

describe("Opening one entry from the address", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.query = `entry=${ENTRY_ID}`;
    const group = sharedGroupFixture({ id: "group" });
    vi.mocked(sharedExpensesApi.groups).mockResolvedValue([group]);
    vi.mocked(sharedExpensesApi.group).mockResolvedValue(group);
  });

  it("opens the entry, and goes on to its linked transaction", async () => {
    vi.mocked(sharedExpensesApi.entry).mockResolvedValue(
      sharedEntryFixture({ id: ENTRY_ID, title: "Old dinner" }),
    );
    await act(async () => render(<SharedGroupPage />));
    expect(sharedExpensesApi.entry).toHaveBeenCalledWith("group", ENTRY_ID);
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Detail of Old dinner" }),
      ),
    );
    await waitFor(() =>
      expect(nav.push).toHaveBeenCalledWith(
        "/transactions?accountStatus=all&targetTransactionId=tx",
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Detail of Old dinner" }),
    ).not.toBeInTheDocument();
  });

  it("leaves the entry the reader opened while the address's was loading", async () => {
    const other = sharedEntryFixture({ id: "other", title: "New lunch" });
    vi.mocked(sharedExpensesApi.group).mockResolvedValue({
      ...sharedGroupFixture({ id: "group" }),
      entries: [other],
    });
    let answer!: (entry: SharedEntry) => void;
    vi.mocked(sharedExpensesApi.entry).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await act(async () => render(<SharedGroupPage />));
    await act(async () =>
      fireEvent.click(screen.getByRole("row", { name: /New lunch/ })),
    );
    await act(async () =>
      answer(sharedEntryFixture({ id: ENTRY_ID, title: "Old dinner" })),
    );
    expect(
      screen.getByRole("button", { name: "Detail of New lunch" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Detail of Old dinner" }),
    ).not.toBeInTheDocument();
  });

  it("says so when the entry cannot be opened, and tries again", async () => {
    vi.mocked(sharedExpensesApi.entry)
      .mockRejectedValueOnce(new Error("404"))
      .mockResolvedValue(sharedEntryFixture({ id: ENTRY_ID }));
    await act(async () => render(<SharedGroupPage />));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This entry could not be opened",
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Try Again" })),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Detail of Dinner" }),
    ).toBeInTheDocument();
  });

  it("asks for nothing when the address names no entry id", async () => {
    nav.query = "entry=nonsense";
    await act(async () => render(<SharedGroupPage />));
    expect(sharedExpensesApi.entry).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This entry could not be opened",
    );
    expect(
      screen.queryByRole("button", { name: "Try Again" }),
    ).not.toBeInTheDocument();
  });
});
