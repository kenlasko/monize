import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@/test/render";
import { CategoryList } from "./CategoryList";
import { Category } from "@/types/category";
import { useHiddenColumnsStore } from "@/store/hiddenColumnsStore";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => "/categories",
  useSearchParams: () => new URLSearchParams(),
}));

const mockCategoriesApi = {
  getUsage: vi.fn().mockResolvedValue({ count: 0, movableCount: 0 }),
  reassignTransactions: vi.fn().mockResolvedValue(undefined),
  delete: vi.fn().mockResolvedValue(undefined),
};

vi.mock("@/lib/categories", () => ({
  categoriesApi: {
    getUsage: (...args: any[]) => mockCategoriesApi.getUsage(...args),
    reassignTransactions: (...args: any[]) =>
      mockCategoriesApi.reassignTransactions(...args),
    delete: (...args: any[]) => mockCategoriesApi.delete(...args),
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

vi.mock("@/lib/categoryUtils", () => ({
  buildCategoryTree: (cats: any[]) =>
    cats.map((c: any) => ({ category: c, level: 0 })),
}));

function makeCategory(
  overrides: Partial<Category> & { id: string; name: string },
): Category {
  return {
    userId: "user-1",
    parentId: null,
    parent: null,
    children: [],
    description: null,
    icon: null,
    color: null,
    effectiveColor: null,
    effectiveIcon: null,
    autoSign: null,
    effectiveAutoSign: true,
    categoryType: "expense",
    isSystem: false,
    createdAt: "2026-01-01T00:00:00Z",
    transactionCount: 0,
    ...overrides,
  };
}

describe("CategoryList grouping and the Group and Tax columns", () => {
  const onEdit = vi.fn();
  const onRefresh = vi.fn();

  const categories: Category[] = [
    makeCategory({
      id: "groceries",
      name: "Groceries",
      categoryGroupId: "g-house",
      effectiveCategoryGroupId: "g-house",
      effectiveCategoryGroupName: "Household",
    }),
    // Names no group of its own: inherits Household from Groceries.
    makeCategory({
      id: "organic",
      name: "Organic",
      parentId: "groceries",
      categoryGroupId: null,
      effectiveCategoryGroupId: "g-house",
      effectiveCategoryGroupName: "Household",
    }),
    makeCategory({
      id: "rent",
      name: "Rent",
      categoryGroupId: "g-fixed",
      effectiveCategoryGroupId: "g-fixed",
      effectiveCategoryGroupName: "Fixed costs",
      taxInclude: true,
      taxTreatment: "DEDUCTIBLE",
      taxPercentage: 50,
    }),
    makeCategory({
      id: "misc",
      name: "Misc",
      taxInclude: false,
      taxTreatment: "CREDIT",
      taxPercentage: 10,
    }),
  ];

  const renderList = (list: Category[] = categories) =>
    render(
      <CategoryList categories={list} onEdit={onEdit} onRefresh={onRefresh} />,
    );

  const groupBy = (label: string) =>
    fireEvent.click(
      within(screen.getByRole("group", { name: "Group by" })).getByRole(
        "button",
        { name: label },
      ),
    );

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useHiddenColumnsStore.setState({ columns: {} });
  });

  it("draws one flat tree, with no section headers, until grouped", () => {
    renderList();
    expect(
      screen.queryByRole("columnheader", { name: /Household/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "None" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("groups under effective groups in name order, then No group", () => {
    renderList();
    groupBy("Category group");

    const headers = screen
      .getAllByRole("columnheader")
      .filter((h) => h.getAttribute("scope") === "colgroup");
    expect(headers.map((h) => h.textContent)).toEqual([
      "Fixed costs1 category",
      "Household2 categories",
      "No group1 category",
    ]);

    const names = screen.getAllByRole("row").map((r) => r.textContent ?? "");
    const at = (name: string) => names.findIndex((n) => n.startsWith(name));
    expect(at("Fixed costs")).toBeLessThan(at("Rent"));
    expect(at("Rent")).toBeLessThan(at("Household"));
    // The subcategory stays under Household with its parent.
    expect(at("Household")).toBeLessThan(at("Groceries"));
    expect(at("Groceries")).toBeLessThan(at("Organic"));
    expect(at("Organic")).toBeLessThan(at("No group"));
    expect(at("No group")).toBeLessThan(at("Misc"));
  });

  it("files a subcategory under its inherited group, not its parent row alone", () => {
    // Organic inherits Household; with its parent filtered out it still shows,
    // as the root of its own tree in the Household section.
    renderList(categories.filter((c) => c.id !== "groceries"));
    groupBy("Category group");
    expect(screen.getByText("Organic")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: /Household/ }),
    ).toBeInTheDocument();
  });

  it("shows an own group plain and an inherited one muted with an accessible label", () => {
    renderList();
    const own = screen.getByRole("row", { name: /Groceries/ });
    const ownCell = within(own).getByText("Household");
    expect(ownCell).not.toHaveClass("italic");

    const inherited = within(
      screen.getByRole("row", { name: /Organic/ }),
    ).getByText("Household");
    expect(inherited).toHaveClass("italic");
    expect(inherited).toHaveTextContent("Household (inherited)");
  });

  it("shows the tax treatment only for a category on the tax reports", () => {
    renderList();
    expect(
      within(screen.getByRole("row", { name: /Rent/ })).getByText(
        "Deductible 50%",
      ),
    ).toBeInTheDocument();
    // Misc keeps CREDIT settings but is not included: nothing shown.
    const misc = screen.getByRole("row", { name: /Misc/ });
    expect(within(misc).queryByText(/Credit/)).not.toBeInTheDocument();
  });

  it("hides the Group and Tax columns from the Columns menu", async () => {
    renderList();
    expect(
      screen.getByRole("columnheader", { name: "Group" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Tax" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Group" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("columnheader", { name: "Group" }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("columnheader", { name: "Tax" }),
    ).toBeInTheDocument();
    expect(useHiddenColumnsStore.getState().columns).toEqual({
      categories: ["group"],
    });
    expect(screen.queryByText("Fixed costs")).not.toBeInTheDocument();
  });
  it("sorts by the Group and Tax columns, rows with no value last", () => {
    renderList();
    const names = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.textContent ?? "");
    fireEvent.click(screen.getByRole("columnheader", { name: /^Group/ }).querySelector("button")!);
    expect(names()[0]).toContain("Rent");
    fireEvent.click(screen.getByRole("columnheader", { name: /^Tax/ }).querySelector("button")!);
    expect(names()[0]).toContain("Rent");
    fireEvent.click(screen.getByRole("columnheader", { name: /^Tax/ }).querySelector("button")!);
    expect(names()[0]).toContain("Rent");
  });
});
