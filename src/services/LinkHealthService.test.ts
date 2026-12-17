jest.mock('../api/supabase', () => ({ supabase: { from: jest.fn() } }));

import { supabase } from '../api/supabase';
import { LinkHealthService } from './LinkHealthService';

function query(result: { data?: unknown; error?: unknown }, calls: [string, unknown[]][] = []) {
  const chain: any = new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return chain;
        };
      },
    }
  );
  return chain;
}

beforeEach(() => jest.clearAllMocks());

describe('LinkHealthService.getBrokenItemIds', () => {
  it('asks only for broken links, in chunks, without repeats', async () => {
    const calls: [string, unknown[]][] = [];
    (supabase.from as jest.Mock)
      .mockReturnValueOnce(query({ data: [{ item_id: 'i1' }], error: null }, calls))
      .mockReturnValueOnce(query({ data: [{ item_id: 'i150' }], error: null }, calls));
    const ids = Array.from({ length: 150 }, (_, n) => `i${n + 1}`);

    const broken = await LinkHealthService.getBrokenItemIds([...ids, 'i1']);

    expect([...broken]).toEqual(['i1', 'i150']);
    expect(supabase.from).toHaveBeenCalledWith('item_link_checks');
    expect(calls.filter(([m]) => m === 'eq')).toEqual([['eq', ['status', 'broken']], ['eq', ['status', 'broken']]]);
    expect(calls.filter(([m]) => m === 'in').map(([, args]) => (args[1] as string[]).length)).toEqual([100, 50]);
  });

  it('shows no warnings when the lookup fails', async () => {
    (supabase.from as jest.Mock).mockReturnValueOnce(query({ data: null, error: new Error('offline') }));
    expect((await LinkHealthService.getBrokenItemIds(['i1'])).size).toBe(0);
  });
});
