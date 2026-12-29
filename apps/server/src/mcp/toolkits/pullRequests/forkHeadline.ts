import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as CatchUpStore from "../../../catchUp/CatchUpStore.ts";
import { headlineOf } from "../../../decisions/toolAsks.ts";
import type { ResolvedTarget } from "../../../pullRequest/pullRequestTarget.ts";

/** Fork (Catch up): FORK.md, "The catch-up page". Optional, so a session from before it still links. */
export const Headline = Schema.optional(
  Schema.String.annotate({
    description:
      'Always give it: what the merge changes for the user, in everyday words without code names. Not "fix(auth): refresh race", but "You stay signed in after a restart".',
  }),
);

/** Keeps a headline by pull request, not by link, so linking one again can give it. */
export const makeKeepHeadline = Effect.map(
  CatchUpStore.CatchUpStore,
  (catchUp) =>
    ({ host, repository, number }: ResolvedTarget, words: string | undefined) => {
      const headline = headlineOf(words);
      return headline === null
        ? Effect.void
        : catchUp
            .setPullRequestHeadline({ host, repository, number, headline })
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Could not keep a pull request's headline", { cause }),
              ),
            );
    },
);
