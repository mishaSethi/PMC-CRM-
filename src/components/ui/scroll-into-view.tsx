"use client";

import { useEffect } from "react";

/**
 * Scrolls the element with `id` into view once it has rendered, when the
 * address ends in #id. Popups stream in after navigation, so the browser's own
 * jump to the anchor happens too early to find it.
 */
export function ScrollIntoView({ id }: { id: string }) {
  useEffect(() => {
    if (window.location.hash === `#${id}`) document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [id]);
  return null;
}
