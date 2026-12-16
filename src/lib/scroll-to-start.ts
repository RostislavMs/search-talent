/**
 * Brings the start of a block back into view after its content was swapped
 * (another editor section, another page of results, more per page): reading
 * the new content then starts at its top instead of wherever the old, longer
 * content left the scroll.
 *
 * Only scrolls up, and only when the block's top is out of sight (above the
 * viewport or under the sticky site header); a block already in view stays
 * put, so a short page never jumps. Instant, not smooth: the content changed,
 * there is nothing to follow.
 */
export function scrollToStartOf(element: HTMLElement | null) {
  if (!element || typeof window === "undefined") {
    return;
  }

  const header = document.querySelector<HTMLElement>("[data-site-header]");
  const headerOffset = (header?.offsetHeight ?? 0) + 16;
  const top = element.getBoundingClientRect().top;

  if (top >= headerOffset) {
    return;
  }

  window.scrollTo({ top: Math.max(0, window.scrollY + top - headerOffset) });
}
