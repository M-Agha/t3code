// Fork-only (FORK.md, "The official app"). On the owner's Mac upstream's desktop app shows this
// build as its custom frontend. "Restore bundled frontend" would leave it for upstream's screens,
// which write the same drafts and settings, so these screens never offer it. The app's own View
// menu still does.
export const OFFERS_FRONTEND_CHOICE: boolean = false;
