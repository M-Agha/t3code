import forkAdds from "./agentContextBudget.fork.json" with { type: "json" };
import upstream from "./agentContextBudget.json" with { type: "json" };

// Fork: agentContextBudget.fork.json holds the bytes the fork's own tools and instructions add to
// upstream's budget. They stay the same when upstream's text changes, so agentContextBudget.json
// stays upstream's own file. .github/workflows/fork-context-budget.yml holds both to that.
export default {
  claudeSystemAppendBytes: upstream.claudeSystemAppendBytes + forkAdds.claudeSystemAppendBytes,
  codexAdditionalContextBytes:
    upstream.codexAdditionalContextBytes + forkAdds.codexAdditionalContextBytes,
  mcpToolListJsonBytes: upstream.mcpToolListJsonBytes + forkAdds.mcpToolListJsonBytes,
} satisfies Record<keyof typeof upstream | keyof typeof forkAdds, number>;
