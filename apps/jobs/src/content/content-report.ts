import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';

/**
 * How the editorial pipeline is doing (LF-44): of what the model drafted, how much the
 * editor approved, how much needed correcting first, and how often a draft was refused as
 * a duplicate. Computed in this one place from the audit trail and the generation runs.
 */

/** One editorial action on an item, from the audit trail. */
export interface ItemEvent {
  readonly action: string;
  readonly occurredAt: Date;
}

export interface GenerationRunFact {
  readonly status: 'running' | 'succeeded' | 'failed' | 'quarantined';
  readonly failureReason: string | null;
}

export interface ReportFacts {
  /** The audit events of each item, any order. */
  readonly items: readonly (readonly ItemEvent[])[];
  readonly runs: readonly GenerationRunFact[];
}

export interface ContentReport {
  /** Items with at least one review decision (approve, reject or send back). */
  readonly reviewed: number;
  readonly approved: number;
  /** Approved items that the editor edited before their first approval. */
  readonly corrected: number;
  readonly rejected: number;
  readonly sentBack: number;
  /** Generation runs that produced an answer (saved or quarantined). */
  readonly answeredRuns: number;
  /** Answered runs whose draft the duplicate check refused. */
  readonly duplicateRuns: number;
  /** approved ÷ reviewed; `null` before any review. */
  readonly approvalRate: number | null;
  /** corrected ÷ approved; `null` before any approval. */
  readonly correctionRate: number | null;
  /** duplicateRuns ÷ answeredRuns; `null` before any answer. */
  readonly duplicateRate: number | null;
}

const DECISIONS = new Set([
  'content.approved',
  'content.rejected',
  'content.regeneration_requested',
]);

/** The blocking duplicate check names itself in a quarantined run's reason (LF-40). */
const DUPLICATE_REASON = /\bduplicate\b/;

function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}

/** The report from the facts. Pure, so the formulas are tested directly. */
export function contentReport({ items, runs }: ReportFacts): ContentReport {
  let reviewed = 0;
  let approved = 0;
  let corrected = 0;
  let rejected = 0;
  let sentBack = 0;
  for (const events of items) {
    const has = (action: string) => events.some((event) => event.action === action);
    if (events.some((event) => DECISIONS.has(event.action))) reviewed += 1;
    if (has('content.rejected')) rejected += 1;
    if (has('content.regeneration_requested')) sentBack += 1;
    const approvals = events.filter((event) => event.action === 'content.approved');
    if (approvals.length === 0) continue;
    approved += 1;
    const firstApproval = Math.min(...approvals.map((event) => event.occurredAt.getTime()));
    const editedBefore = events.some(
      (event) => event.action === 'content.edited' && event.occurredAt.getTime() <= firstApproval,
    );
    if (editedBefore) corrected += 1;
  }

  const answered = runs.filter((run) => run.status === 'succeeded' || run.status === 'quarantined');
  const duplicateRuns = answered.filter(
    (run) => run.status === 'quarantined' && DUPLICATE_REASON.test(run.failureReason ?? ''),
  ).length;

  return {
    reviewed,
    approved,
    corrected,
    rejected,
    sentBack,
    answeredRuns: answered.length,
    duplicateRuns,
    approvalRate: rate(approved, reviewed),
    correctionRate: rate(corrected, approved),
    duplicateRate: rate(duplicateRuns, answered.length),
  };
}

/**
 * Reads the facts for the report: every content item's events and every generation run.
 * Fine at library scale (hundreds of items); aggregate in SQL if it reaches tens of
 * thousands.
 */
export async function loadReportFacts(db: Kysely<Database>): Promise<ReportFacts> {
  const events = await db
    .selectFrom('audit_events')
    .select(['subject_id', 'action', 'occurred_at'])
    .where('subject_type', '=', 'content_item')
    .execute();
  const byItem = new Map<string, ItemEvent[]>();
  for (const event of events) {
    const list = byItem.get(event.subject_id) ?? [];
    list.push({ action: event.action, occurredAt: event.occurred_at });
    byItem.set(event.subject_id, list);
  }
  const runs = await db
    .selectFrom('generation_runs')
    .select(['status', 'failure_reason'])
    .execute();
  return {
    items: [...byItem.values()],
    runs: runs.map((run) => ({ status: run.status, failureReason: run.failure_reason })),
  };
}
