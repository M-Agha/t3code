import { createFileRoute } from "@tanstack/react-router";

import { CatchUpPage } from "../components/catchUp/CatchUpPage";

// Fork-only: FORK.md, "The catch-up page".
export const Route = createFileRoute("/_chat/catch-up")({
  component: CatchUpPage,
});
