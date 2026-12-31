# Taxes

**Tools > Taxes** collects the tools for the deductions, taxes and retirement contributions you keep track of through the year. **Tax forms & lines** keeps the forms and lines your categories report on. **Payroll Deductions** puts a yearly maximum on the deductions your paycheque takes, such as pension contributions and employment insurance premiums, so that your scheduled paycheque stops collecting a deduction once the year's maximum is reached and starts again when the year resets, and your cash flow forecast shows the larger paycheques that follow. **Retirement Accounts** shows what you have contributed to each retirement plan against the year's limit, counted up to the plan's own deadline.

---

## The Taxes Page

Open **Tools > Taxes**. Each tool is a card; click one to open it. Taxes is available to the account owner only: it is not in the Tools menu while you are acting for someone else through [Shared Access](shared-access.md).

![The Taxes page with its three tool cards: Payroll Deductions, Retirement Accounts and Tax forms & lines](images/taxes-page.png)

| Tool | What it does |
|------|--------------|
| **Payroll Deductions** | Yearly maximums on the deduction lines of your payroll bill, what each deduction has collected this year and in earlier years, and a paycheque that stops collecting a deduction once its maximum is reached |
| **Retirement Accounts** | What each retirement plan has received in its contribution year, against the limit for that year, and what room is left |
| **Tax forms & lines** | The tax forms you report on and their lines, how many categories use each, and a suggestion of categories to include on tax reports |

Every tool page has a **Back to Taxes** link and, beside its title, an arrow (**Switch to another tax tool**) that lists the tax tools, the one you are on highlighted, so you can move from one to another without going back to the Taxes page. On a phone or tablet, once you scroll the title away, the header bar shows the tool's name with the same arrow beside it.

---

## Tax Forms and Lines

Open **Tools > Taxes > Tax forms & lines** to keep the list of tax forms you report on, such as a T1 or a Schedule A, and the lines of each form, such as line 21900 or 1a. A category can then name the forms and lines it is reported on, one or several, so a tax report can group your categories the way the forms do. The page links to the [Tax Summary report](reports.md#tax-summary), and the report links back to this page. On a phone each form and each line is a card, with its buttons beneath its name.

The page has two panes. **Forms** lists your forms; click a form's name to select it, and its lines appear in the **Lines** pane. Every form and every line shows how many categories use it.

![The Tax forms & lines page with the T1 General form selected: its lines, such as the RRSP deduction, charitable donations and eligible medical expenses, each with its line number and the number of categories that use it](images/taxes-forms-lines.png)

| To | Do this |
|----|---------|
| Add a form | Type a name under **Forms** and click **Add form**. Names are unique, ignoring case |
| Rename a form | Click **Rename**, change the name and click **Save** |
| Add a line | Select a form, enter the line's number (optional) and name, optionally tick the categories it reports in **Categories**, and click **Add line**. A form cannot have the same number and name twice |
| Edit a line | Click **Edit** on the line, change its number or name, or tick and untick the categories on it under **Categories on this line**, and click **Save** |
| Delete a form or line | Click **Delete** and confirm. Deleting a form deletes its lines |

![The Tax forms & lines page with the RRSP deduction line open for editing and its Categories list open, narrowed to the Transfers categories, with Transfers: RRSP Contributions ticked, and beside the list its tax treatment, Deductible, with an empty percentage field](images/taxes-line-categories.png)

Assigning categories to a line here does the same as adding the line in each category's Tax section: a category you tick gets the line added to its other forms and lines, and is switched on for tax reports if it was not. A category you untick loses the line, every copy of it included, and keeps everything else. A category can be on at most 20 lines; one that already is is not changed, and the page names it. Each changed category can be undone like any other category edit.

Beside the categories is their **tax treatment** on this line, and for Deductible or Credit the percentage you can claim: the same settings as the treatment on the category's own tax form line rows, so a line can be set up without opening each category. A category can be treated differently on each line it is on, and a treatment you choose here applies to this line only: it is given to every category ticked for the line when you click **Add line** or **Save**, and a category given a treatment is switched on for tax reports; leave the percentage empty to keep what each category has on this line. The list offers only the treatments every ticked category can take, so an income category and an expense category together can only be Informational. Until you pick one, the list shows the treatment the ticked categories share on this line, or **Keep each category's treatment on this line** when they differ or have none, and saving changes no category's treatment; ticking a category with a different treatment switches it to **Keep**. **Same as each category's own treatment** makes the line follow the treatment set on each category. A category newly switched on for tax reports takes its type's usual treatment, as it does in the category's own Tax section.

Click the category count on a line to see the categories on it and the tags each requires there. Each has an **Only when tagged** picker: pick one or more tags and the category counts on that line only for transactions, or split lines, carrying one of them; leave it on **Any transaction** to count them all. Beside it, a payee picker sets the payees the category counts for there: tick payees to count only them, or select all and untick some to count every payee except those; leave it on **Any payee** to count them all. A change saves as soon as you make it, and it is the same setting as the row in the category's own Tax section. Categories on a form with no line are listed under **On the form, no line**.

If categories or retirement plan contribution kinds use the form or line you delete, the confirmation says how many of each. Confirming removes that form, or that line, from them. The categories keep their other forms and lines and everything else about their tax settings; a contribution kind keeps its tax treatment, and after a form delete it appears under Unassigned in the Tax Summary.

You can also ask the [AI assistant](ai.md#making-changes) to do any of this, for example "create a Schedule A form with lines 1 Medical and 5 Taxes", or to put a category on a line only for some tags, for example "count Medical on T1 line 33099 only when tagged Family", or only for some payees, for example "count Medical on line 33099 for every payee except Pharmacy". Nothing changes until you approve its confirmation card.

### Suggest Tax Categories

Click **Suggest tax categories** to see the expense categories whose names look tax related (medical, donation, tuition, RRSP and similar) and that are not yet included on tax reports. Every box starts unticked: tick the categories you want and click **Include**. Only the ticked categories change, and only to be included on tax reports; their other settings stay as they are.

![The Suggest tax categories dialog listing education and health categories that are not yet on tax reports, with two of them ticked](images/taxes-suggest-categories.png)

A guided tour, started from **Settings > Guided Tours**, walks through tax reporting end to end: these forms and lines, the Tax section of a category, the tax-advantaged switch on an account, the tax-year start date and the Tax Summary report.

---

## Payroll Deductions

Many payroll deductions stop for the year once you have paid their maximum: in Canada, for example, CPP contributions and EI premiums, and in the United States the Social Security tax. A scheduled paycheque in Monize would otherwise keep deducting the same amount all year, so the bills you post and the forecast you plan with would be wrong for the last months of every year. A payroll deduction rule fixes that for one deduction on one paycheque.

### Before You Start: a Split Paycheque

The rules work on a scheduled deposit that records your paycheque as a split (see [Split Scheduled Transactions](bills-and-deposits.md#split-scheduled-transactions)):

| Line | Category | Amount |
|------|----------|--------|
| Gross pay | Salary | 3,100.00 |
| Income tax | Payroll Deductions: Income Tax | -512.60 |
| Pension | Payroll Deductions: CPP Contributions | -176.43 |
| Employment insurance | Payroll Deductions: EI Premiums | -50.84 |
| Second pension tier, not deducted yet | Payroll Deductions: CPP2 Contributions | 0.00 |

The bill's amount is the net pay that reaches your account. Each deduction is a negative line with its own category; a line of zero is a deduction the paycheque does not take at the moment but will later (one that starts part-way through the year, or one already stopped for this year).

### The Payroll Deductions Page

Open **Tools > Taxes > Payroll Deductions**. With no rules yet, the page explains what to do and offers **Create Your First Rule**. Once you have rules, each one is a row:

![The Payroll Deductions page: three deduction rules on the Paycheque bill, each with its yearly maximum, the date it resets and what it deducts per paycheque](images/taxes-payroll-list.png)

| Column | Description |
|--------|-------------|
| **Bill** | The scheduled paycheque the rule caps |
| **Category** | The deduction line it caps |
| **Yearly maximum** | The most the category collects in one year, in the bill's currency |
| **Resets on** | When the count next starts again from zero |
| **Per paycheque** | What one paycheque deducts: **From the bill's line**, or **Entered** by you when the bill's line is zero. **Expected amount needed** means neither is known, so the forecast cannot project the deduction |
| **Actions** | Edit or delete the rule |

**Back to Taxes** returns to the Taxes page.

### Creating Deduction Rules

Click **+ New Rule**. One form creates the rules for several deductions of one paycheque at once.

![The New Deduction Rule dialog: the Paycheque bill, a yearly reset on 1 January, and two deduction categories with their yearly maximums estimated from earlier years, one deducting the bill's line and one, whose line is zero, with a suggested amount per paycheque](images/taxes-payroll-form.png)

| Field | Description |
|-------|-------------|
| **Payroll scheduled bill** | The scheduled deposit that is your paycheque. Only active bills that pay in more than they take out are offered |
| **Resets** | How often the count starts again: **Yearly** |
| **Reset date** | The day each year the count starts again, usually the first day of the year. A new rule starts on the next 1 January |
| **Deduction category** | One of the bill's deduction lines. Only the bill's own deduction lines are offered, and not those that already have a rule |
| **Yearly maximum** | The most this category collects in one year, in the bill's currency |
| **Expected per paycheque** | Shown only when the bill's line for the category is zero: what a paycheque usually deducts once it does. When the bill has a line, the form shows it instead ("The bill's line deducts ... per paycheque"). Two or more lines in the same category are added together |

**+ Add another category** adds a row for the next deduction of the same bill, and the button beside a row removes it. All the rows are saved together or not at all.

Monize fills in what it can from your history, and says so under the box:

- **Yearly maximum**: estimated from what the category has already collected. A deduction that stopped this year stopped at its maximum, so the year's total is the estimate; otherwise it is last year's total, or this year's when that is already higher.
- **Expected per paycheque**: the amount your transactions in this category most often show over the last year.
- When another paycheque already has a rule on the same category, the new row starts from that rule's maximum, because the two share one maximum (see [Several Paycheques](#several-paycheques)).

A figure you type is never replaced. Check the suggestions against the official maximums for the year: they come from your own history, not from any government source.

To change a rule, click the edit button on its row: the **Edit Deduction Rule** dialog holds that one category. The delete button removes a rule after you confirm; transactions already posted are not changed, and the next paycheque posts its full line.

### What a Rule Does

When the paycheque is **posted**, automatically or from the Post dialog, each deduction line with a rule is reduced to the room left under the year's maximum, down to zero, and the paycheque's amount grows by the difference. For example, with EI capped at 1,077.48 and 1,024.00 paid so far this year:

| Paycheque | Line on the bill | Room left | Line as posted | Net pay |
|-----------|------------------|-----------|----------------|---------|
| 24 April | -64.00 | 53.48 | -53.48 | 10.52 more |
| 8 May | -64.00 | 0.00 | 0.00 | 64.00 more |
| First paycheque after the reset | -64.00 | 1,077.48 | -64.00 | as usual |

What has been paid is read from your transactions at the moment the paycheque posts: every transaction in the category since the last reset date, in any account, in the bill's currency. A refund in the category lowers it. Transactions in another currency are not counted, so in that case the paycheque errs towards deducting.

A rule never changes a transaction that is already posted: it only shapes the next paycheque. Lines that are not deductions (the gross pay) are left alone, and a rule never raises a deduction above the bill's line.

The same reduction shows wherever Monize looks ahead:

- The [Cash Flow Forecast](bills-and-deposits.md#cash-flow-forecast) on the Bills & Deposits page and the dashboard projects each future paycheque with the reduced deduction, the larger net pay that follows, and the full deduction again after the reset date.
- The bills list and the dashboard show the next paycheque's amount with the same reductions, and the projected balance and 90-day forecast on an account's page, the calendar, budgets and bill reminders use them too.
- Editing one occurrence of the paycheque (see [Overriding Individual Occurrences](bills-and-deposits.md#overriding-individual-occurrences)) opens it with the lines as the posting will cap them.

> [!TIP]
> If you set a deduction line to zero when its maximum was reached, set it back to the new amount before the first paycheque after the reset. The forecast already expects the deduction, but posting never raises a line, so the paycheque would post without it.

### Year to Date and Previous Periods

Two buttons under the list open the figures behind the rules.

**Show year-to-date** opens **Paid this period**: for each category, the bills that cap it, the current **Period**, what it has **Paid** so far, the **Yearly maximum** and what is **Remaining**. Paid counts every transaction in the category, across every account, in the bill's currency; when some were in another currency, the row says how many were left out.

![Paid this period: what each deduction has collected since 1 January against its yearly maximum, with EI premiums already at their maximum and CPP contributions close to it](images/taxes-payroll-year-to-date.png)

**Show previous periods** opens **Previous Periods**: what each category collected in each of its last five completed years, newest first. It is a quick check of last year's maximum when you confirm this year's.

![Previous Periods: what each deduction collected in each of the last two years](images/taxes-payroll-previous-periods.png)

For a full year-by-year and paycheque-by-paycheque view, use the **Payroll Deductions** report under Reports; see [Tax Reports](reports.md#tax-reports).

### Several Paycheques

When two paycheques deduct to the same category (a mid-month and a month-end paycheque, or two jobs) and each has a rule on it, they share one maximum: the room is spent in date order across both bills, and where their maximums differ the lower one applies. The year-to-date table shows such a category once, naming both bills.

### Reminder Before the Reset

Two months before a rule resets, Monize sends a notification asking you to confirm next year's maximum, since most maximums change every year. Nothing changes if you do not act: the rule keeps its values and resets on its date. Open the notification to go to Payroll Deductions and edit the rule. Where the notification is delivered is set under [Notifications](settings-and-security.md#notifications).

### This Year and Next Year

A rule keeps its figures for each period separately, so you can enter next year's maximum before this year is over without changing this year's. When you edit a rule, the dialog shows **This period** and **Next period** separately, each with its own maximum and, where the bill has no line for the category, its own expected amount per paycheque. In the two months before the reset, the window the reminder opens, the next period's fields are already showing. At any other time, select **Set the figures for the next period** to show them.

- **This period** is the maximum the paycheque is capped against now, and the one the year-to-date table and the report measure this year's paid figure and percentage against.
- **Next period** takes over on the reset date. The forecast refills the room to this figure on that day, and a paycheque posted on or after it is capped against it. Leave it empty to keep this period's figures. Clearing a next maximum you entered earlier goes back to carrying this period's figures forward.

The rules list shows the next period's maximum under the current one when they differ. Once the reset date passes, the next period becomes this period. The report then shows last year's maximum, remaining room and percentage against last year, rather than **Not recorded**.

> [!TIP]
> Set the rules up early in the year, before any maximum is reached. Rules created later still work: the paid figure always comes from the transactions already in the category, so the next paycheque is capped correctly from the day you save.

---

## Retirement Accounts

Many countries cap what you can put into a retirement plan each year, and the contribution year often does not match the calendar year: a contribution to a Canadian RRSP counts for a tax year until about 1 March of the next one. A retirement plan in Monize holds those rules for one plan, such as an RRSP, a 401(k) or a TFSA, and answers the two questions that matter before the deadline: how much has gone in, and how much room is left.

Nothing is entered twice. A plan reads the transactions you already record, so it needs the accounts your contributions arrive in and something that marks a contribution, usually a category.

Open **Tools > Taxes > Retirement Accounts**. With no plans yet, the page explains what a plan is and offers **Create Your First Plan**. Once you have plans, each one is a card showing the current plan year:

![The Retirement Accounts page: an RRSP card with plan year 2026 open, showing its contribution window, a bar for what has been used of the deduction limit, what is left and what is scheduled, the contribution kind with its total and tax line beside the Scheduled Contributions box with its suggested amount, and the Show Other Years button](images/taxes-retirement-plans.png)

| On the card | What it shows |
|-------------|---------------|
| **Plan year** | The tax year the figures are for. Click it to open or fold the year |
| **A warning triangle beside the year** | Something in that year needs a look: a limit that is exceeded or has no figure, a missing exchange rate, a kind that is not tracked, or transfers in that were not counted. Expand the year to see which |
| **A bar for each limit** | What has been used of the year's limit, and what is left or how far over it you are. A folded year shows only this. In the current year, a lighter part after it is what your scheduled contributions would add by the end of the window, with what would then be left or how far over it would go |
| **The dates** | The first and last day a contribution counts for that year. In the last two months, how many days are left |
| **Contributions by kind** | For each kind of contribution, its total, how many transactions it counts, the limit it uses, its tax line and a link to the register. In the current year, also what is still scheduled for it |
| **Scheduled contributions** | In the current year, beside the kinds: each schedule from [Bills & Deposits](bills-and-deposits.md) that puts money into the plan before the window ends. See [Scheduled contributions](#scheduled-contributions) |
| **Transfers in not counted** | Transfers that arrived from outside the plan and matched none of its kinds. They are in no total, so either add a kind for them or leave them if they are not contributions |

Click **Show Other Years**, or the arrow at the top right of the card, to add a row for every other plan year, newest first, back to your first contribution. Each starts folded to its bars, so you can compare the years at a glance; click one to see its details. **Hide Other Years** goes back to the current year alone. A warning triangle beside **Show Other Years** means one of the hidden years has a warning.

**Expand All** shows and opens every year of every plan, and **Collapse All** folds them all to their bars. Monize remembers in this browser which plans show their other years and which years you left open.

### Scheduled contributions

The open current year lists every scheduled transaction or transfer that would put money into one of the plan's accounts before its window ends, as the plan would count it once posted: the same kinds match it by the same category, payee and transfer rules. For each one it shows the accounts, how often it repeats, the next occurrence and its amount, how many occurrences are left in the window and what they add, and the kind and limit it counts towards. A scheduled transfer that no kind would count is listed as **Not counted** and adds nothing.

- **Edit** opens the schedule in the same form as Bills & Deposits, without leaving the page. Save it and the bar and the figures update.
- **Use ... per occurrence** sets the schedule to the amount that would use the rest of the limit's room by the end of the window, counting what has already gone in and what your other schedules on the same limit will add. The amount is rounded down, so the year never goes over. An occurrence you gave its own amount keeps it. When no amount can be suggested, the box says why: for example, the schedule is a split or in another currency, the year's limit has not been entered, or no room is left.
- **Schedule a Contribution** starts a new scheduled transfer into the plan.

Only the current plan year is projected. A scheduled investment, a transfer between two accounts of the same plan, and a split booked in a plan account itself are not counted.

The register link opens the plan's accounts for the same dates and the same category or payee. For a kind that counts only transfers into the plan, it lists only money coming in. The register can still list more than the card counts: both sides of a transfer between the plan's own accounts, which cancel out, and transactions that an earlier kind already took.

### Creating a Retirement Plan

Click **+ New Plan**. For a simple plan you fill in a name, an account, a category and the deadline.

![The New Retirement Plan dialog for an RRSP: the plan's name, its account, the contribution deadline of 1 March in the following year with the dates it gives, one limit, and one contribution kind with its payee, category and transfer choices together, using the RRSP Contributions category](images/taxes-retirement-form.png)

| Field | Description |
|-------|-------------|
| **Plan Name** | What you call the plan |
| **Holder** | Optional: whose plan it is. Contribution room belongs to a person, so give each person their own plan |
| **Currency** | The currency of the limits and of every figure on the card. Contributions in another currency are converted at the rate of their own date. It cannot be changed while a limit has yearly figures |
| **Accounts** | The accounts contributions arrive in. An investment account and its cash account count as one. If you moved the plan to another institution, keep the old account and give each one its **Dates in the Plan**, so earlier contributions still count |
| **Contribution Deadline** | The last day a contribution counts for a tax year. **Calendar Year** and **Mar 1 of the Next Year** fill it in with one click; the line under it shows the dates it gives |
| **Limits** | The yearly maximum. Most plans have one. Choose whether each year's figure is all the room you have, or only that year's new room, with unused room carried forward |
| **Contribution Kinds** | What counts as a contribution |

Transfers between two accounts of the same plan are never contributions, and neither are the plan's trades and dividends.

### Contribution Kinds

A kind says which transactions count, and which limit they use. One kind is enough for most plans. Add another to keep amounts apart, for example your employer's contributions from your own, or a kind that counts against no limit.

| Field | Description |
|-------|-------------|
| **Counts Against** | The limit the kind uses, or **No limit** |
| **Payee** | Transactions with this payee count |
| **Category** | Transactions in this category, or in any category under it, count |
| **Transfers Into the Plan Only** | On: only transfers that arrive from outside the plan count, and money leaving it is ignored. With no category and no payee, every such transfer counts. Off: money leaving the plan with the kind's payee or category lowers the total |
| **Tax Treatment**, **Tax Form**, **Form Line** and **Form Copy** | Optional: the tax line the kind belongs to. The [Tax Summary](reports.md#tax-summary) reports the kind's contributions on that line |

**What Counts** holds the payee, the category and the transfers switch. Use any combination of the three, but at least one: a transaction counts only when it matches everything you set.

A transaction counts once, in the first kind it matches from the top, so put the most specific kind first. Money leaving the plan under the kind's category or payee lowers its total, whether it is a transfer or a withdrawal, so a contribution that was returned corrects itself. Give a withdrawal that is not a returned contribution its own category, or turn on **Transfers Into the Plan Only**, which counts money coming in and nothing else.

If you delete the category or payee that a kind uses, the kind is shown as **Not tracked**: it counts nothing until you edit the plan and choose another.

### Entering the Figures for a Year

Limits usually change every year, and a personal limit often comes from your tax authority, so Monize does not supply them. Open the year and click **Enter figures**. To enter next year's limit early, open the current year and click the button for next year beside it. If next year already has a row on the card, open that row instead. For a year before your first contribution, click **Show Other Years** and choose it under **Earlier Plan Year** at the foot of the card.

![The figures dialog for an RRSP plan year: the year's deadline, left empty to use the plan's default, the dates contributions count from and to, and the deduction limit](images/taxes-retirement-year.png)

- **Deadline** is only for a year whose deadline is different from the plan's. Leave it empty to use the default. When the default falls on a weekend, the dialog offers the Monday after it; check the date your tax authority gives, since Monize does not know public holidays. Changing one year's deadline also moves the first day of the next year.
- **The limit** is one amount for each limit of the plan. Zero means there is no room; empty means you do not know it yet.

Until a year has a figure, its limit shows **Not entered** with what has been used so far, and no bar. A limit that carries unused room forward needs a figure for every year from the first one you entered: when one is missing, the card names the year and offers to enter it.

> [!NOTE]
> When a contribution is in a currency that has no exchange rate into the plan's currency, its figures are marked **partial** and the card names the currency. Add the rate on the [Currencies](currency-management.md) page and the figures complete.

### Plans and the Tax Summary

A contribution kind with a **Tax Treatment** is reported on the [Tax Summary](reports.md#tax-summary) as a **Retirement plan** row on its tax line (the form, line and copy you chose, or Unassigned), counting the contributions in the plan's own window for each tax year. A contribution made in February 2027 for an RRSP year ending 1 March 2027 therefore shows on the 2026 Tax Summary, not the 2027 one, and the row names the dates it counts. These contributions are reported there instead of under each transaction's own category. A kind whose treatment is **Not set** changes nothing: its transactions keep following their own categories. Click the row to open the plan's transactions for those dates.

Deleting a plan removes its limits, kinds and yearly figures; your accounts and transactions stay as they are.

To keep an eye on your plans without opening this page, add the **Retirement Plans** widget to your [dashboard](dashboard.md#retirement-plans). It shows each plan's current year with the same bars, including what is scheduled, and warning triangle.
