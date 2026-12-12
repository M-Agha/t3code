import type { SVGProps } from "react";

// Fork-only (FORK.md, "Tundra branding"): the word "Tundra" as the owner's Peak wordmark draws it,
// in the current colour. The view box is the strokes' own extent, so it sits on the text's cap
// height as upstream's T3 mark did.
export const TundraWordmark = (props: SVGProps<SVGSVGElement>) => (
  <svg {...props} viewBox="-8.5 -8.5 497 117" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M0 0H66M33 0V100M78 28V82L96 100H134V28M168 100V28H206L224 46V100M316 0V100H276L258 82V46L276 28H316M350 100V28H380L396 44M480 28V100H440L422 82V46L440 28Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="17"
      strokeLinecap="square"
    />
  </svg>
);
