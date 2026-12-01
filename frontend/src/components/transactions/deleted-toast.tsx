import Link from 'next/link';
import toast from 'react-hot-toast';

/** Long enough to reach the link; react-hot-toast also pauses while hovered. */
const LINKED_TOAST_DURATION_MS = 6000;

/**
 * The success toast after a transaction delete. With `viewLabel` it carries a
 * link to the Deleted Transactions record, so the reader learns the record
 * exists at the moment it matters; pass `null` for an acting delegate, whom
 * the route refuses.
 */
export function toastTransactionsDeleted(message: string, viewLabel: string | null): void {
  if (viewLabel === null) {
    toast.success(message);
    return;
  }
  toast.success(
    (instance) => (
      <span>
        {message}{' '}
        <Link
          href="/transactions/deleted"
          onClick={() => toast.dismiss(instance.id)}
          className="font-semibold underline whitespace-nowrap"
        >
          {viewLabel}
        </Link>
      </span>
    ),
    { duration: LINKED_TOAST_DURATION_MS },
  );
}
