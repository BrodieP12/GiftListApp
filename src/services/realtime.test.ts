import { subscribeWithRefetch } from './realtime';

const mockOn = jest.fn();
const mockSubscribe = jest.fn();
const mockChannel = { on: mockOn, subscribe: mockSubscribe };
jest.mock('../api/supabase', () => ({
  supabase: {
    channel: jest.fn(() => mockChannel),
    removeChannel: jest.fn(),
  },
}));

import { supabase } from '../api/supabase';

beforeEach(() => {
  jest.clearAllMocks();
  mockOn.mockReturnValue(mockChannel);
});

test('loads at once, reloads on each watched change, and cleans up', () => {
  const refetch = jest.fn();
  const unsubscribe = subscribeWithRefetch(
    'items:list:1',
    [{ table: 'items', filter: 'list_id=eq.1' }, { table: 'claims', event: 'DELETE' }],
    refetch
  );

  expect(refetch).toHaveBeenCalledTimes(1);
  expect((supabase.channel as jest.Mock).mock.calls[0][0]).toMatch(/^items:list:1:\d+$/);
  expect(mockOn).toHaveBeenCalledWith(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'items', filter: 'list_id=eq.1' },
    expect.any(Function)
  );
  expect(mockOn).toHaveBeenCalledWith(
    'postgres_changes',
    { event: 'DELETE', schema: 'public', table: 'claims', filter: undefined },
    expect.any(Function)
  );
  expect(mockSubscribe).toHaveBeenCalledTimes(1);

  mockOn.mock.calls[0][2]();
  expect(refetch).toHaveBeenCalledTimes(2);

  unsubscribe();
  expect(supabase.removeChannel).toHaveBeenCalledWith(mockChannel);
});
