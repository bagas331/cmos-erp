'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders modal dialogs directly at document.body level.
 * This guarantees that fixed modal overlays cover 100% of the viewport (including
 * sidebar and topbar) without being trapped or constrained by parent layout margins,
 * overflow, or CSS stacking contexts.
 */
export function ModalPortal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || typeof document === 'undefined') {
    return null;
  }

  return createPortal(children, document.body);
}

