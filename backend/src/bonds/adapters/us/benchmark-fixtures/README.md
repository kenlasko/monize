# Fixtures of the US benchmark fetchers

Read by `../us-benchmark-fetchers.spec.ts`. No test touches the network. Both
files are CONSTRUCTED: the shell that wrote them could not reach
`api.bls.gov` or `www.treasurydirect.gov`. They prove the code path, not the live
format (country spec `docs/specs/us-treasury-securities.md` section 10); replace
a file with a recorded response and delete its line here.

| File | Status | What it is |
| --- | --- | --- |
| `bls-cuur0000sa0.json` | CONSTRUCTED | A BLS API v2 answer for series `CUUR0000SA0`: CPI-U NSA March 2026 330.213, April 333.020, May 335.123 (the three levels of the July 2026 TIPS table); the earlier months are invented; October 2025 is `-` (not published). Structure inferred: `status`, `Results.series[0].data[]` with `year`, `period`, `value`. |
| `ta-ws-auctioned-bills.json` | CONSTRUCTED | A `TA_WS` `auctioned?type=Bill` list: 13-week auctions of 2026-04-27 (discount 3.610, issue 2026-04-30, the first index of the FRN `91282CQM6`, see `series/fixtures/ta-ws-91282CQM6.json`), of 2026-05-04 (3.620) and of 2021-01-11 (0.095, 91 days: 0.095022819 %, example E11), plus a 26-week (182 days) and a 52-week bill and a 91-day cash management bill that the fetch must skip, a 13-week reopening of a 26-week CUSIP (`securityTerm` "13-Week", `originalSecurityTerm` "26-Week"), a 91-day bill whose `securityTerm` says "26-Week" and an auction at a 0.000 discount, all of which it must keep. The CUSIPs are invented. |

| File | Status | What it is |
| --- | --- | --- |
| `fiscaldata-i-bonds-1998-09.json` | RECORDED | The Fiscal Data `i_bonds_interest_rates` answer for `filter=issue_year_month:eq:1998-09&sort=earning_period_start&page[size]=200`, saved verbatim on 2026-12-07 (the same rows the fetch now asks for with `filter=issue_year_month:in:(1998-09)&sort=issue_year_month,earning_period_start&page[size]=1000` until the 2027-09 link begins): 58 earning periods from 1998-09-01 to the period ending 2027-04-30, with the negative rates of May 2009 (-2.78 %) and May 2015 (-0.80 %). Read by `../us-i-bond-inflation.spec.ts`. |
