// Fork (Tundra branding): the app's mark in the T3 mark's square uses, Tundra's Peak in one colour,
// its lit face solid and its shaded side faint (assets/fork/tundra-icon.svg). Upstream's files import
// it under T3Wordmark's name, so their markup stays theirs; the word "Tundra" is TundraWordmark.
import type { SVGProps } from "react";

export const TundraMark = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} viewBox="118 196 788 744" xmlns="http://www.w3.org/2000/svg">
    <path d="M512 196L118 940H906Z" fill="currentColor" opacity="0.45" />
    <path d="M512 196L118 940H576Z" fill="currentColor" />
  </svg>
);
