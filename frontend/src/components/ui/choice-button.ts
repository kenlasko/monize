import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';

/**
 * Windows' contrast themes replace the author's colours with one pair for on and
 * off alike, so a choice that is on asks for the system's selection colours there.
 */
const SYSTEM_ON =
  'forced-colors:forced-color-adjust-none forced-colors:border-[Highlight]! forced-colors:bg-[Highlight]! forced-colors:text-[HighlightText]!';
const ON = `border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-200 ${SYSTEM_ON}`;
const NEUTRAL_ON = `border-gray-500 bg-gray-100 text-gray-900 dark:border-gray-400 dark:bg-gray-700 dark:text-gray-100 ${SYSTEM_ON}`;

/**
 * The outline and colours of a choice drawn as a button of its own: tinted with
 * the accent while it is on. The caller adds the shape, so a grid of answers
 * (`FilterChoices`) and a wrapping row of pills (`OptionPills`) read alike.
 * `neutral` is the answer that asks for nothing ("Any"): on, it is outlined in
 * grey, so the accent always means that something was chosen.
 */
export function choiceButtonClass(on: boolean, neutral = false): string {
  return `border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
    on
      ? neutral
        ? NEUTRAL_ON
        : ON
      : `border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200 ${HOVER_ROW_ON_CARD}`
  }`;
}
