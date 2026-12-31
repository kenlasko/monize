'use client';

import { Toaster } from 'react-hot-toast';
import { useIsBelowDesktop } from '@/hooks/useIsMobile';
import { useFilterPanelStore } from '@/store/filterPanelStore';

/**
 * Every toast, in the page's top right corner: beside the docked filter panel
 * (`FilterPanel`, `w-94`) and never over its Clear all and Close.
 *
 * Toast colours ride the theme variables so all colour themes in themes.css
 * re-skin them; the chip stays dark in both modes (gray-800 is a surface every
 * theme defines), and the semantic icon tints come from the @theme tokens.
 */
export function AppToaster() {
  const isSheet = useIsBelowDesktop();
  const filtersDocked = useFilterPanelStore((s) => s.open) && !isSheet;
  return (
    <Toaster
      position="top-right"
      containerStyle={filtersDocked ? { right: 'calc(23.5rem + 16px)' } : undefined}
      toastOptions={{
        duration: 4000,
        style: {
          background: 'var(--color-gray-800)',
          color: 'var(--color-gray-100)',
        },
        success: {
          duration: 3000,
          iconTheme: {
            primary: 'var(--color-success)',
            secondary: 'var(--color-gray-100)',
          },
        },
        error: {
          duration: 4000,
          iconTheme: {
            primary: 'var(--color-danger)',
            secondary: 'var(--color-gray-100)',
          },
        },
      }}
    />
  );
}
