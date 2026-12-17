import { ClaimService } from './ClaimService';

jest.mock('../api/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn() },
}));
jest.mock('./realtime', () => ({
  // Runs the fetch once, like the first snapshot of a subscription.
  subscribeWithRefetch: jest.fn((_name: string, _changes: unknown, fetch: () => void) => { fetch(); return () => {}; }),
}));

import { supabase } from '../api/supabase';

describe('ClaimService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('asks for automatic release only when told to', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: null });
    (supabase.from as jest.Mock).mockReturnValue({ upsert });

    await ClaimService.claimItem('i1', 'u1', 'o1', 'l1');
    expect(upsert).toHaveBeenLastCalledWith({ item_id: 'i1', claimed_by: 'u1', list_owner_id: 'o1', list_id: 'l1' });

    await ClaimService.claimItem('i1', 'u1', 'o1', 'l1', { autoRelease: true });
    expect(upsert).toHaveBeenLastCalledWith({
      item_id: 'i1', claimed_by: 'u1', list_owner_id: 'o1', list_id: 'l1', auto_release: true,
    });
  });

  it('changes a stage through the server', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({ error: null });
    await ClaimService.setStage('i1', 'delivered');
    expect(supabase.rpc).toHaveBeenCalledWith('set_claim_stage', { p_item_id: 'i1', p_stage: 'delivered' });
  });

  it('passes on a refused stage change', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValue({ error: { message: 'not your claim' } });
    await expect(ClaimService.setStage('i1', 'bought')).rejects.toEqual({ message: 'not your claim' });
  });

  it('reads each claim’s stage, treating older rows as Reserved', async () => {
    const itemsQuery = { select: jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ data: [{ id: 'a' }, { id: 'b' }], error: null }) })) };
    const claimsQuery = {
      select: jest.fn(() => ({
        in: jest.fn().mockResolvedValue({
          data: [
            { item_id: 'a', claimed_by: 'u1', list_owner_id: 'o1', claimed_at: 't0', stage: 'bought', bought_at: 't1', auto_release: true },
            { item_id: 'b', claimed_by: 'u2', list_owner_id: 'o1', claimed_at: 't0' },
          ],
          error: null,
        }),
      })),
    };
    (supabase.from as jest.Mock).mockImplementation((table: string) => (table === 'items' ? itemsQuery : claimsQuery));

    const onUpdate = jest.fn();
    ClaimService.listenToClaimsForList('l1', onUpdate, jest.fn());
    await new Promise((resolve) => setImmediate(resolve));

    const claims = onUpdate.mock.calls[0][0];
    expect(claims.a).toMatchObject({ stage: 'bought', boughtAt: 't1', deliveredAt: null, autoRelease: true });
    expect(claims.b).toMatchObject({ stage: 'reserved', boughtAt: null, autoRelease: false });
  });
});
