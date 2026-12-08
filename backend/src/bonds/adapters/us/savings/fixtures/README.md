# Fixtures of the US savings bond fetch

Read by `../fetch-savings.spec.ts`. No test touches the network. Spec:
`docs/specs/us-savings-bonds.md` section 5.

| File | Status | What it is |
| --- | --- | --- |
| `i-bonds-interest-rates.html` | RECORDED | https://www.treasurydirect.gov/savings-bonds/i-bonds/i-bonds-interest-rates/ saved verbatim on 2026-12-07: the Series I fixed-rate table (September 1998 to November 2026), the inflation-rate table and the "Current Interest Rate" block (5.51 %, fixed 1.40 %, for bonds issued November 1, 2026 to April 30, 2027). |
| `ee-bonds-may-2005-and-later.html` | RECORDED | https://www.treasurydirect.gov/savings-bonds/ee-bonds/may-2005-and-later/ saved verbatim on 2026-12-07: the Series EE rate table (May 2005 to November 2026) and the "Current Interest Rate" block (2.90 % for bonds issued November 1, 2026 to April 30, 2027). |

The refusal cases of the spec edit one of these pages in memory; no constructed
page is saved.
