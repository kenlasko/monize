import {
  DEMO_GROSS_SALARY,
  DEMO_REGULAR_NET_PAY,
  demoPayrollDeductions,
} from "./payroll";

export interface DemoScheduledTransactionSplit {
  categoryPath: string;
  amount: number;
  memo: string;
}

export interface DemoScheduledTransaction {
  name: string;
  accountKey: string;
  payeeName: string;
  categoryPath: string;
  amount: number;
  frequency: string;
  dueDayOfMonth: number;
  autoPost: boolean;
  isTransfer?: boolean;
  transferAccountKey?: string;
  /** Where the bill is paid (`payment_website`), linked from the Post dialog. */
  paymentWebsite?: string;
  /** A payslip: the lines that add up to `amount`. */
  splits?: DemoScheduledTransactionSplit[];
}

export const demoScheduledTransactions: DemoScheduledTransaction[] = [
  {
    name: "Salary",
    accountKey: "chequing",
    payeeName: "Maple Leaf Technologies",
    categoryPath: "Salary",
    amount: DEMO_REGULAR_NET_PAY,
    frequency: "BIWEEKLY",
    dueDayOfMonth: 15,
    autoPost: true,
    // The bill the Payroll Deductions rules (below) are attached to.
    splits: [
      {
        categoryPath: "Salary",
        amount: DEMO_GROSS_SALARY,
        memo: "Gross salary",
      },
      ...demoPayrollDeductions.map((d) => ({
        categoryPath: d.categoryPath,
        amount: -d.perPaycheque,
        memo: d.memo,
      })),
    ],
  },
  {
    name: "Mortgage Payment",
    accountKey: "chequing",
    payeeName: "Scotiabank Mortgage",
    categoryPath: "Housing > Rent/Mortgage",
    amount: -2100.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 1,
    autoPost: true,
  },
  {
    name: "Hydro Bill",
    paymentWebsite: "https://www.hydroone.com",
    accountKey: "chequing",
    payeeName: "Hydro One",
    categoryPath: "Bills & Utilities > Electricity",
    amount: -120.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 12,
    autoPost: false,
  },
  {
    name: "Internet",
    paymentWebsite: "https://www.rogers.com",
    accountKey: "chequing",
    payeeName: "Rogers Internet",
    categoryPath: "Bills & Utilities > Internet",
    amount: -79.99,
    frequency: "MONTHLY",
    dueDayOfMonth: 14,
    autoPost: true,
  },
  {
    name: "Phone",
    paymentWebsite: "https://www.bell.ca",
    accountKey: "chequing",
    payeeName: "Bell Canada",
    categoryPath: "Bills & Utilities > Phone",
    amount: -65.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 20,
    autoPost: true,
  },
  {
    name: "Netflix",
    accountKey: "visa",
    payeeName: "Netflix",
    categoryPath: "Entertainment > Streaming Services",
    amount: -22.99,
    frequency: "MONTHLY",
    dueDayOfMonth: 18,
    autoPost: true,
  },
  {
    name: "Gym Membership",
    accountKey: "chequing",
    payeeName: "GoodLife Fitness",
    categoryPath: "Health > Gym",
    amount: -49.99,
    frequency: "MONTHLY",
    dueDayOfMonth: 1,
    autoPost: true,
  },
  {
    name: "Emergency Fund Transfer",
    accountKey: "chequing",
    payeeName: "Transfer",
    categoryPath: "Transfers > Savings Contributions",
    amount: -500.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 16,
    autoPost: true,
    isTransfer: true,
    transferAccountKey: "savings",
  },
  {
    // The ledger's monthly RRSP contribution, so the retirement plan projects
    // the rest of its year from a schedule.
    name: "RRSP Contribution",
    accountKey: "chequing",
    payeeName: "Transfer",
    categoryPath: "Transfers > RRSP Contributions",
    amount: -250.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 17,
    autoPost: true,
    isTransfer: true,
    transferAccountKey: "rrsp_cash",
  },
  {
    name: "Car Insurance",
    paymentWebsite: "https://www.avivacanada.com",
    accountKey: "chequing",
    payeeName: "Aviva Insurance",
    categoryPath: "Transportation > Car Insurance",
    amount: -185.0,
    frequency: "MONTHLY",
    dueDayOfMonth: 5,
    autoPost: false,
  },
  {
    name: "Spotify",
    accountKey: "visa",
    payeeName: "Spotify",
    categoryPath: "Entertainment > Streaming Services",
    amount: -11.99,
    frequency: "MONTHLY",
    dueDayOfMonth: 5,
    autoPost: true,
  },
];

/** The scheduled bill the payroll deduction rules belong to. */
export const DEMO_PAYROLL_BILL_NAME = "Salary";
