import { ListService } from './ListService';

jest.mock('../api/supabase', () => ({
  supabase: {
    from: jest.fn(),
    channel: jest.fn(() => ({
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn().mockReturnThis(),
    })),
    removeChannel: jest.fn(),
    rpc: jest.fn(),
  },
}));

import { supabase } from '../api/supabase';

const mockFrom = supabase.from as jest.Mock;

/** A PostgREST query-builder stand-in where every method chains, unless overridden. */
function chainedBuilder(overrides: Record<string, jest.Mock> = {}) {
  const builder: Record<string, jest.Mock> = {};
  const methods = ['insert', 'upsert', 'update', 'delete', 'select', 'eq', 'neq', 'order', 'maybeSingle', 'single', 'in'];
  methods.forEach(m => {
    builder[m] = overrides[m] ?? jest.fn(() => builder);
  });
  return builder;
}

/** A builder whose chain resolves to `result` when awaited at any point. */
function awaitableBuilder(result: unknown) {
  const builder: any = chainedBuilder();
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

beforeEach(() => { jest.clearAllMocks(); });

describe('ListService.createList', () => {
  it('creates a private list without a share code', async () => {
    const builder = chainedBuilder({
      single: jest.fn().mockResolvedValue({ data: { id: 'list-abc', share_code: null }, error: null }),
    });
    mockFrom.mockReturnValue(builder);

    const result = await ListService.createList('user1', '  My List ', false);
    expect(result).toEqual({ listId: 'list-abc', shareCode: null });
    expect(builder.insert).toHaveBeenCalledWith({
      owner_id: 'user1', title: 'My List', is_private: true, share_code: null,
    });
    // Membership comes from the database trigger, not a second client write.
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('sends a well-formed code for a sharable list and returns the stored one', async () => {
    const builder = chainedBuilder({
      single: jest.fn().mockResolvedValue({ data: { id: 'list-xyz', share_code: 'SERVER1' }, error: null }),
    });
    mockFrom.mockReturnValue(builder);

    const result = await ListService.createList('user1', 'Shared List', true);
    expect(builder.insert.mock.calls[0][0].share_code).toMatch(/^[A-Z0-9]{7}$/);
    expect(result.shareCode).toBe('SERVER1');
  });

  it('throws if the insert fails', async () => {
    mockFrom.mockReturnValue(chainedBuilder({
      single: jest.fn().mockResolvedValue({ data: null, error: { message: 'DB error' } }),
    }));
    await expect(ListService.createList('user1', 'Bad List')).rejects.toBeTruthy();
  });
});

describe('ListService.updateList', () => {
  it('keeps the share code it is given, so saving never breaks shared links', async () => {
    const builder = awaitableBuilder({ error: null });
    mockFrom.mockReturnValue(builder);

    await ListService.updateList('list1', { title: 'New', isPrivate: false, shareCode: 'KEEP123' });
    expect(builder.update.mock.calls[0][0]).toMatchObject({
      title: 'New', is_private: false, share_code: 'KEEP123',
    });
  });

  it('clears the code when a list is made private', async () => {
    const builder = awaitableBuilder({ error: null });
    mockFrom.mockReturnValue(builder);

    await ListService.updateList('list1', { isPrivate: true, shareCode: 'KEEP123' });
    expect(builder.update.mock.calls[0][0]).toMatchObject({ is_private: true, share_code: null });
  });

  it('saves an occasion as a kind and a date together', async () => {
    const builder = awaitableBuilder({ error: null });
    mockFrom.mockReturnValue(builder);
    await ListService.updateList('list1', {
      occasionKind: 'birthday', occasionDate: '1996-03-02', occasionRepeats: true, occasionReminders: false,
    });
    expect(builder.update.mock.calls[0][0]).toMatchObject({
      occasion_kind: 'birthday', occasion_date: '1996-03-02', occasion_repeats: true, occasion_reminders: false,
    });

    // A kind without a date (or "No date") clears both.
    await ListService.updateList('list1', { occasionKind: 'wedding', occasionDate: null });
    expect(builder.update.mock.calls[1][0]).toMatchObject({ occasion_kind: null, occasion_date: null });

    await ListService.updateList('list1', { title: 'Only the title' });
    expect(builder.update.mock.calls[2][0]).not.toHaveProperty('occasion_date');
  });

  it('leaves sharing alone when privacy is not being changed', async () => {
    const builder = awaitableBuilder({ error: null });
    mockFrom.mockReturnValue(builder);

    await ListService.updateList('list1', { title: 'Only the title' });
    expect(builder.update.mock.calls[0][0]).not.toHaveProperty('share_code');
  });

  it('saves the Refine choice, including null for "use the account setting"', async () => {
    const builder = awaitableBuilder({ error: null });
    mockFrom.mockReturnValue(builder);

    await ListService.updateList('list1', { autoRefineDetails: null });
    expect(builder.update.mock.calls[0][0]).toMatchObject({ auto_refine_details: null });
    await ListService.updateList('list1', { autoRefineDetails: true });
    expect(builder.update.mock.calls[1][0]).toMatchObject({ auto_refine_details: true });
    await ListService.updateList('list1', { title: 'x' });
    expect(builder.update.mock.calls[2][0]).not.toHaveProperty('auto_refine_details');
  });

  it('throws when the update fails', async () => {
    mockFrom.mockReturnValue(awaitableBuilder({ error: { message: 'denied' } }));
    await expect(ListService.updateList('list1', { title: 'x' })).rejects.toEqual({ message: 'denied' });
  });
});

describe('ListService.getList', () => {
  it('returns null when the list is not found', async () => {
    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    }));
    expect(await ListService.getList('nonexistent')).toBeNull();
  });

  it('maps a row to a GiftList', async () => {
    const row = {
      id: 'list1', owner_id: 'owner1', title: 'Test', is_private: false,
      share_code: 'ABC1234', created_at: '2024-01-01', updated_at: '2024-01-02',
    };
    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({ data: row, error: null }),
    }));

    expect(await ListService.getList('list1')).toMatchObject({
      id: 'list1', ownerId: 'owner1', title: 'Test', isPrivate: false, shareCode: 'ABC1234',
    });
  });
});

describe('ListService members', () => {
  it('lists member ids without the owner', async () => {
    const builder = awaitableBuilder({ data: [{ user_id: 'a', celebrate_on: '2027-01-10' }, { user_id: 'b' }], error: null });
    mockFrom.mockReturnValue(builder);

    expect(await ListService.getMembers('list1')).toEqual([
      { userId: 'a', celebrateOn: '2027-01-10' }, { userId: 'b', celebrateOn: null },
    ]);
    expect(builder.eq).toHaveBeenCalledWith('role', 'member');
  });

  it('removes a member', async () => {
    const builder = awaitableBuilder({ data: [{ user_id: 'a' }], error: null });
    mockFrom.mockReturnValue(builder);

    await ListService.removeMember('list1', 'a');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('user_id', 'a');
    expect(builder.eq).toHaveBeenCalledWith('role', 'member');
  });

  it('reports when nobody was removed (not allowed or not a member)', async () => {
    mockFrom.mockReturnValue(awaitableBuilder({ data: [], error: null }));
    await expect(ListService.removeMember('list1', 'a')).rejects.toThrow('Could not remove');
  });
});

describe('ListService.updateItem', () => {
  it('writes only the given fields, mapped to columns', async () => {
    const select = jest.fn().mockResolvedValue({ data: [{ id: 'item-1' }], error: null });
    const builder = chainedBuilder({ select });
    mockFrom.mockReturnValue(builder);

    await ListService.updateItem('item-1', { name: 'Blue bike', imageUri: null, price: 10 });
    expect(builder.update).toHaveBeenCalledWith({ name: 'Blue bike', image_uri: null, price: 10 });
    expect(builder.eq).toHaveBeenCalledWith('id', 'item-1');
  });

  it('throws when no row was updated (deleted, or not the owner)', async () => {
    mockFrom.mockReturnValue(chainedBuilder({
      select: jest.fn().mockResolvedValue({ data: [], error: null }),
    }));
    await expect(ListService.updateItem('item-1', { name: 'x' })).rejects.toThrow('could not be updated');
  });
});

describe('item priority and tags', () => {
  it('maps them from a row, ignoring values the app does not know', async () => {
    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({
        data: { id: 'item-1', list_id: 'list-1', name: 'Bike', priority: 'high', tags: ['Sports'] },
        error: null,
      }),
    }));
    await expect(ListService.getItem('item-1')).resolves.toMatchObject({ priority: 'high', tags: ['Sports'] });

    // A row from before migration 020, or a value added later.
    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({
        data: { id: 'item-2', list_id: 'list-1', name: 'Kite', priority: 'urgent' },
        error: null,
      }),
    }));
    await expect(ListService.getItem('item-2')).resolves.toMatchObject({ priority: null, tags: [] });
  });

  it('sends them on a new item only when set', async () => {
    const insert = jest.fn().mockResolvedValue({ error: null });
    mockFrom.mockReturnValue(chainedBuilder({ insert }));

    await ListService.addItem('list-1', 'owner-1', { name: 'Kite', priority: 'low', tags: ['Outdoors'] });
    expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'low', tags: ['Outdoors'] }));

    await ListService.addItem('list-1', 'owner-1', { name: 'Kite', priority: null, tags: [] });
    const row = insert.mock.calls[1][0];
    expect(row).not.toHaveProperty('priority');
    expect(row).not.toHaveProperty('tags');
  });

  it('writes a cleared priority and changed tags on update', async () => {
    const builder = chainedBuilder({ select: jest.fn().mockResolvedValue({ data: [{ id: 'item-1' }], error: null }) });
    mockFrom.mockReturnValue(builder);
    await ListService.updateItem('item-1', { priority: null, tags: [] });
    expect(builder.update).toHaveBeenCalledWith({ priority: null, tags: [] });
  });
});

describe('ListService.getItem', () => {
  it('maps the row, or returns null when it is not visible', async () => {
    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({
        data: { id: 'item-1', list_id: 'list-1', name: 'Bike', substitutions: true, updated_at: '2026-12-02T00:00:00Z' },
        error: null,
      }),
    }));
    await expect(ListService.getItem('item-1')).resolves.toMatchObject({
      id: 'item-1', listId: 'list-1', name: 'Bike', substitutions: true, updatedAt: '2026-12-02T00:00:00Z',
    });

    mockFrom.mockReturnValue(chainedBuilder({
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    }));
    await expect(ListService.getItem('missing')).resolves.toBeNull();
  });
});
