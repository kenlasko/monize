---
title: "Money category groups, Mark-as and tax lines: where they live in a .mny file, and why tax-line ids need the file's edition"
author: Ken
date: 2026-12-11
cost: { minutes: 26, tokens: 270718 }
id: l-4a831320
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/category-tax-groups.md
  - docs/future-plans/category-tax-groups-tasks.md
---

## Decided
- Category options from Money's category dialog (group, Mark as, Include on Tax Reports, form/line/copy, abbreviation, comment) migrate on .mny import. Ken decided this on 2026-12-11, together with the design in the category tax/groups plan.
- A category's Mark as is Necessary/Discretionary/Savings for expense and transfer categories, and Regular/Irregular income for income categories (Ken picked category-level income marks over dropping them). Budget lines inherit the expense marks and can override them; income marks never touch budget lines.
- The tax-line catalogue for import is chosen by the file's locale (DHD.lcid): 1033 uses the US table, 4105 (en-CA) uses US + Canadian. Any other edition gets neutral "Line <n>" names plus a warning, never a guessed meaning.
- Tax settings survive unticking "Include on Tax Reports", because Money keeps them: every category in the German file has fTax off but still has a tax line.

## Tried and ruled out
- Reading TXSRC.txn against the US table for every file: the German edition reuses numbers from the US range with other meanings. 574 is capital income in German but Form 4835 "CCC loans" in US; 607 is salary in German but US "Med savings contrib". That would import wrong tax lines silently.
- Looking for group names in the .mny: they are not stored in the file. The only hits for "Automobile Expenses" in Ken's file are saved-report titles.
- Mapping income groups as lConcept-32768+38 throughout: one entry (Mid-/Long-Term Cap Gains) is skipped, so income ids from 32772 up are offset by 39.

## Watch out
- Income group id 32771 appears in no measured file; Long-Term Cap Gains is the assumption.
- Canadian table lines are 1998 three-digit T1 numbers (104), and CRA has used five digits (10400) since 2019. Its level-0 headers are T1 sections ("Total Income"), not forms.
- Line names in tax.tbl/taxCDN.tbl are Microsoft's text; embedding them is an open provenance question.
- CAT.grfFlags (0/1/2) and the German DATEV/EINUEB columns are unexplained and out of scope.

In the code:
- CAT.lConcept = group id. Names come from obres.dll in the Money Plus install (MNYCoreFiles): records of u32 length (header included) + latin-1 "Name*a*b*c", with empty "\r\n" records for unused ids. Expense id = index 0-37 (blank at 5, 16 and 23); income 32768+k = index 38+k for k<=2, 39+k for k>=4. -1 and -2 mean no group. The middle number b is the group's default Mark as.
- CAT.lType: 0 Necessary, 1 Discretionary, 2 Regular income, 3 Irregular income, -1 roots.
- TXSRC with srct 1: lHsrc = CAT.hcat, txn = tax-line refnum, txcpy = form copy (1 = default). Catalogues are WebCache/tax.tbl (US, refnums 256-685) and WebCache/taxCDN.tbl (CA, 701-795).
- CAT.szAls = abbreviation, CAT.mComment = comment, DHD.lcid is already read as MnyFileDefaults.localeId and is otherwise unused.
- Measure with: npm run mny:inspect -- <file> --table CAT --rows 600 (also TXSRC, DHD).
- Counts: Ken's file has 330 CAT, 72 TXSRC (31 codes, all resolve), 70 fTax. sample-money2000-de.mny (lcid 3079) has 137 CAT, 41 TXSRC (21 codes), 0 fTax.
