# Runbook: writing the library

How a card or lesson goes from an idea to readers (decisions 0003 and 0004). Nothing reaches readers without an editor's approval.

## Before the first run

- The `DATABASE_URL` and `GEMINI_API_KEY` repository secrets (Settings > Secrets and variables > Actions). Without them `content.yml` ends green with a notice and does nothing.
- Optional `GEMINI_CONTENT_MODEL` repository variable. Empty uses the default in `apps/jobs/src/config/config.ts`. Set it if the default model is overloaded or retired.
- An editor account. Every account that existed when roles were added (LF-37) is an editor; new accounts are readers. To make someone an editor, in the Neon SQL editor: `UPDATE users SET role = 'editor' WHERE email = '…';`.

## The loop

1. **Backlog.** Studio > _Add a concept_: subject, level, card or lesson, and 1–5 reference pages that say what the content should say. Prefer primary or reputable sources with the text in the HTML (no PDFs, no paywalls).
2. **Collection and drafting** run hourly (`content.yml`), or at once from Actions > Content > **Run workflow**. Locally: `npm run collect-sources`, then `npm run generate-content` (needs `GEMINI_API_KEY` in `.env.local`).
3. **Automated checks** run on every draft. A draft that fails a blocking check (structure, sources, a quote not found in its source, a duplicate) never reaches the queue. It is tried again, at most three times for the same input; the reason is shown in the item's detail under the latest generation.
4. **Review.** Studio > Queue > _Awaiting review_:
   - Read the draft beside its sources. Every claim's quote is highlighted where it appears.
   - Fix wording in place and **Save draft**.
   - Then choose one:
     - **Approve**, which publishes the next version;
     - **Reject**, with a reason;
     - **Send back for a rewrite**, with a note that is added to the next prompt;
     - **Archive**.
   - Warnings (readability) and flags (medical, legal or financial wording) do not block approval, but read flagged drafts with care.

## The pipeline report

Every `content.yml` run ends with a `content.report` log line, and `npm run content-report` prints the same.

| Field            | Formula                                                              |
| ---------------- | -------------------------------------------------------------------- |
| `approvalRate`   | items approved ÷ items with any review decision                      |
| `correctionRate` | approved items edited before their first approval ÷ items approved   |
| `duplicateRate`  | generation runs blocked as duplicates ÷ runs that produced an answer |

The formulas are in `apps/jobs/src/content/content-report.ts`. Record the figures after each batch of reviews (LF-44).

## Changing the prompt

The prompt lives in `apps/jobs/src/content/gemini/gemini-draft-writer.ts`. After changing the instruction or input format, bump `DRAFT_PROMPT_VERSION`. Each run records which version wrote what. Items already drafted are not redrafted; to redraft one, send it back from the Studio.
