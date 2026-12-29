// Fork (Tracker): the fork's own right panel tabs, one of each to a thread. FORK.md, "The Tracker panel".
export const FORK_RIGHT_PANEL_KINDS = ["decisions", "parked", "artifacts"] as const;

export type ForkRightPanelKind = (typeof FORK_RIGHT_PANEL_KINDS)[number];

const SURFACES = {
  decisions: { id: "decisions", kind: "decisions" },
  parked: { id: "parked", kind: "parked" },
  artifacts: { id: "artifacts", kind: "artifacts" },
} as const satisfies { [Kind in ForkRightPanelKind]: { id: Kind; kind: Kind } };

export type ForkRightPanelSurface = {
  [Kind in ForkRightPanelKind]: { id: Kind; kind: Kind };
}[ForkRightPanelKind];

export const forkSingletonSurface = (kind: ForkRightPanelKind): ForkRightPanelSurface => ({
  ...SURFACES[kind],
});
