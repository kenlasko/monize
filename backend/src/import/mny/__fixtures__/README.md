# Microsoft Money test fixtures

Real `.mny` files used by the MSISAM decryption, reader and import specs. Mapper
and writer unit specs use plain-object fixtures; a purpose-built file may also
exercise the complete parser and database writer path when its serialized Money
shape is the behavior under test.

## Provenance

The five `money20*.mny` files are copied verbatim from the
[jackcess-encrypt](https://github.com/jahlborn/jackcessencrypt) project,
`src/test/data/`, which distributes them under the **Apache License 2.0**.
They are small, purpose-built sample files created by that project for its own
codec tests; they contain no real personal financial data.

| File | Money era | Encryption | Password |
|---|---|---|---|
| `money2001.mny` | Money 2001 | old (Jet-style RC4, key derived from the header) | none |
| `money2001-pwd.mny` | Money 2001 | old (Jet-style RC4, key derived from the header) | none -- opens without one, same as jackcess |
| `money2002.mny` | Money 2002 | new (MD5 digest, `0x298` flag bit `0x20` clear) | none |
| `money2008.mny` | Money Plus / Sunset | new (SHA-1 digest, `0x298` flag bit `0x20` set) | none |
| `money2008-pwd.mny` | Money Plus / Sunset | new (SHA-1 digest) | `Test12345` |
| `sample-cd-redemption.mny` | Money Plus / Sunset | new (SHA-1 digest) | none |
| `sample-money99.mny` | Money 99 | none (plain Jet 3) | none |
| `sample-money99-investments.mny` | Money 99 | none (plain Jet 3) | none |
| `sample-money2000-de.mny` | Money 2000 (German v8.0) | old | none |
| `sample-money2000-de-investments.mny` | Money 2000 (German v8.0) | old | none |
| `sample-moneyplus-options.mny` | Money Plus / Sunset | new (SHA-1 digest) | none |
| `sample-moneyplus-regression.mny` | Money Plus / Sunset | new (SHA-1 digest) | none |

`sample-money99.mny` is a Money 99 (Spanish locale) file with fabricated data, built by
the author of the community converter
[catrucho/Money-import](https://github.com/catrucho/Money-import) and contributed
to Monize with their permission. It is the only Jet 3 fixture: banking rows, a
split, transfers, a loan with its payment history, scheduled bills, a voided row,
one row of every investment action Money 99 offers short of interest and short
sales, and employee stock option events. Money 99's own account list for it is
the ground truth `mny-parser.service.spec.ts` asserts (Chase Bank 2,105.00, card
-185.00, investment cash 22,658.00, savings 11,010.00, loan -4,209.39, 11 AMZN),
along with its four monthly bills; its scheduled loan payment has no paying
account and is skipped.
Its EUR->USD rate of 112 is a typo in the source file, kept as found.

`sample-money99-investments.mny` is the same author's later copy of that file,
built to reproduce what their real Money 99 file raised on import: a bond and a
CD bought and paying interest (`act` 2), more other income and expenses, extra
and split loan payments from the bank account, and a second 1:2 AMZN split.
Recording that split rewrote every earlier AMZN trade in place (quantities
doubled, prices halved), which is why the two files' AMZN rows differ. The
balances `mny-parser.service.spec.ts` asserts for it are the sums of Money's own
register rows per account, not yet Money 99's account list.

`sample-money2000-de.mny` is a German-language (Austrian edition) Money 2000
v8.0 file with fabricated data, built by the reporter of issue #2975 and
attached there for debugging and regression testing. It has no `BILL` table:
four EUR accounts, eight postings including one transfer and one recorded
occurrence of a series, and six scheduled series (four monthly, two yearly)
kept as `TRN` templates, each with its pending instance. Money 2000's own
account list is the ground truth `mny-parser.service.spec.ts` asserts (Test
Girokonto 10,980, Sparkonto 5,500, Bargeld 155, Kreditkarte -120). Its seeded
category tree is German (`EINNAHMEN` / `AUSGABEN`) and its watch account,
`Anlagefavoriten`, carries `fWatch = false`.

`sample-money2000-de-investments.mny` is the same reporter's investment file
(issue #2975), with fictional securities and data, built to show how Money 2000
stores each investment activity after a real file imported every sale as a
purchase. It holds one row of 28 of Money 2000's 29 activities (all but
"Mittelfr. Kursgewinne wieder anl.", which Money refused to record) plus a 2:1
fund split and an account move, in a checking account and two brokerage
accounts, every trade settled through the checking account. The reporter's
reference lists each row's German label, quantity, price, fee and cash, and
Money's own account list is the ground truth `mny-parser.service.spec.ts` and
the integration suite assert: Test-Girokonto 9,754.70, Test-Depot-A 318.00
(7 fund units at 16.00 and a 206.00 savings certificate), Test-Depot-B 0.00.
Its trades are numbered as Money 99's are, not as Money Plus's
(`model/mny-money2000.ts`), and the split rewrote the earlier fund purchase in
place (3.125 at 32.00 became 6.25 at 16.00), as Money 99 does.

`sample-cd-redemption.mny` was purpose-built for Monize with synthetic data and
contains no personal financial data. Its "Sample 3-month CD" activity is a
5,000 purchase, three reinvested-interest
transactions of 20 each, and a 5,061 redemption comprising 5,060 of proceeds
plus 1 of accrued interest. It guards Money Plus's observed encoding of that
redemption as `act = 2` (SELL) with positive `TRN_INV.amtInt`.

`sample-moneyplus-options.mny` was built in Money Plus by the maintainer for
issue #3166 with fictional names and amounts (Test Brokerage A, B and C, Test
Employee Options, Test Stock Corp / TSTK) and contains no personal financial
data. It holds traded calls and puts bought to open, sold to close, written,
bought to close, expired, exercised and assigned; a short sale covered in two
accounts with the short position moved between them; and an employee grant
of 100 options vesting 25 a year, 25 of them exercised and sold the same day.
Money records an exercise or assignment as an option close beside a trade of
the stock at the strike plus or minus the option's price, linked to no cash,
and the employee "Exercise & Sell" as one row whose cash is the spread. Money's
own account list is the ground truth `mny-parser.service.spec.ts` and the
integration suite assert: Test Brokerage A (Cash) 19,798.05, B (Cash)
5,273.00, C (Cash) 4,799.00, Test Employee Options (Cash) 750.00; A holds 200
TSTK and no option, B and C nothing; the grant has 75 options outstanding.

`sample-moneyplus-regression.mny` was built in Money Plus Sunset by rvenunes for
[discussion #3337](https://github.com/kenlasko/monize/discussions/3337) with
fictional accounts, securities and amounts, its base currency BRL with accounts
in BRL and USD. It holds 25 of Money Plus's activities over stocks, indexes,
funds, money market funds, CDs, bonds and options, trades paid from and into
outside accounts, a stock split, a merger, a spin-off, and an equity and an
index option exercise. Each row's memo names its case (`STK-01`, `BND-02`).
This is the author's second version (2026-12-30). It keeps every transaction of
the first with the same figures and adds the 2025 rows, whose memos start `V2-`:
transfers between BRL and USD accounts (`FX`), trades in accounts with no cash
side and a purchase inside a bank split (`LK`), and a bond redeemed in two parts
and a CD renewed into another (`BD`).
`sample-moneyplus-regression/` holds Money's own two reports of it, kept byte
for byte: the investment report's totals and commissions are in BRL whatever the
row's currency, converted at the file's current rate of 5.07 and not at the 5
each trade records, and the account report's amounts are in the account's
currency whatever its heading says. `mny-regression-fixture.spec.ts` compares the import
with both, row by row and balance by balance.

`sample-moneyplus-regression.mny`, `sample-money2000-de.mny` and
`sample-money2000-de-investments.mny` are not byte-identical to their authors'
copies: every byte that no live row, index entry, table definition or page map
uses is set to zero, and the text of the backup file paths in `CLI_DAT` is
replaced by `x` of the same length. Every other value in every table, system
tables included, reads the same from both through `mdb-reader`. Money itself has
not been used to open these copies.

The passwords are recorded in jackcess-encrypt's
`src/test/java/com/healthmarketscience/jackcess/crypt/CryptCodecProviderTest.java`.

`money2008.mny` is worth calling out: its crypt-check bytes are **not** blank,
yet it verifies against the blank password. A file having check bytes is
therefore not evidence that it is password protected -- see
`msisam-decrypt.ts`.

## Expected contents

`CryptCodecProviderTest` also pins the full table list of each file; the reader
specs assert the same table counts and a few known rows, so a regression in the
decryptor shows up as a table-list mismatch rather than a vague parse error.
`money2001.mny` has no `BILL` table -- that is the Money 2001 layout that
crashed the PR #192 proof of concept, and it is the fixture that guards
`getTableOrNull`.

## Licence

The five `money20*.mny` files are Apache License 2.0, Copyright the
jackcess-encrypt authors. See <https://www.apache.org/licenses/LICENSE-2.0>.
They are retained here under that licence. `sample-cd-redemption.mny` is part of
Monize and is licensed under the repository's AGPL-3.0-only licence, as is
`sample-money99.mny`, `sample-money99-investments.mny` and
`sample-moneyplus-options.mny`, contributed for that purpose.
`sample-moneyplus-regression.mny` and its two reports are held under the same
licence, offered by their author in discussion #3337 for Monize's regression
suite. `sample-money2000-de.mny` and `sample-money2000-de-investments.mny`
were attached to issue #2975 by their author for debugging and regression
testing, and are held under the same licence.
