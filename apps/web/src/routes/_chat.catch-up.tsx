// Fork-only: FORK.md, "The catch-up page".
import { createFileRoute } from "@tanstack/react-router";

import { CatchUpPage } from "../components/catchUp/CatchUpPage";

export const Route = createFileRoute("/_chat/catch-up")({
  component: CatchUpPage,
});
