/** True when the visitor has turned to the home page's gift card section. */
export function isOnGiftCardSection(view: {
  hash: string;
  scrollY: number;
  viewportHeight: number;
  sectionTop: number | null;
}): boolean {
  if (view.hash === "#gift-cards") return true;
  // Scrolled down far enough that the section fills the lower half or more.
  // The scrollY check keeps very tall screens, which show it on arrival, out.
  return view.sectionTop !== null && view.scrollY > 100 && view.sectionTop < view.viewportHeight / 2;
}
