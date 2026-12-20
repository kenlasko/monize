/** A navigation link as `useVisibleNavLinks` hands it over. */
export interface MoneySectionLink {
  href: string;
  labelKey: string;
}

/**
 * Whether Reconcile is one of this session's pages, for the Money style's
 * task pane ("Balance an account"). No tab or menu carries it, so nothing
 * above says; the server refuses a delegate there.
 */
export function moneyCanReconcile(
  isDelegateView: boolean,
  navLinks: readonly MoneySectionLink[],
): boolean {
  return !isDelegateView && navLinks.some((l) => l.href === '/transactions');
}
