import type { ReceiptTradeAccountRule } from '@/types/email-receipts';
import { isRecord } from '@/lib/helpers/is-record';
import type { TradeAccountRuleRow } from './receipt-parser-form';

/** The keys of an account rule the form has a field for. */
const FORM_TRADE_RULE_KEYS = ['match', 'accountId', 'currency', 'forwardedBy', 'ignore'];

const nonEmptyText = (value: unknown): boolean => value === undefined || (typeof value === 'string' && value.trim() !== '');

/** A rule row nobody has filled in: the form drops it instead of sending it. */
export const isBlankRule = (rule: TradeAccountRuleRow): boolean =>
  rule.match.trim() === '' &&
  rule.currency === '' &&
  rule.accountId === '' &&
  !rule.ignore &&
  rule.forwardedBy.trim() === '';

/** An ignore rule with no address would drop every person's copy of a trade; the server refuses it. */
export const ignoreNeedsForwarder = (rule: Pick<TradeAccountRuleRow, 'ignore' | 'forwardedBy'>): boolean =>
  rule.ignore && rule.forwardedBy.trim() === '';

/** The rule as the definition holds it: an account or `ignore: true`, never both, and the optional parts only when filled. */
export const buildAccountRule = (rule: TradeAccountRuleRow): ReceiptTradeAccountRule => ({
  match: rule.match.trim(),
  ...(rule.ignore ? { ignore: true as const } : { accountId: rule.accountId }),
  ...(rule.forwardedBy.trim() !== '' ? { forwardedBy: rule.forwardedBy.trim() } : {}),
  ...(rule.currency !== '' ? { currency: rule.currency } : {}),
});

/**
 * Account rules as the form holds them: a text, then an account or `ignore: true`
 * (never both, never neither), and optionally a currency and a forwarder, each
 * a non-empty string; and no row the form would drop as blank. Anything else
 * (`ignore: false`, say) is edited as JSON.
 */
export function accountRulesFit(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every((rule) => {
    if (!isRecord(rule) || typeof rule.match !== 'string') return false;
    if (!Object.keys(rule).every((key) => FORM_TRADE_RULE_KEYS.includes(key))) return false;
    const ignored = rule.ignore !== undefined;
    if (ignored ? rule.ignore !== true || rule.accountId !== undefined : typeof rule.accountId !== 'string') return false;
    if (!nonEmptyText(rule.currency) || !nonEmptyText(rule.forwardedBy)) return false;
    const blank =
      rule.match.trim() === '' && !ignored && (rule.accountId ?? '') === '' && rule.currency === undefined && rule.forwardedBy === undefined;
    return !blank;
  });
}
