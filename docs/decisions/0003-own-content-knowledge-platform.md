# 0003. Learning Feed becomes a knowledge platform built on its own content

- Status: accepted
- Date: 2026-12-10
- Ticket: LF-18

## Context

Learning Feed began as a personal, finite daily feed assembled from sources the user follows (RSS, YouTube, Hacker News), summarised by a model. Two things changed:

- It is now meant to be a business, not a side project: a consumer product for people who consume a lot of information but feel they learn little from it, with a freemium subscription as the eventual model.
- Aggregated items vary in format, length and quality, and a summary of someone else's article is easy for any reader or assistant to reproduce. The product cannot control what it is built on.

## Decision

- **Learning Feed creates its own content and distributes it.** Two formats that share one structure: short knowledge cards (100–250 words, 1–3 minutes: objective, explanation, example, takeaway) and deep lessons (5–10 minutes: sections, examples, questions to check understanding). Cards link to lessons, and both link to related and prerequisite concepts.
- **Production is AI-assisted, checked, and approved by a person.** Concept backlog → source collection → AI draft → automated checks → editor review → versioned publication. Generation succeeding never publishes anything. Claims are checked against the collected source text, not by asking another model whether the answer is right.
- **Start narrow.** Four subjects (Technology, Psychology, Science, Business and Economics), about 100 cards and 20 lessons, expanded by demand.
- **Distribution stays finite and personal.** Daily batches, learning paths and the personal Library read from one shared library. External sources remain supported in a user's feed, but are no longer the core.
- **Product principles:** finite not infinite, quality over quantity, personal relevance, understanding over headlines, retention over consumption, calm by design, and trust through accuracy.
- **Order of work:** Release 1 content foundation, 2 learning experience, 3 personalisation, 4 commercial validation (multi-user beta, paid plan), 5 growth. Hosting cost is not a design constraint at this stage; the provider may change.

## Consequences

- The product needs an editorial side: an editor role, a Content Studio, an audit trail, and versioned content that is never silently rewritten (data model in [0004](0004-content-library-data-model.md)).
- The editor's review time, not generation cost, limits how fast the library grows. The library must keep ahead of the fastest reader, so batches mix a few library items a day with followed sources until the library is large enough.
- Accuracy becomes Learning Feed's responsibility. Corrections, scheduled reviews and extra review for sensitive subjects (medical, legal, personal finance) are part of the product.
- Purely AI-generated text has weak copyright protection (US Copyright Office, _Copyright and AI, Part 2_, 2025). Human editing and the structure of the library, not raw generation, are what make it Learning Feed's own.

## Alternatives considered

- **Aggregation only (the MVP).** Cheaper to run, but gives no control over quality or format and is easy to copy.
- **Fully automatic publishing.** Fast, but one invented statistic costs the trust the product depends on.
- **Only original content, no external sources.** Rejected for now: a small library runs out quickly, and external sources keep the feed fresh.
