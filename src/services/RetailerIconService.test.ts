jest.mock('../api/supabase', () => ({ supabase: { functions: { invoke: jest.fn() } } }));

import { supabase } from '../api/supabase';
import { RetailerIconService } from './RetailerIconService';

const invoke = supabase.functions.invoke as jest.Mock;

describe('RetailerIconService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    RetailerIconService.reset();
  });
  afterEach(() => jest.useRealTimers());

  it('asks for icons requested together in one call, once each', async () => {
    invoke.mockResolvedValue({
      data: { icons: { 'walmart.com': 'https://x.supabase.co/icon.png?v=1', 'nope.com': null, 'bad.com': 'http://insecure/icon.png' } },
      error: null,
    });
    const listener = jest.fn();
    const unsubscribe = RetailerIconService.subscribe(listener);
    RetailerIconService.request('walmart.com');
    RetailerIconService.request('walmart.com');
    RetailerIconService.request('nope.com');
    RetailerIconService.request('bad.com');
    RetailerIconService.request(null);
    await jest.runAllTimersAsync();

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('retailer-icons', { body: { domains: ['walmart.com', 'nope.com', 'bad.com'] } });
    expect(RetailerIconService.peek('walmart.com')).toBe('https://x.supabase.co/icon.png?v=1');
    expect(RetailerIconService.peek('nope.com')).toBeNull();
    expect(RetailerIconService.peek('bad.com')).toBeNull();
    expect(listener).toHaveBeenCalled();

    RetailerIconService.request('walmart.com');
    await jest.runAllTimersAsync();
    expect(invoke).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('leaves icons unknown when the call fails, so a later screen asks again', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'down' } });
    RetailerIconService.request('walmart.com');
    await jest.runAllTimersAsync();
    expect(RetailerIconService.peek('walmart.com')).toBeUndefined();

    RetailerIconService.request('walmart.com');
    await jest.runAllTimersAsync();
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
