import { isItemPriority, priorityRank, sortByPriority } from './itemPriority';

describe('item priority', () => {
  it('accepts only the values the database allows', () => {
    expect(isItemPriority('high')).toBe(true);
    expect(isItemPriority('HIGH')).toBe(false);
    expect(isItemPriority(null)).toBe(false);
  });

  it('sorts Must Have first and unset last, keeping order within a priority', () => {
    const items = [
      { id: 'a', priority: null },
      { id: 'b', priority: 'low' as const },
      { id: 'c', priority: 'high' as const },
      { id: 'd', priority: 'medium' as const },
      { id: 'e', priority: 'high' as const },
      { id: 'f' },
    ];
    expect(sortByPriority(items).map((i) => i.id)).toEqual(['c', 'e', 'd', 'b', 'a', 'f']);
    expect(items[0].id).toBe('a'); // the input isn't changed
    expect(priorityRank(undefined)).toBe(3);
  });
});
