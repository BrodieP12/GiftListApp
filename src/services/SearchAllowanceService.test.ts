import { describeAllowance, resetsIn, searchesLeft, SearchAllowanceService } from './SearchAllowanceService';
import { supabase } from '../api/supabase';

jest.mock('../api/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

const now = new Date('2026-12-18T19:00:00Z');
const midnight = new Date('2026-12-19T00:00:00Z');

describe('search allowance', () => {
  it('describes what is left', () => {
    expect(describeAllowance({ limit: 20, used: 2, resetsAt: midnight }, now)).toBe('18 of 20 online searches left today');
  });

  it('says when more arrive once it is used up', () => {
    expect(describeAllowance({ limit: 20, used: 20, resetsAt: midnight }, now)).toBe(
      'No online searches left today. More in 5 hours.'
    );
    expect(resetsIn(midnight, new Date('2026-12-18T23:30:00Z'))).toBe('in under an hour');
  });

  it('never goes below zero', () => {
    expect(searchesLeft({ limit: 3, used: 5, resetsAt: midnight })).toBe(0);
  });

  it('loads the allowance from the server', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({
      data: { limit: 20, used: 4, resets_at: midnight.toISOString() },
      error: null,
    });
    await expect(SearchAllowanceService.getAllowance()).resolves.toEqual({ limit: 20, used: 4, resetsAt: midnight });
    expect(supabase.rpc).toHaveBeenCalledWith('my_search_allowance');
  });

  it('gives null when it cannot be loaded', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { message: 'nope' } });
    await expect(SearchAllowanceService.getAllowance()).resolves.toBeNull();
  });
});
