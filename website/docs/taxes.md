# Taxes

**Tools > Taxes** collects the tools for the deductions and taxes that shape your pay. **Tax forms & lines** keeps the forms and lines your categories report on. **Payroll Deductions** puts a yearly maximum on the deductions your paycheque takes, such as pension contributions and employment insurance premiums, so that your scheduled paycheque stops collecting a deduction once the year's maximum is reached and starts again when the year resets, and your cash flow forecast shows the larger paycheques that follow.

---

## The Taxes Page

Open **Tools > Taxes**. Each tool is a card; click one to open it. Taxes is available to the account owner only: it is not in the Tools menu while you are acting for someone else through [Shared Access](shared-access.md).

![The Taxes page with its two tool cards, Payroll Deductions and Tax forms & lines](images/taxes-page.png)

| Tool | What it does |
|------|--------------|
| **Payroll Deductions** | Yearly maximums on the deduction lines of your payroll bill, what each deduction has collected this year and in earlier years, and a paycheque that stops collecting a deduction once its maximum is reached |
| **Tax forms & lines** | The tax forms you report on and their lines, how many categories use each, and a suggestion of categories to include on tax reports |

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
| **Expected per paycheque** | Shown only when the bill's line for the category is zero: what a paycheque usually deducts once it does. When the bill has a line, the form shows it instead ("The bill's line deducts ... per paycheque") |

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
- Editing one occurrence of the paycheque (see [Overriding Individual Occurrences](bills-and-deposits.md#overriding-individual-occurrences)) opens it with the lines as the posting will cap them.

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
