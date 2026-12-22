# Spec: a crypto security priced from a pair in another currency

Status: approved and implemented (issue kenlasko/monize#3202). Section 8 records
the maintainer's decisions.

Governs: how a `CRYPTO` security recorded in one fiat currency is priced from a
`<COIN>-<FIAT>` symbol quoted in another.

Read `docs/backend/securities-and-providers.md`,
`docs/financial-calculation-contract.md`, `docs/time-series-contract.md` section
2.2 and INV-PRICE-001 and INV-FX-001 in `docs/system-invariants.md` before
changing anything here.

## 1. The problem

A reader in South Africa bought eight coins in rand on a local exchange. Their
securities and trades are correctly recorded in ZAR, but no coin has a live
price: Yahoo has no `<COIN>-ZAR` symbol, and a `<COIN>-USD` quote is refused
because its currency is not the security's (INV-PRICE-001). Changing the
security to USD is not a repair: the recorded trade prices are not converted, so
rand prices would then be read as dollars.

Checked against Yahoo on 2026-12-22:

- `BTC-ZAR`, `ETH-ZAR`, `XRP-ZAR` and `SOL-ZAR` answer "Not Found".
- `BTC-USD`, `ETH-USD`, `SOL-USD`, `AAVE-USD`, `LINK-USD`, `HYPE32196-USD`,
  `TAO22974-USD` and `SUI20947-USD` all answer, in USD, with a daily bar for
  every day including the weekend. `USDZAR=X` answers on weekdays.

The exchange itself (Luno) was considered and is not the answer to this issue:
its history endpoint requires an API key, and it has no ZAR market for three of
the eight coins (HYPE, TAO, SUI).

## 2. What changes for the reader

The reader keeps the security, its currency and its trades, and changes only its
symbol to the pair Yahoo carries (`BTC-USD`). Monize converts each price from the
pair's currency to the security's at the exchange rate for the price's own date,
and labels it as converted.

It works for any two fiat currencies with a rate between them, not only USD and
ZAR. The result is an estimate: on 2026-12-22 the converted price was 0.9% below
Luno's last trade for BTC and 0.7% below for SOL, sampled minutes apart.

## 3. Decisions

1. **The setup is the symbol and the currency; there is no new setting.** A
   security is a *converted pair* when all of these hold:
   - its `security_type` is `CRYPTO`;
   - `cryptoPairFiat(symbol)` returns a currency (the pair's currency);
   - that currency differs from the security's `currency_code`;
   - its quote provider is not a web page table, where the page and not the
     symbol says which currency is listed.

   No column, no migration and no new quote provider. `BTC-ZAR` keeps meaning
   Yahoo's own `BTC-ZAR`, which has no data; it is never silently replaced by a
   conversion.

2. **The provider must confirm the pair's currency.** A converted pair's price is
   accepted only when the provider reports a currency equal to the pair's. Every
   other security keeps today's rule, so a listing answered in the wrong
   currency is still refused. The truth table is section 4.

3. **A silent provider is refused for a converted pair.** Today an answer with no
   currency is stored unverified (the known gap in INV-PRICE-001). For a
   converted pair that would store dollars as rand, about 18 times too low,
   whenever Yahoo fails and MSN answers without naming a currency.

4. **One function decides, for every path.** It answers "store as is", "convert
   from X to Y" or "refuse, because", and replaces the bare comparison behind
   `refuseForeignCurrency` and `acceptedBySomeMember`. The conversion is made per
   security, immediately before `savePriceData` or `bulkUpsertPrices`: one fetch
   can serve securities recorded in different currencies.
   `refreshPricesForSecurities` relies today on the fetch-time check alone, so it
   needs the per-security step added.

5. **The rate is the one for the price's own date.**
   - A daily bar uses the historical rate for the bar's date, through
     `resolveFxRate`: the newest observation on or before it, never a later one.
     A weekend bar therefore uses Friday's rate.
   - A quote dated today uses `ExchangeRateService.getLiveRate`, the rate the
     portfolio summary uses. A quote dated earlier uses that date's rate. Each
     currency pair is asked for once per refresh pass.
   - Settlement later replaces the quote with the daily bar at that day's stored
     rate. It re-reads a month, so a rate that arrives late corrects itself.

6. **No rate, no price.** Without an admissible rate nothing is stored for that
   day, never the unconverted price and never a rate of 1 (INV-FX-001). A series
   keeps the days that have a rate and drops the others. The per-security result
   names the pair and the dates, and says to update the prices again later or to
   enter them by hand (there is no page where a reader adds a rate). The refresh
   already shows such reasons to the reader (`usePriceRefresh`).

7. **Rates are fetched before a series is converted.** A stored price is not
   recomputed when a better rate arrives outside the settlement window, so a
   backfill first fills the pair's history over the span of the bars, through
   `ExchangeRateService.ensureRatesForSpan`, creating the pair currency's inactive
   reference row if the server has none. It does so when any bar's date has no
   observation within four days, a long weekend's closure: an older rate is a
   gap in what was stored (a server that was off), not in what the market struck. Days still short after that fall
   under the ordinary 45-day bound and decision 6.

8. **The pair's currency counts as in use.** `currenciesInUse` reads accounts,
   held securities and reporting currencies. A reader with only ZAR accounts
   would never have USD/ZAR refreshed. The pair currency of each active converted
   pair is added.

9. **What is converted.** Open, high, low, close and adjusted close are all
   multiplied by the one rate, rounded to the column's ten decimal places. A
   price is not money, so `roundMoney` does not apply. High and low are
   approximate, since the day's extremes in rand may fall at another moment.
   Volume is stored as `NULL`: Yahoo reports a coin's volume as an amount in the
   pair's currency, not a number of coins.

10. **A converted price says so.** Its `source` is the provider's with an `_fx`
    suffix (`yahoo_finance_fx`), shown as "Yahoo (converted)". The column has no
    CHECK constraint, so this needs no migration. A manual price is still never
    overwritten, and a converted price replaces a trade-derived one exactly as
    any provider price does.

11. **The intraday chart values bars in the pair's currency.** It multiplies
    provider bars by quantity as if they were in the security's currency, with no
    currency check. For a converted pair, live bars carry the pair's currency and
    go through the chart's own exchange-rate series to the display currency. The
    stored closes it falls back to stay in the security's currency.

12. **Lookup keeps an existing security's currency.** When editing, choosing a
    crypto result whose currency differs leaves the currency field alone and
    shows a note: "Prices for BTC-USD are in USD and will be converted to ZAR."
    The note appears whenever the form describes a converted pair, including when
    creating one. Creating a security still fills in the pair's currency.

13. **An edit that changes the conversion replaces the prices.** When an edit
    turns a security into a converted pair, stops it being one, or changes the
    pair's coin or currency, the prices of its whole holding period (at least one
    year) are loaded after the commit, back to the oldest price
    deleted when that is earlier. If the security's currency or its coin changed, the
    provider's prices from before are deleted in the edit's own
    transaction, since they would be in the wrong currency or of the wrong coin. Prices the user
    typed or imported stay, since nothing can fetch them again, and prices taken
    from trades are derived again, except for a trade that carries its own rate,
    which was priced in the currency the security had then. A converted coin whose
    price updates are turned back on loads its holding period too. Undo and redo do the same. Loading
    respects "disable price updates", which imports often set. The form tells the
    reader when that switch is on, and does not turn it off for them.

## 4. Truth table

`Sec` is the security's currency. "Refuse" stores nothing and reports why.

| Type | Symbol | Sec | Provider reports | Before | Now |
|---|---|---|---|---|---|
| CRYPTO | `BTC-USD` | USD | USD | store | store |
| CRYPTO | `BTC-USD` | USD | nothing | store, unverified | store, unverified |
| CRYPTO | `BTC-USD` | ZAR | USD | refuse | **convert USD to ZAR** |
| CRYPTO | `BTC-USD` | ZAR | nothing | store, unverified | **refuse** |
| CRYPTO | `BTC-USD` | ZAR | EUR | refuse | refuse |
| CRYPTO | `BTC-USD` | ZAR | ZAR | store | **refuse**: not the pair named |
| CRYPTO | `BTC-USDT` | ZAR | USD | refuse | refuse: no fiat currency in the symbol |
| CRYPTO | `BTC` | ZAR | USD | refuse | refuse: not a pair |
| ETF | `ABC-USD` | ZAR | USD | refuse | refuse: not a coin |

## 5. Numerical examples

Real Yahoo figures. Prices are stored to ten decimal places.

| Case | Pair price | Rate | Stored ZAR close |
|---|---|---|---|
| SOL quote, Tue 2026-12-22 | 57.19 | 17.8243 (live) | 1019.371717 |
| BTC quote, Tue 2026-12-22 | 45179.61 | 17.8243 (live) | 805294.922523 |
| BTC bar, Sat 2026-12-19 | 47046.8398 | 17.6622 (Fri 2026-12-18) | 830950.6939155600 |
| Any bar, no rate within 45 days before it | any | none | nothing stored |

A holding of 0.5 SOL is then worth R509.6859 (`roundMoney`). A daily change
compares two converted closes, so it includes the rand's own move that day. That
is what the holding did for a reader who counts in rand.

## 6. Effects on existing data

- **Nothing stored is rewritten.** Existing trades and prices stay as they are.
- **Some securities refused today will start being priced.** A coin whose currency
  was recorded wrongly (`BTC-EUR` saved as USD) currently gets a refusal telling
  the reader to correct it. It now gets converted prices. The price is right
  for the recorded currency, but the prompt disappears. The form note and the
  "(converted)" source are what remain to reveal the mistake.
- **One symbol per reader still holds.** A symbol is unique per user, so one
  person cannot hold `BTC-USD` both as a USD security and as a converted ZAR one.

## 7. Invariants and tests

- **INV-PRICE-001** is restated: a stored price is in the security's currency,
  either as the provider reported it or converted under this spec. Its status
  stays `partial`, because the known gap remains for every other security.
- **INV-FX-001** and **INV-FX-005** apply unchanged.
- The implementation adds one catalog entry, with its verification-matrix row: a
  converted price uses the rate for its own date and names itself as converted.

| Test | Kind |
|---|---|
| Every row of section 4 | unit, on the deciding function |
| Every row of section 5; adjusted close converted; volume `NULL` | unit |
| Each write path converts: full refresh, selected refresh, settlement, catalog backfill, single backfill, holding-period backfill, month fill | unit, one case per path |
| A group holding one USD and one ZAR `BTC-USD` stores each in its own currency | unit |
| Yahoo fails and MSN answers with no currency: nothing stored | unit |
| A missing rate stores nothing and names the pair and dates | unit |
| A rate dated after the bar is never used | unit |
| Backfill fills the rate history before converting | integration, real PostgreSQL |
| A refresh then a settlement leave one row, converted, with the `_fx` source; a manual price survives both | integration, real PostgreSQL |
| `currenciesInUse` includes the pair's currency | integration, real PostgreSQL |
| Intraday value of a converted pair is not off by the exchange rate | unit |
| Lookup on an existing security keeps its currency; the note shows | frontend unit |
| No path writes a provider price without the deciding function | source-scanning guard |

The implementation also updates `docs/backend/securities-and-providers.md`, the
Cryptocurrency section of `website/docs/investments.md` (it has no screenshots),
and every locale.

## 8. Decisions confirmed

1. **Mis-recorded coins (section 6): accepted.** The alternative was an explicit
   "convert prices" switch on the security, which keeps the old refusal for anyone
   who has not turned it on but needs a column, a migration and one more setting
   to explain.
2. **History on save (decision 13): a year is loaded automatically.** The
   alternative was leaving the reader to press **Add Another Year of History**.
3. **Label: "Yahoo (converted)".**

## 9. Out of scope

- **Crypto wallet accounts.** They have the same gap (`BTC` against ZAR asks for
  `BTC-ZAR`) but price through `CryptoFxProvider` and INV-CRYPTO-002.
- **Luno as a quote provider.**
- **Stocks and funds** quoted in another currency: a mismatch there usually means
  the wrong listing.
- **Creating a converted pair through the AI assistant or MCP.** Those use the
  provider's currency when adding a security. One created that way is in USD.
