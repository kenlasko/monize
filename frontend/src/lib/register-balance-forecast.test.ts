import { describe, expect, it } from 'vitest';
import {
  EMPTY_BALANCE_FORECAST_STATE,
  readBalanceForecast,
} from '@/components/accounts/shared/balance-forecast-state';
import {
  REGISTER_FORECAST_MAX_DAYS,
  registerForecastHorizon,
  spliceRegisterForecast,
} from './register-balance-forecast';

describe('registerForecastHorizon', () => {
  it('is null when the range ends today or earlier, or has no end', () => {
    expect(registerForecastHorizon('', '2026-12-18')).toBeNull();
    expect(registerForecastHorizon('2026-12-18', '2026-12-18')).toBeNull();
    expect(registerForecastHorizon('2026-11-30', '2026-12-18')).toBeNull();
  });

  it('covers the days to the end date plus one of slack', () => {
    expect(registerForecastHorizon('2026-12-19', '2026-12-18')).toBe(2);
    expect(registerForecastHorizon('2027-01-31', '2026-12-18')).toBe(45);
  });

  it("stops at the endpoint's own cap", () => {
    expect(registerForecastHorizon('2035-01-01', '2026-12-18')).toBe(REGISTER_FORECAST_MAX_DAYS);
  });
});

describe('spliceRegisterForecast', () => {
  // Recorded balances, including a posted future-dated row on 12-20 that the
  // forecast below already applies.
  const history = [
    { date: '2026-12-16', balance: 1000 },
    { date: '2026-12-17', balance: 900 },
    { date: '2026-12-18', balance: 900 },
    { date: '2026-12-19', balance: 900 },
    { date: '2026-12-20', balance: 850 },
    { date: '2026-12-21', balance: 850 },
  ];
  // The server's projection: the posted -50 on 12-20 and a scheduled -200 on
  // 12-21 that the recorded series knows nothing about.
  const forecast = readBalanceForecast({
    accountId: 'acc-1',
    currencyCode: 'CAD',
    points: [
      { date: '2026-12-18', balance: 900 },
      { date: '2026-12-19', balance: 900 },
      { date: '2026-12-20', balance: 850 },
      { date: '2026-12-21', balance: 650 },
      { date: '2026-12-22', balance: 650 },
    ],
    complete: true,
    gaps: [],
  });

  it('draws history through today and the forecast after it, never both', () => {
    expect(
      spliceRegisterForecast(history, forecast, '2026-12-18', '2026-12-16', '2026-12-21'),
    ).toEqual([
      { date: '2026-12-16', balance: 1000 },
      { date: '2026-12-17', balance: 900 },
      { date: '2026-12-18', balance: 900 },
      { date: '2026-12-19', balance: 900 },
      { date: '2026-12-20', balance: 850 },
      // The scheduled occurrence moves the line; the recorded series said 850.
      { date: '2026-12-21', balance: 650 },
    ]);
  });

  it('keeps only the forecast days inside a range that starts in the future', () => {
    expect(
      spliceRegisterForecast([], forecast, '2026-12-18', '2026-12-20', '2026-12-21'),
    ).toEqual([
      { date: '2026-12-20', balance: 850 },
      { date: '2026-12-21', balance: 650 },
    ]);
  });

  it('draws every day of a range that starts after today, at the balance projected for it', () => {
    // Nothing lands inside 12-23..12-25: the line is flat at what the
    // forecast reached by then, from the range's first day to its last.
    const recorded = [
      { date: '2026-12-23', balance: 850 },
      { date: '2026-12-24', balance: 850 },
      { date: '2026-12-25', balance: 850 },
    ];
    expect(spliceRegisterForecast(recorded, forecast, '2026-12-18', '2026-12-23', '2026-12-25')).toEqual([
      { date: '2026-12-23', balance: 650 },
      { date: '2026-12-24', balance: 650 },
      { date: '2026-12-25', balance: 650 },
    ]);
  });

  it('runs on to the end date past the last day the forecast moved', () => {
    const series = spliceRegisterForecast(history, forecast, '2026-12-18', '2026-12-16', '2026-12-31');
    expect(series.at(-1)).toEqual({ date: '2026-12-31', balance: 650 });
    expect(series.map((point) => point.date)).toContain('2026-12-22');
  });

  it("draws nothing past the forecast's reach", () => {
    const series = spliceRegisterForecast([], forecast, '2026-12-18', '2026-12-19', '2030-01-01');
    expect(series.map((point) => point.date)).not.toContain('2030-01-01');
  });

  it('stops at today when the forecast was withheld', () => {
    const withheld = readBalanceForecast({
      accountId: 'acc-1',
      currencyCode: 'CAD',
      points: [{ date: '2026-12-18', balance: 900 }],
      complete: false,
      gaps: [],
    });
    expect(
      spliceRegisterForecast(history, withheld, '2026-12-18', '2026-12-16', '2026-12-21'),
    ).toEqual(history.slice(0, 3));
  });

  it('stops at the reader\'s today when the forecast request failed', () => {
    expect(
      spliceRegisterForecast(
        history,
        EMPTY_BALANCE_FORECAST_STATE,
        '2026-12-18',
        '2026-12-16',
        '2026-12-21',
      ),
    ).toEqual(history.slice(0, 3));
  });
});
