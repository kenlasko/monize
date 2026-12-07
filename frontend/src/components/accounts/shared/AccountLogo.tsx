'use client';

import type { ReactNode } from 'react';
import { InstitutionLogo, type InstitutionLogoData } from '@/components/institutions/InstitutionLogo';
import { getIconComponent } from '@/components/ui/IconPicker';

interface AccountLogoProps {
  /** The icon the person picked for the account (a Lucide name), if any. */
  icon?: string | null;
  /** The account's institution, drawn when the account has no icon of its own. */
  institution?: InstitutionLogoData | null;
  /** Rendered square size in pixels. */
  size?: number;
  className?: string;
  /** Passed to `InstitutionLogo` when the account has no icon. */
  fallbackGlyph?: string;
  /** Passed to `InstitutionLogo` when the account has no icon. */
  fallbackIcon?: ReactNode;
}

/**
 * An account's mark: the icon picked for it, drawn in the same round chip a
 * brand logo's badge uses, else its institution's logo and that logo's
 * fallbacks. One component so every surface that draws an account agrees on
 * which wins: a chosen icon overrides the institution's logo (issue #2843).
 */
export function AccountLogo({
  icon,
  institution,
  size = 20,
  className = '',
  fallbackGlyph,
  fallbackIcon,
}: AccountLogoProps) {
  if (icon) {
    const glyph = Math.max(10, Math.round(size * 0.65));
    return (
      <span
        aria-hidden="true"
        data-testid="account-icon"
        data-icon={icon}
        style={{ width: size, height: size }}
        className={`shrink-0 inline-flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 ${className}`}
      >
        <span
          style={{ width: glyph, height: glyph }}
          className="inline-flex items-center justify-center [&>svg]:h-full [&>svg]:w-full"
        >
          {getIconComponent(icon)}
        </span>
      </span>
    );
  }
  return (
    <InstitutionLogo
      institution={institution}
      size={size}
      className={className}
      fallbackGlyph={fallbackGlyph}
      fallbackIcon={fallbackIcon}
    />
  );
}
