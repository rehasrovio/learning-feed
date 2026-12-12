# 0006. The library is the only source of cards

- Status: accepted
- Date: 2026-12-12
- Ticket: LF-54

## Context

Learning Feed began as a feed built from sources the user follows (RSS, YouTube, Hacker News), ingested every three hours and summarised by Gemini. Decision 0003 made Learning Feed's own library the product. LF-45 then mixed library content into the daily batch beside source cards.

Keeping both kinds costs effort that the MVP does not need:

- two ingestion and enrichment workflows;
- a paid model for summaries (paused since 2026-12-10);
- feed detection with its SSRF guard;
- a Sources screen;
- ranking code for source cards only.

The owner decided to keep the library as the only thing.

## Decision

**Every card comes from the published library, in the subjects the user follows.**

Removed:

- the `ingest` and `enrich` jobs and their workflows;
- `/v1/sources` and `/v1/topics` and their shared request schemas;
- the Sources tab and source onboarding;
- source ranking in `libs/ranking`.

The Subjects tab replaces Sources. Onboarding asks for subjects and the batch size.

**The data stays.** The source tables and the source rows of `items` are not dropped. Deleting data needs its own approval, and batches built before the change still show their source cards. `GET /v1/today` therefore still reads a source card, and its `no_sources` reason keeps its name, now meaning "follows no subject", so installed apps keep working.

## Consequences

- A user who follows no subject gets no batch, and Today points them to Subjects.
- Accounts that followed only sources see "Nothing to build from yet" until they pick a subject.
- Gemini is no longer needed to serve a batch; it is used only by the paused drafting job.
- A later change can drop the source tables and the source branch of the Today read. That is the contract step of an expand and contract, once old batches no longer matter.

## Alternatives

- **Keep sources beside the library:** it costs the workflows, the model and the code above, for a feature the product no longer leads with.
- **Hide sources but keep ingesting:** it hides the cost without removing it.
- **Drop the tables now:** irreversible, and not needed to stop using them.
