# 0005. Publish drafts automatically when every blocking check passes

- Status: accepted
- Date: 2026-12-12
- Ticket: LF-53

## Context

Until now a draft reached readers only after an editor approved it in the Studio (decisions 0003 and 0004, LF-41). The first library has 44 drafts and the plan calls for about 120. Reviewing each one by hand is the slowest step in getting the MVP out with content, and the owner decided it is too much effort for now.

The automated checks (LF-40) already stop the failures that matter most for accuracy. A draft that fails one is quarantined and never saved:

- structure (the schema);
- every claim cites a collected source;
- every quote appears word for word in its source;
- no near-duplicate of another item.

## Decision

**A draft that passes every blocking check is published as soon as it is saved.** This holds whether it was drafted by Gemini or imported from a file. Publishing happens in the same transaction that saves it, with:

- a review record (`approved`, no editor, the note "automatically, every blocking check passed");
- audit events `content.auto_approved` and `content.published`, with no actor.

Readability warnings and sensitive-topic flags do not hold a draft back. They stay in its check report in the Studio.

Editors keep every tool:

- archive an item, so readers no longer see it;
- reject, or send back for a rewrite, a draft that is still waiting.

`npm run content:auto-approve` publishes the drafts saved before this decision. It is safe to rerun.

## Consequences

- Content reaches readers about an hour after it is imported (the next batch build), with no human step.
- Accuracy rests on the checks and on the sources. A claim can be quoted correctly and still be framed badly. Flagged items (medical, legal, personal finance) are the first to spot-check in Studio > Published.
- A correction to a published item is a new version. The published version is immutable, as before.
- AGENTS.md §1 "What is critical" now says content is published after passing the automated checks.

## Alternatives

- **Keep editor approval:** safest, but it blocks the MVP on hours of review.
- **Auto-approve only drafts with no warning or flag:** many business and science cards carry a personal-finance or medical flag for ordinary words (investment, treatment), so most would still wait.
- **Sample review (approve automatically, review a random share):** worth adding once there are readers. It needs a Studio view first.
