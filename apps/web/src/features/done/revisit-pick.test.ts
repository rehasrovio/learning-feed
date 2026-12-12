import { libraryItemFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { revisitPick } from './revisit-pick.js';

const item = { ...libraryItemFixtures.unread, savedAt: '2026-12-01T08:00:00Z' };
const action = (type: 'open' | 'unsave') => ({
  id: '00000000-0000-4000-8000-000000000001',
  itemId: item.itemId,
  batchId: null,
  type,
  occurredAt: '2026-12-04T07:00:00Z',
});

describe('the item worth revisiting', () => {
  it('is the oldest unopened save once it has waited more than three days', () => {
    expect(revisitPick([item], [], new Date('2026-12-04T08:00:01Z'))).toEqual(item);
    expect(revisitPick([item], [], new Date('2026-12-04T08:00:00Z'))).toBeNull();
  });

  it('passes over older saves that were already read or finished', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const older = [libraryItemFixtures.done, libraryItemFixtures.read].map((saved) => ({
      ...saved,
      savedAt: '2026-11-01T08:00:00Z',
    }));

    expect(revisitPick([...older, item], [], now)).toEqual(item);
  });

  it('is nothing when there is no save, or it was opened or removed meanwhile', () => {
    const now = new Date('2026-12-10T00:00:00Z');

    expect(revisitPick([], [], now)).toBeNull();
    expect(revisitPick([item], [action('open')], now)).toBeNull();
    expect(revisitPick([item], [action('unsave')], now)).toBeNull();
  });
});
