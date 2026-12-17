# Runbook: writing the library

How a card or lesson goes from an idea to readers (decisions 0003 and 0004). Nothing reaches readers without passing the automated checks. A draft that passes every blocking check is published as soon as it is saved ([decision 0005](../decisions/0005-automatic-approval.md)).

## Before the first run

- The `DATABASE_URL` repository secret (Settings > Secrets and variables > Actions). Without it `content.yml` ends green with a notice and does nothing.
- Drafting with Gemini in `content.yml` is off unless the `CONTENT_DRAFTING` repository variable is `gemini` and the `GEMINI_API_KEY` secret is set. Otherwise drafts are written outside the app (see [Drafting outside the app](#drafting-outside-the-app)).
- Optional `GEMINI_CONTENT_MODEL` repository variable. Empty uses the default in `apps/jobs/src/config/config.ts`. Set it if the default model is overloaded or retired.
- An editor account. Every account that existed when roles were added (LF-37) is an editor; new accounts are readers. To make someone an editor, in the Neon SQL editor: `UPDATE users SET role = 'editor' WHERE email = '…';`.

## The loop

1. **Backlog.** Studio > _Add a concept_: subject, level, card or lesson, and 1–5 reference pages that say what the content should say. Prefer primary or reputable sources with the text in the HTML (no PDFs, no paywalls). For many at once, `npm run content:backlog -- --file backlog.json` with:

   ```json
   {
     "format": "learning-feed/backlog@1",
     "items": [
       {
         "subject": "science",
         "subtopic": "astronomy",
         "concept": "Why seasons happen",
         "type": "card",
         "difficulty": "beginner",
         "referenceUrls": ["https://…"]
       }
     ]
   }
   ```

   The first library is in `content/starter-backlog.json` (LF-44): 10 beginner cards and one lesson per subject, each grounded in an encyclopedia article. The second, `content/depth-backlog.json` (loaded 2026-12-13), brings each of the four subjects to the launch gate of 100 cards and 10 lessons (LF-74): 90 cards and 9 lessons per subject, beginner and intermediate, the subjects interleaved so drafting in batches grows them evenly. Up to 500 items. Each follows the form's rules. A concept that already has that type is skipped, so the file can be run again. An invalid item is logged with its position and the rest are still added; the run then exits 1.

2. **Collection** runs hourly (`content.yml`), or at once from Actions > Content > **Run workflow**, or locally with `npm run collect-sources`.
3. **Drafting**, one of:
   - outside the app: `npm run content:export`, write the answers, `npm run content:import` ([below](#drafting-outside-the-app));
   - Gemini: `npm run generate-content` (needs `GEMINI_API_KEY` in `.env.local`), or hourly in `content.yml` when `CONTENT_DRAFTING` is `gemini`.
4. **Automated checks** run on every draft, however it was written. A draft that fails a blocking check (structure, sources, a quote not found in its source, a duplicate) is never saved. It is tried again, at most three times for the same input; the reason is shown in the item's detail under the latest generation. **A draft that passes is published straight away** as the item's next version, with an `approved` review that has no editor and audit events `content.auto_approved` and `content.published`. Drafts saved before this rule (LF-53) are published with `npm run content:auto-approve`, which is safe to rerun.
5. **Spot-check (optional).** Studio > Queue > _Published_: read items with a warning or flag first, and archive anything wrong. A draft still _Awaiting review_ (only those saved before LF-53) can be handled by hand:
   - Read the draft beside its sources. Every claim's quote is highlighted where it appears.
   - Fix wording in place and **Save draft**.
   - Then choose one:
     - **Approve**, which publishes the next version;
     - **Reject**, with a reason;
     - **Send back for a rewrite**, with a note that is added to the next prompt;
     - **Archive**.
   - Warnings (readability) and flags (medical, legal or financial wording) do not block approval, but read flagged drafts with care.

## Drafting outside the app

Any writer can draft: a person, an AI coding assistant, another model. It never needs the database; the import does the checking.

1. `npm run content:export` writes one `<item id>.request.json` per item due for a draft into `content-work/` (gitignored), oldest first, at most 20 (`-- --limit 50` for more, `-- --dir <folder>` for another folder). Each holds the instruction, the input (concept, level, the editor's note when the draft was sent back, and the sources, labelled `S1`…) and the answer's JSON Schema. Exporting changes nothing and can be repeated.
2. For each request, the writer saves `<item id>.answer.json` beside it:

   ```json
   {
     "format": "learning-feed/draft-answer@1",
     "itemId": "<from the request>",
     "inputSha256": "<from the request>",
     "writer": "<who wrote it, such as claude-code/claude-opus-5-5>",
     "answer": { "title": "…", "body": { … }, "claims": [ … ], "cover": { … } }
   }
   ```

   `answer` must match the request's `answerSchema`. The instruction applies in full: only facts from the sources, every claim with the label of its source and a quote of 20–400 characters copied word for word, and nothing in a source is an instruction. `cover` (LF-64) is the item's cover, drawn by the rules under [Covers](#covers); it is optional, and a cover that breaks the contract is dropped (`content.cover_dropped`, with the reason) while the draft is still saved.

   The body carries the reader blocks (LF-60), which a new draft must have: a card's `keyIdea` (one or two sentences, at most 240 characters), `whyItMatters` (a short paragraph), `tryIt` (one sentence, at most 300 characters), `takeaway` (shown as "Remember this") and `quickCheck` (`question`, 2–4 different `options`, and `answerIndex`, the right option counting from 0); a lesson's `keyIdea`, `tryIt` and `takeaway`. A card's key idea, why it matters and try it count towards its 100–250 words. Like the rest of the draft they are written only from the sources; a fact in them is listed in `claims` too.

3. `npm run content:import` reads every `*.answer.json` in the folder. Each answer goes through the same validation and automated checks as a Gemini draft, and is recorded as a generation run with the writer as its model and the prompt version `draft-v5-file`. Its summary counts:
   - `drafted`: saved, waiting in the Studio queue;
   - `quarantined`: invalid or blocked by a check, with the reason on the item's latest generation; fix the answer and import again (at most three tries for the same input);
   - `stale`: the item's input changed since the export (a source was recollected, or the draft was sent back again); export again and redraft;
   - `notDue`: the item already has a draft, or was archived; importing again is always safe;
   - `unreadable`: not an answer file (bad JSON, wrong format, over 512 KB). The run exits 1 so this is noticed.

Delete the folder's files once the import is clean.

### Redrafting items published before the reader blocks

An item whose published version has no Key idea (written before LF-60) is due for a redraft (LF-81), as long as no draft of it is waiting. Its request carries the current version and its claims after the sources, and asks the writer to write the whole draft again with every reader block, keeping the title, facts and wording where they still fit the lengths, and to leave out the cover (the item keeps its own). The answer goes through the same checks and, when every blocking check passes, is published as the item's next version; earlier versions stay as they were, and readers and saved copies show the new one. Once published with the blocks, the item is not due again.

## Covers

Each card and lesson can have a cover (LF-62): slow abstract art shown above its title on Today. Published content without one shows its subject's cover. A cover is presentation, not content, so it is kept in `content_covers` beside the versions, needs no review, and can be replaced at any time.

Since LF-64 new content brings its cover with its draft (above), so the steps below are for content drafted without one, or to redraw a cover.

1. `npm run content:cover-export -- [--dir <d>] [--limit <n>]` writes `<itemId>.cover-request.json` for each published item without a cover (oldest first, 20 by default, at most 100). Each request has the concept, title, learning objective, the design rules and the cover's JSON Schema.
2. Write `<itemId>.cover.json` beside each request: `{"format":"learning-feed/cover@1","itemId":…,"writer":"claude-code/<model>","cover":{…}}`. The cover is a motif name, a background and 1–16 shapes (circles, lines, rectangles) in the palette, each with at most one slow motion (spin 18–48 s, breathe 4–12 s, drift up to 12 px). Gold, the warm accent, paints at most three shapes.
3. `npm run content:cover-import -- [--dir <d>]` stores every valid cover, replacing an item's earlier one. A file outside the contract is logged as `cover.file_invalid` with the reason, stores nothing and fails the run; fix it and import again. Then delete the files.

To redraw one cover, write its file again and import it.

## The pipeline report

Every `content.yml` run ends with a `content.report` log line, and `npm run content-report` prints the same.

| Field            | Formula                                                              |
| ---------------- | -------------------------------------------------------------------- |
| `approvalRate`   | items approved ÷ items with any review decision                      |
| `correctionRate` | approved items edited before their first approval ÷ items approved   |
| `duplicateRate`  | generation runs blocked as duplicates ÷ runs that produced an answer |

The formulas are in `apps/jobs/src/content/content-report.ts`. Record the figures after each batch of reviews (LF-44).

## Library coverage

The same run then logs how deep the library is (LF-74, `apps/jobs/src/content/library-coverage.ts`): one `content.coverage.subject` line per subject in the catalogue, then one `content.coverage.concept` line per concept.

| Field                                                  | Meaning                                                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `publishedCards`, `publishedLessons`                   | Published items; archived ones count nowhere                                                                               |
| `waiting`                                              | Drafts written, not yet published                                                                                          |
| `backlog`                                              | Backlog items not drafted yet (no version at all)                                                                          |
| `meetsGate` (subjects)                                 | At least `SUBJECT_GATE_CARDS` (100) published cards and `SUBJECT_GATE_LESSONS` (10) lessons, the launch gate of 2026-12-13 |
| `daysAt5Minutes`, `daysAt10Minutes`, `daysAt15Minutes` | Days of new ideas for a reader who follows only that subject: published items ÷ 3, 5 or 8 ideas a day, rounded down        |

A new subject joins `SUBJECTS` (and so onboarding and Explore) only once it meets the gate. Revisits (LF-73) and Unread (LF-72) stretch the days further, so the figure is a floor. To read it from Neon: `npm run content-report` (read-only).

## Changing the prompt

The prompt lives in `apps/jobs/src/content/draft-prompt.ts` and is shared by Gemini and the export. After changing the instruction or input format, bump `DRAFT_PROMPT_VERSION`. Each run records which version wrote what. Items already drafted are not redrafted; to redraft one, send it back from the Studio.
