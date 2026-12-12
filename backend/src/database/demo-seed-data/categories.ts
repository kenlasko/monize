/**
 * The demo's categories. Every row carries a Lucide icon name (the same set
 * the icon picker offers), so the register, the pickers and the category
 * pages show a distinct mark per subcategory rather than each child repeating
 * its parent's. Subcategories inherit their parent's colour.
 */

export type DemoCategoryType = "income" | "expense" | "transfer";

export interface DemoSubcategory {
  name: string;
  icon: string;
}

export interface DemoCategory {
  name: string;
  type: DemoCategoryType;
  icon: string;
  color: string;
  subs: DemoSubcategory[];
}

export const demoCategories: DemoCategory[] = [
  // Income
  {
    name: "Salary",
    type: "income",
    icon: "wallet",
    color: "#2ECC71",
    subs: [],
  },
  {
    name: "Freelance",
    type: "income",
    icon: "briefcase",
    color: "#1ABC9C",
    subs: [],
  },
  {
    name: "Investment Income",
    type: "income",
    icon: "trending-up",
    color: "#3498DB",
    subs: [],
  },
  {
    name: "Other Income",
    type: "income",
    icon: "banknote",
    color: "#16A085",
    subs: [],
  },

  // Expense
  {
    name: "Housing",
    type: "expense",
    icon: "house",
    color: "#E74C3C",
    subs: [
      { name: "Rent/Mortgage", icon: "key-round" },
      { name: "Mortgage Interest", icon: "percent" },
      { name: "Utilities", icon: "plug" },
      { name: "Property Tax", icon: "landmark" },
      { name: "Maintenance", icon: "hammer" },
    ],
  },
  {
    name: "Transportation",
    type: "expense",
    icon: "car",
    color: "#3498DB",
    subs: [
      { name: "Fuel", icon: "fuel" },
      { name: "Public Transit", icon: "train-front" },
      { name: "Car Insurance", icon: "shield-check" },
      { name: "Maintenance", icon: "wrench" },
    ],
  },
  {
    name: "Food",
    type: "expense",
    icon: "utensils",
    color: "#E67E22",
    subs: [
      { name: "Groceries", icon: "shopping-cart" },
      { name: "Restaurants", icon: "chef-hat" },
      { name: "Coffee Shops", icon: "coffee" },
    ],
  },
  {
    name: "Shopping",
    type: "expense",
    icon: "shopping-bag",
    color: "#9B59B6",
    subs: [
      { name: "Clothing", icon: "shirt" },
      { name: "Electronics", icon: "laptop" },
      { name: "Home Goods", icon: "sofa" },
    ],
  },
  {
    name: "Entertainment",
    type: "expense",
    icon: "clapperboard",
    color: "#F39C12",
    subs: [
      { name: "Movies", icon: "film" },
      { name: "Concerts", icon: "ticket" },
      { name: "Streaming Services", icon: "tv" },
      { name: "Games", icon: "gamepad-2" },
    ],
  },
  {
    name: "Health",
    type: "expense",
    icon: "heart-pulse",
    color: "#27AE60",
    subs: [
      { name: "Insurance", icon: "shield" },
      { name: "Doctor Visits", icon: "stethoscope" },
      { name: "Pharmacy", icon: "pill" },
      { name: "Gym", icon: "dumbbell" },
    ],
  },
  {
    name: "Education",
    type: "expense",
    icon: "graduation-cap",
    color: "#2980B9",
    subs: [
      { name: "Tuition", icon: "school" },
      { name: "Books", icon: "book-open" },
      { name: "Courses", icon: "laptop" },
    ],
  },
  {
    name: "Personal Care",
    type: "expense",
    icon: "sparkles",
    color: "#8E44AD",
    subs: [
      { name: "Haircut", icon: "scissors" },
      { name: "Cosmetics", icon: "brush" },
      { name: "Spa", icon: "droplets" },
    ],
  },
  {
    name: "Bills & Utilities",
    type: "expense",
    icon: "file-text",
    color: "#C0392B",
    subs: [
      { name: "Phone", icon: "smartphone" },
      { name: "Internet", icon: "wifi" },
      { name: "Electricity", icon: "zap" },
      { name: "Water", icon: "droplet" },
      { name: "Insurance", icon: "shield-check" },
    ],
  },
  // Withheld from each paycheque; the payroll deduction rules cap CPP and EI.
  {
    name: "Payroll Taxes",
    type: "expense",
    icon: "receipt",
    color: "#6C5CE7",
    subs: [
      { name: "Income Tax", icon: "landmark" },
      { name: "CPP", icon: "piggy-bank" },
      { name: "EI", icon: "shield" },
    ],
  },
  {
    name: "Gifts & Donations",
    type: "expense",
    icon: "gift",
    color: "#E91E63",
    subs: [],
  },
  {
    name: "Travel",
    type: "expense",
    icon: "plane",
    color: "#00BCD4",
    subs: [],
  },
  {
    name: "Miscellaneous",
    type: "expense",
    icon: "package",
    color: "#95A5A6",
    subs: [],
  },
  // The Bitcoin Wallet's network fee (crypto-accounts spec decision 9).
  {
    name: "Fees",
    type: "expense",
    icon: "circle-dollar-sign",
    color: "#7F8C8D",
    subs: [{ name: "Network fee", icon: "bitcoin" }],
  },

  // Transfer: the set the default category import gives a new user, on the
  // demo's transfers so the register, the breakdown's Transfers group and the
  // budget wizard show money moving between the user's own accounts.
  {
    name: "Transfers",
    type: "transfer",
    icon: "arrow-left-right",
    color: "#607D8B",
    subs: [
      { name: "Savings Contributions", icon: "piggy-bank" },
      { name: "Credit Card Payments", icon: "credit-card" },
      { name: "Investment Contributions", icon: "chart-line" },
      { name: "RRSP Contributions", icon: "landmark" },
      { name: "Between Own Accounts", icon: "repeat" },
    ],
  },
];

/** Every category path the demo defines: `Parent` and `Parent > Child`. */
export function demoCategoryPaths(): Set<string> {
  const paths = new Set<string>();
  for (const cat of demoCategories) {
    paths.add(cat.name);
    for (const sub of cat.subs) paths.add(`${cat.name} > ${sub.name}`);
  }
  return paths;
}
