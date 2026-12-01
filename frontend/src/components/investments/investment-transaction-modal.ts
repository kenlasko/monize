/**
 * The width and padding of every modal that hosts `InvestmentTransactionForm`,
 * spread onto `Modal`: wide enough (`72rem`) that Quantity, Price per Share and Commission / Fees
 * and the rest of the fields have room, and as wide as the cash modal (`80rem`) while the form asks for a currency conversion (the host
 * learns that from the form's `onConversionStateChange`). Literal class
 * strings, so Tailwind sees them; a module of its own, so a host's test that
 * mocks the form still gets the real width.
 */
export function investmentTransactionModalProps(needsConversion: boolean) {
  return needsConversion
    ? ({ maxWidth: '6xl', className: 'p-6 !max-w-[80rem]' } as const)
    : ({ maxWidth: '4xl', className: 'p-6 !max-w-[72rem]' } as const);
}
