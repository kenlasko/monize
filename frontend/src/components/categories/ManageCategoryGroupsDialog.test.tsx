import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@/test/render";
import { ManageCategoryGroupsDialog } from "./ManageCategoryGroupsDialog";

const mockGetAll = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("@/lib/category-groups", () => ({
  categoryGroupsApi: {
    getAll: (...a: unknown[]) => mockGetAll(...a),
    create: (...a: unknown[]) => mockCreate(...a),
    update: (...a: unknown[]) => mockUpdate(...a),
    delete: (...a: unknown[]) => mockDelete(...a),
  },
}));

vi.mock("@/lib/logger", () => ({
  createLogger: () => ({
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  }),
}));

const group = (
  id: string,
  name: string,
  categoryCount: number,
  customReportCount = 0,
) => ({
  id,
  name,
  description: null,
  createdAt: "2026-01-01T00:00:00Z",
  categoryCount,
  customReportCount,
});

function conflict(message: string) {
  return Object.assign(new Error("Request failed"), {
    response: { status: 409, data: { message } },
  });
}

describe("ManageCategoryGroupsDialog", () => {
  const onClose = vi.fn();
  const onChanged = vi.fn();

  const open = async () => {
    await act(async () => {
      render(
        <ManageCategoryGroupsDialog
          isOpen
          onClose={onClose}
          onChanged={onChanged}
        />,
      );
    });
    await screen.findByText("Household");
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAll.mockResolvedValue([
      group("g1", "Household", 3),
      group("g2", "Work", 1),
    ]);
  });

  it("lists the groups with their category counts", async () => {
    await open();
    expect(screen.getByText("3 categories")).toBeInTheDocument();
    expect(screen.getByText("1 category")).toBeInTheDocument();
  });

  it("creates a group, reloads and reports the change", async () => {
    mockCreate.mockResolvedValue(group("g3", "Travel", 0));
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), {
      target: { value: "Travel" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({ name: "Travel" }),
    );
    expect(mockGetAll).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
  });

  it("requires a name before creating", async () => {
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    expect(
      await screen.findByText("A group name is required"),
    ).toBeInTheDocument();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("shows a duplicate name (409) inline and keeps the dialog usable", async () => {
    mockCreate.mockRejectedValue(
      conflict('A category group named "household" already exists'),
    );
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), {
      target: { value: "household" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already exists",
    );
    expect(onChanged).not.toHaveBeenCalled();
    // The refused name stays in the field to be corrected.
    expect(screen.getByRole("textbox", { name: "New group name" })).toHaveValue("household");
  });

  it("keeps a refused group's description in the add row", async () => {
    mockCreate.mockRejectedValue(
      conflict('A category group named "Household" already exists'),
    );
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), {
      target: { value: "Household" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Description (optional)" }), {
      target: { value: "Rent and repairs" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(screen.getByRole("textbox", { name: "Description (optional)" })).toHaveValue("Rent and repairs");
  });

  it("gives every field in the add and edit rows its own id", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit group Work" }));
    const ids = screen.getAllByRole("textbox").map((el) => el.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids).not.toContain("input-undefined");
  });

  it("edits a group's name inline", async () => {
    mockUpdate.mockResolvedValue(group("g2", "Office", 1));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit group Work" }));
    const input = screen.getByRole("textbox", { name: "Rename Work" });
    fireEvent.change(input, { target: { value: "Office" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("g2", { name: "Office", description: null }),
    );
    expect(onChanged).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Rename Work" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows a rename conflict inline and stays in the rename field", async () => {
    mockUpdate.mockRejectedValue(
      conflict('A category group named "Household" already exists'),
    );
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit group Work" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rename Work" }), {
      target: { value: "Household" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "already exists",
    );
    expect(
      screen.getByRole("textbox", { name: "Rename Work" }),
    ).toBeInTheDocument();
  });

  it("creates a group with a description, and leaves an empty one out", async () => {
    mockCreate.mockResolvedValue(group("g3", "Pets", 0));
    await open();
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), {
      target: { value: "Pets" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Description (optional)" }), {
      target: { value: "  Food and vet  " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({ name: "Pets", description: "Food and vet" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Description (optional)" })).toHaveValue(""),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "New group name" }), {
      target: { value: "Kids" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    });
    await waitFor(() => expect(mockCreate).toHaveBeenLastCalledWith({ name: "Kids" }));
  });

  it("shows a description under its group and edits it, clearing to null", async () => {
    mockGetAll.mockResolvedValue([
      { ...group("g1", "Household", 3), description: "The house" },
      group("g2", "Work", 1),
    ]);
    mockUpdate.mockResolvedValue(group("g1", "Household", 3));
    await open();
    expect(screen.getByText("The house")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit group Household" }));
    const description = screen.getByRole("textbox", { name: "Description of Household" });
    expect(description).toHaveValue("The house");
    fireEvent.change(description, { target: { value: "" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith("g1", { name: "Household", description: null }),
    );
  });

  it("confirms a delete naming how many categories lose the group", async () => {
    mockDelete.mockResolvedValue({ categoriesCleared: 3 });
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete group Household" }),
    );
    expect(
      screen.getByText(
        '3 categories will lose the group "Household". The categories are kept.',
      ),
    ).toBeInTheDocument();
    expect(mockDelete).not.toHaveBeenCalled();

    const confirm = screen.getAllByRole("button", { name: "Delete" }).at(-1)!;
    await act(async () => {
      fireEvent.click(confirm);
    });
    // No report filters on it, so nothing is cleared beyond the categories.
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith("g1", false));
    expect(onChanged).toHaveBeenCalled();
  });

  it("names the saved reports filtering on the group, and clears them on confirm", async () => {
    mockGetAll.mockResolvedValue([group("g1", "Household", 0, 2)]);
    mockDelete.mockResolvedValue({
      categoriesCleared: 0,
      customReportsCleared: 2,
    });
    await open();
    fireEvent.click(
      screen.getByRole("button", { name: "Delete group Household" }),
    );
    expect(
      screen.getByText(
        'No category uses the group "Household". It will be deleted. 2 saved custom reports filter on this group and will no longer filter by it.',
      ),
    ).toBeInTheDocument();

    const confirm = screen.getAllByRole("button", { name: "Delete" }).at(-1)!;
    await act(async () => {
      fireEvent.click(confirm);
    });
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith("g1", true));
  });

  it("shows the 409 inline when a report started filtering on the group after the list loaded", async () => {
    mockDelete.mockRejectedValue(
      conflict("1 saved custom reports filter on this group"),
    );
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Delete group Work" }));
    const confirm = screen.getAllByRole("button", { name: "Delete" }).at(-1)!;
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "1 saved custom reports filter on this group",
    );
    expect(mockDelete).toHaveBeenCalledWith("g2", false);
  });

  it("deletes nothing when the confirmation is cancelled", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Delete group Work" }));
    expect(
      screen.getByText(
        '1 category will lose the group "Work". The category is kept.',
      ),
    ).toBeInTheDocument();
    const dialog = screen.getAllByRole("dialog").at(-1)!;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mockDelete).not.toHaveBeenCalled();
  });
});
