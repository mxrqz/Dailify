import { useLayoutEffect } from "react";

/**
 * Removes the static copy `scripts/prerender.tsx` put before #root, in the same frame the live page
 * first paints, so neither a blank gap nor two pages ever show. Only prerendered pages call it.
 */
export function useDropPrerender(): void {
  useLayoutEffect(() => document.getElementById("prerender")?.remove(), []);
}
