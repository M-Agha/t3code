import type { SVGProps } from "react";

// Fork-only: the app's mark is Tundra's Peak in one colour, its lit face solid and its shaded side
// faint (assets/fork/tundra-icon.svg). The name stays so upstream's call sites keep importing it;
// the word "Tundra" is TundraWordmark (FORK.md, "Tundra branding").
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="118 196 788 744" xmlns="http://www.w3.org/2000/svg">
      <path d="M512 196L118 940H906Z" fill="currentColor" opacity="0.45" />
      <path d="M512 196L118 940H576Z" fill="currentColor" />
    </svg>
  );
}
