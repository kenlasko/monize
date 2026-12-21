import { describe, it, expect } from 'vitest';
import { parseOptionSymbol } from './option-symbol';

describe('parseOptionSymbol', () => {
  it('reads a call', () => {
    expect(parseOptionSymbol('AVGO271217C00300000')).toEqual({
      underlying: 'AVGO',
      expirationDate: '2027-12-17',
      right: 'CALL',
      strike: 300,
    });
  });

  it('reads a put', () => {
    expect(parseOptionSymbol('SPY260116P00450000')).toEqual({
      underlying: 'SPY',
      expirationDate: '2026-01-16',
      right: 'PUT',
      strike: 450,
    });
  });

  it('reads a fractional strike', () => {
    expect(parseOptionSymbol('F260320C00052500')?.strike).toBe(52.5);
    expect(parseOptionSymbol('F260320C00000500')?.strike).toBe(0.5);
  });

  it('reads a root padded with spaces', () => {
    expect(parseOptionSymbol('F      260320C00012000')).toEqual({
      underlying: 'F',
      expirationDate: '2026-03-20',
      right: 'CALL',
      strike: 12,
    });
    expect(parseOptionSymbol('BRKB   261218P00400000')?.underlying).toBe('BRKB');
  });

  it('reads an adjusted root with a trailing digit', () => {
    expect(parseOptionSymbol('ABC1261218C00025000')?.underlying).toBe('ABC1');
  });

  it('ignores case and surrounding whitespace', () => {
    expect(parseOptionSymbol(' avgo271217c00300000 ')?.underlying).toBe('AVGO');
  });

  it.each([
    ['empty', ''],
    ['a plain ticker', 'AVGO'],
    ['a seven-letter root', 'ABCDEFG271217C00300000'],
    ['a bad right letter', 'AVGO271217X00300000'],
    ['a short strike', 'AVGO271217C0030000'],
    ['a long strike', 'AVGO271217C003000000'],
    ['a date that does not exist', 'AVGO270231C00300000'],
    ['month 13', 'AVGO271317C00300000'],
    ['no root', '271217C00300000'],
    ['trailing text', 'AVGO271217C00300000X'],
  ])('refuses %s', (_name, symbol) => {
    expect(parseOptionSymbol(symbol)).toBeNull();
  });

  it('refuses null and undefined', () => {
    expect(parseOptionSymbol(null)).toBeNull();
    expect(parseOptionSymbol(undefined)).toBeNull();
  });
});
