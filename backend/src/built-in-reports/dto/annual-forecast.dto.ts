import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** One figure of the forecast, in the budget's currency, signed. */
export class ForecastCell {
  @ApiProperty({
    nullable: true,
    description: "null while a part of the figure is unknown",
  })
  value: number | null;

  @ApiProperty({
    description: "The known part; equals value while it is known",
  })
  known: number;

  @ApiPropertyOptional({
    description: 'The pairs with no rate behind an unknown value ("USD->EUR")',
  })
  missingRatePairs?: string[];
}

/** Twelve months, the year, and the year of budget beside it. */
export class ForecastFigures {
  @ApiProperty({ type: [ForecastCell] })
  months: ForecastCell[];

  @ApiProperty({ type: ForecastCell })
  total: ForecastCell;

  @ApiProperty({
    type: ForecastCell,
    nullable: true,
    description: "The year's budget; null for a figure nothing plans",
  })
  budget: ForecastCell | null;

  @ApiProperty({
    nullable: true,
    description: "Forecast less budget; null when either is unknown or absent",
  })
  difference: number | null;
}

export class ForecastRow extends ForecastFigures {
  @ApiProperty()
  key: string;

  @ApiProperty({
    enum: ["line", "group", "outsideTransferIncome", "uncategorized"],
  })
  kind: "line" | "group" | "outsideTransferIncome" | "uncategorized";

  @ApiProperty({ nullable: true })
  categoryId: string | null;

  @ApiProperty({ description: "Empty for a row the client names" })
  name: string;

  @ApiPropertyOptional()
  isFloat?: true;

  @ApiPropertyOptional({ description: "A transfer to or from an account" })
  isTransfer?: true;

  @ApiPropertyOptional({ description: "Money in, on a row of the transfers" })
  isTransferIn?: true;

  @ApiPropertyOptional({
    description: "A parent category's own line under its group row",
  })
  ownLineOfGroup?: true;

  @ApiPropertyOptional({ description: "No line of the budget counts this row" })
  isUnbudgeted?: true;

  @ApiProperty({ type: () => [ForecastRow] })
  children: ForecastRow[];
}

export class ForecastSection extends ForecastFigures {
  @ApiProperty({ type: [ForecastRow] })
  rows: ForecastRow[];
}

export class ForecastRealized {
  @ApiProperty({ type: ForecastFigures })
  gains: ForecastFigures;

  @ApiProperty({ type: ForecastFigures, description: "Zero or negative" })
  losses: ForecastFigures;

  @ApiProperty({
    type: ForecastFigures,
    nullable: true,
    description:
      "The categorized trading charges the expenses hold that are also inside " +
      "a cost basis or a gain, added back so each counts once; null when none",
  })
  tradingCharges: ForecastFigures | null;

  @ApiProperty({ type: ForecastFigures })
  totalResult: ForecastFigures;

  @ApiProperty({
    nullable: true,
    description: "The last month a sale can be in; null for a future year",
  })
  through: string | null;

  @ApiProperty({ description: "Sales whose gain cannot be worked out" })
  unknownCount: number;

  @ApiProperty({ type: [String] })
  unknownSecurities: string[];

  @ApiProperty({ type: [String] })
  missingRatePairs: string[];
}

export class AnnualForecastResponse {
  @ApiProperty()
  budgetId: string;

  @ApiProperty()
  year: number;

  @ApiProperty({ description: "The budget's currency; every figure is in it" })
  currencyCode: string;

  @ApiProperty({ type: [String], description: "The twelve months, YYYY-MM" })
  months: string[];

  @ApiProperty({
    nullable: true,
    description: "The last month read from the ledger; later ones are budget",
  })
  actualThrough: string | null;

  @ApiProperty({ type: ForecastSection })
  income: ForecastSection;

  @ApiProperty({ type: ForecastSection, description: "Negative figures" })
  expenses: ForecastSection;

  @ApiProperty({ type: ForecastFigures })
  operatingResult: ForecastFigures;

  @ApiProperty({
    type: ForecastRealized,
    nullable: true,
    description: "null unless includeRealizedGains was asked for",
  })
  realized: ForecastRealized | null;

  @ApiProperty({
    type: ForecastSection,
    nullable: true,
    description: "Transfers, in no result; null when the budget has none",
  })
  transfers: ForecastSection | null;

  @ApiProperty({
    nullable: true,
    description:
      "Of the expenses, the trading fees and taxes that are also inside a " +
      "cost basis or a realized gain; null when unknown",
  })
  tradingCharges: number | null;

  @ApiProperty({
    description:
      "false while an actual is unknown; realized has its own unknowns",
  })
  valuationComplete: boolean;

  @ApiProperty({ type: [String] })
  missingRatePairs: string[];
}
