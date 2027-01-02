# Brazilian Portuguese financial terminology glossary

Canonical Brazilian Portuguese terms for Monize's translations
(`messages/pt-BR/*.json` and `backend/src/i18n/locales/pt-BR/*.json`).
Aim for consistent terminology across namespaces, while translating the
financial concept rather than replacing an English word mechanically.

Primary references are the Brazilian Central Bank (BCB), B3 (the Brazilian
exchange) and ANBIMA (the Brazilian financial and capital markets association).
Their terminology guides the choices below, but does not imply that foreign
instruments or accounts have equivalent legal or tax treatment in Brazil.

| English | Brazilian Portuguese (canonical) | Notes |
|---|---|---|
| account | conta | |
| transaction | transação | A register entry can be a lançamento. |
| transfer (between accounts) | transferência | |
| transfer (of securities) | transferência de ativos | Distinguish from a cash transfer. |
| deposit | depósito | Crédito for a generic positive register entry; aporte for a contribution to an investment. |
| withdrawal | saque | Actual withdrawal of money; débito for a generic outgoing register entry, resgate for investment redemption. |
| debit / credit | débito / crédito | Bank statement perspective: outgoing / incoming; do not invert ledger accounting conventions. |
| balance | saldo | Opening balance = saldo inicial; outstanding balance = saldo devedor in a loan. |
| income | receita | Rendimento for investment income; salário for salary. |
| expense | despesa | Gasto can be appropriate in everyday spending descriptions. |
| category | categoria | |
| payee | contraparte | A generic register counterparty can receive or pay; beneficiário only where specifically a recipient. |
| budget | orçamento | Budgeted vs. actual = orçado x realizado. |
| actual | realizado | In budget and variance contexts (not current). |
| variance | desvio | |
| asset | ativo | |
| liability | passivo / obrigação | Depending on whether a balance-sheet class or a particular obligation. |
| equity | patrimônio líquido | Company's equity; do not confuse with shares or home equity. |
| net worth | patrimônio líquido | Personal assets less liabilities. |
| currency | moeda | |
| exchange rate | taxa de câmbio | Cotação in FX quotes; distinguish from a fee. |
| exchange (market) | bolsa | |
| security | ativo | Título when specifically a debt security; segurança for information security. |
| stock | ação | Company equity. |
| bond | título de dívida | Título when debt is already explicit in the context. |
| share / shares | ação / cota / unidade | Ações for company shares, cotas for funds including ETFs; unidades or quantidade for an instrument-neutral count; contracts or bonds where explicit. |
| price per share | preço por ação / valor da cota | Ações: preço por ação. Funds: valor da cota; use preço de negociação da cota only for an explicit secondary-market price. Instrument-neutral: preço unitário. |
| holding (portfolio position) | posição | Ativo for the instrument itself; distinguish from the portfolio. |
| portfolio | carteira | |
| cash | caixa | Not numerário or dinheiro when referring to an investment account's uninvested cash. |
| cash account | conta caixa | |
| brokerage account | conta de investimento | Brokerage fee = corretagem, not the account itself. |
| funding account (investment) | conta de liquidação | The account providing or receiving the cash for an investment transaction, not a loan account or a regulated clearing account. |
| use brokerage cash | usar caixa da conta de investimento | Preserve any explicit default qualifier. |
| cash transaction | transação de caixa | |
| dividend | dividendo | |
| dividend yield | dividend yield | Established market term; use the localized explanation when needed. |
| interest | juros | Distinguish from rendimento; interest earned remains investment income. |
| principal (loan) | principal | Outstanding principal = saldo devedor do principal. |
| additional principal payment | amortização adicional | |
| lender | credor / instituição financeira | |
| loan | empréstimo | Financiamento where the specific purpose warrants it. |
| mortgage | financiamento imobiliário | Hipoteca refers to the security interest itself. |
| gain | ganho | Capital gain = ganho de capital; do not use rendimento de capital. |
| loss | perda / prejuízo | Capital loss = perda de capital or prejuízo according to the context. |
| return (investment) | rentabilidade / retorno | Preserve the metric's definition; simple return = retorno simples. |
| yield | rendimento / rentabilidade | Depends on whether amount or rate; dividend yield retains its usual term. |
| CAGR | CAGR | Compound annual growth rate = taxa de crescimento anual composta. |
| TWR / MWR | TWR / MWR | Ponderado pelo tempo / ponderado pelos fluxos de caixa. Do not assume MWR is always equivalent to an annualized IRR (TIR). |
| YTD | YTD | Accumulated since the start of the year; retain the established compact label. |
| volatility | volatilidade | |
| cost basis | custo de aquisição | Adjusted cost basis = custo de aquisição ajustado; no implied Brazilian tax basis. |
| brokerage fee / commission | corretagem / comissão | Corretagem specifically for the broker's transaction fee. |
| charges / total charges (investment) | custos da operação / total dos custos da operação | Encargos is more appropriate for financing-related charges; tarifa or taxa for a specific fee. |
| return of capital | devolução de capital | Distinct from income and investment return. |
| redemption / redeem | resgate / resgatar | Do not use saque for a redemption. |
| contributions and withdrawals (investments) | aportes e resgates | |
| split (stock) | desdobramento | Reverse split = grupamento. Transaction split = itens da transação; allocation split = distribuição or rateio. |
| option / call / put | opção / opção de compra (call) / opção de venda (put) | Titular exercises; lançador is assigned. Premium = prêmio. |
| maturity / maturity date (debt) | vencimento / data de vencimento | Do not confuse with option expiration or the redemption transaction. |
| expiration / expire (option) | expiração / registrar expiração | The investment action EXPIRATION records a position closing without exercise or assignment; expiration date = data de expiração. B3 also uses vencimento for derivatives; Monize distinguishes these concepts for UI clarity. |
| buy to open / sell to open | compra para abrir posição / venda para abrir posição | |
| buy to close / sell to close | compra para encerrar posição / venda para encerrar posição | |
| short covering | recompra de posição vendida | |
| reconcile / reconciliation | conciliar / conciliação | Do not confuse with liquidação (settlement). |
| uncleared / pending | pendente | Não conciliado describes the aggregate of entries not yet reconciled. |
| cleared | conferido | |
| reconciled | conciliado | |
| void | cancelado | Void is a retained record with no balance movement. Estornado only for an actual reversal. |
| amount | valor | |
| memo / note | observação / nota | Depending on the field. |
| tag | etiqueta | |
| invoice (credit card) | fatura | |
| bill (scheduled payment) | pagamento | Use fatura for a genuine invoice; scheduled transactions can also be receipts. |
| schedule / scheduled transaction | agendamento / transação agendada | Module: agendamentos; action: novo agendamento. Avoid nova agenda. |
| active scheduled payments / receipts | pagamentos / recebimentos | Omit ativo where the view already excludes inactive schedules. |
| scheduled salary (payroll rule) | salário agendado | The source field labels a scheduled positive deposit, despite the generic bill identifier. |
| payroll deduction | desconto em folha | Dedução for an actual tax deduction. |
| net monthly flow | fluxo líquido mensal | |
| biweekly / accelerated biweekly | a cada 2 semanas / a cada 2 semanas (acelerado) | Every 14 days (typically 26 payments per year); twice a month = duas vezes por mês (24 payments). Avoid quinzenal because of ambiguity. |
| Quick Add | Lançamento rápido | Match the actual button label in tours, settings and help; use masculine agreement. |
| Price history (tab) | Histórico de cotações | Match the tab label; generic price history can be histórico de preços. |
| escrow | conta vinculada | Where funds are held subject to conditions. |
| tax | imposto | Income tax = imposto de renda; do not substitute Brazilian tax categories for foreign ones. |
| retirement account / plan | conta de aposentadoria / plano de aposentadoria | Generic IRA/pension income = receita de previdência privada e aposentadoria; retain a foreign identifier if the actual product is specifically identified. |
| GIC (Guaranteed Investment Certificate) / term deposit | depósito a prazo | Do not automatically identify a foreign GIC as a Brazilian CDB. |
| CD (Certificate of Deposit) | certificado de depósito | Preserve the type of instrument, not a presumed Brazilian equivalent. |
| KIID (Key Investor Information Document) | informações essenciais | Use the full localized description for the document title/help; do not retain an acronym that is not established in Portuguese. |

## UI register

Use neutral, direct action verbs: “Salvar”, “Cancelar”, “Excluir”, “Editar”,
“Criar”, “Configurar”. Prefer sentence case and concise labels; agree gender
and number with the subject. Keep the meaning of actions, warnings,
placeholders, codes, currency/ticker symbols, URLs, rich-text tags and
technical identifiers. Retain established market abbreviations (ETF, CAGR,
TWR, MWR, YTD) where they aid recognition; translate unfamiliar acronyms or
spell out their meaning unless they identify a specific foreign instrument,
scheme or technical identifier.

## Plural forms

Use ICU `plural` blocks, preserving argument names, offsets, selectors and
rich-text structure. Brazilian Portuguese uses the CLDR categories `one`,
`many` and `other`. Because `one` can match zero in pt-BR, use an exact `=0`
branch if the text must show a natural zero count:

    {count, plural, =0 {# transações} one {# transação} many {# de transações} other {# transações}}

- `=0` — exact zero, where the context requires a plural or “nenhuma”.
- `one` — e.g. 1 (and zero unless an exact selector overrides it).
- `many` — e.g. whole multiples of one million; use “de” when grammatically required.
- `other` — ordinary plural counts (e.g. 2, 5, 12).

Do not add branches mechanically; test the actual message for zero, one,
two, large counts and relevant fractional values.

## References

- Banco Central do Brasil. [Glossário institucional](https://www.bcb.gov.br/acessoinformacao/glossario).
- Banco Central do Brasil. [Glossário simplificado de termos financeiros](https://www.bcb.gov.br/content/cidadaniafinanceira/documentos_cidadania/Informacoes_gerais/glossario_cidadania_financeira.pdf).
- B3. [Glossário normativo](https://www.b3.com.br/data/files/ED/84/7E/51/F393F8100E866AE8AC094EA8/Glossario.pdf).
- B3. [Glossário de tarifas](https://www.b3.com.br/pt_br/produtos-e-servicos/tarifas/glossario/).
- B3. [Opções sobre ações](https://b3.com.br/pt_br/produtos-e-servicos/negociacao/renda-variavel/opcoes-sobre-acoes.htm).
- B3. [ETF de renda variável](https://www.b3.com.br/pt_br/produtos-e-servicos/negociacao/renda-variavel/etf-de-renda-variavel.htm).
- ANBIMA. [Glossário da autorregulação](https://www.anbima.com.br/data/files/45/03/DE/6E/DB5D69105E5DBC69EA2BA2A8/Glossario%20ANBIMA_v_13_05_2025%20-%20assinado.pdf).
