import { createFileRoute } from "@tanstack/react-router";

import { beforeLoadThreadRoute, validateMessageSearch } from "../messageLinkRoute";

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  // Fork (Message links): `?message=<id>` opens the thread at that message (FORK.md, "Message
  // links"). The timeline runs the jump; the param goes, so a reload or Back does not jump again.
  validateSearch: validateMessageSearch,
  beforeLoad: beforeLoadThreadRoute,
});
