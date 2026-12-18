import type { DocumentLibrarySummary } from '@/types/document-library';

/** The friendly groups the summary folds content types into. */
export const TYPE_GROUPS = ['images', 'pdf', 'other'] as const;
export type TypeGroup = (typeof TYPE_GROUPS)[number];

export interface TypeGroupTotal {
  group: TypeGroup;
  count: number;
  bytes: number;
}

/** The group a content type belongs to: `image/*`, a PDF, or everything else. */
export function typeGroupOf(contentType: string): TypeGroup {
  const type = contentType.toLowerCase().split(';')[0].trim();
  if (type.startsWith('image/')) return 'images';
  if (type === 'application/pdf') return 'pdf';
  return 'other';
}

/**
 * The per-content-type breakdown folded into Images / PDF / Other. Groups with
 * nothing in them are left out, so the figures still add up to the server's
 * totals (`totalItems` and the primaries' bytes).
 */
export function groupContentTypes(
  byContentType: DocumentLibrarySummary['byContentType'],
): TypeGroupTotal[] {
  const totals = new Map<TypeGroup, TypeGroupTotal>();
  for (const row of byContentType) {
    const group = typeGroupOf(row.contentType);
    const current = totals.get(group) ?? { group, count: 0, bytes: 0 };
    totals.set(group, {
      group,
      count: current.count + row.count,
      bytes: current.bytes + row.bytes,
    });
  }
  return TYPE_GROUPS.flatMap((group) => {
    const total = totals.get(group);
    return total ? [total] : [];
  });
}

/** Storage providers the catalog names; any other is shown as the server reports it. */
export const KNOWN_PROVIDERS = ['database', 'local', 's3'] as const;
export type KnownProvider = (typeof KNOWN_PROVIDERS)[number];

export function isKnownProvider(provider: string): provider is KnownProvider {
  return (KNOWN_PROVIDERS as readonly string[]).includes(provider);
}
