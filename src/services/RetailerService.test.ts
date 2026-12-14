import { RetailerService } from './RetailerService';

jest.mock('../api/supabase', () => ({ supabase: { functions: { invoke: jest.fn() } } }));
jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));

import { supabase } from '../api/supabase';

const mockInvoke = supabase.functions.invoke as jest.Mock;
const details = { name: 'Blanket | SALE', description: 'Free shipping! Soft.' };

describe('RetailerService.refineItemDetails', () => {
  it('sends the details and link, and returns the refined text', async () => {
    mockInvoke.mockResolvedValue({ data: { name: 'Blanket', description: 'Soft.' }, error: null });
    await expect(RetailerService.refineItemDetails(details, 'https://shop.example/b'))
      .resolves.toEqual({ name: 'Blanket', description: 'Soft.' });
    expect(mockInvoke).toHaveBeenCalledWith('refine-item-details', {
      body: { ...details, url: 'https://shop.example/b' },
    });
  });

  it("throws the function's own message when it has one", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: { context: { json: async () => ({ error: 'Refine is not available right now.' }) } },
    });
    await expect(RetailerService.refineItemDetails(details)).rejects.toThrow('Refine is not available right now.');
  });

  it('throws a general message otherwise', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { context: { json: async () => { throw new Error('html'); } } } });
    await expect(RetailerService.refineItemDetails(details)).rejects.toThrow('Could not refine these details');

    mockInvoke.mockResolvedValue({ data: { nope: true }, error: null });
    await expect(RetailerService.refineItemDetails(details)).rejects.toThrow('Could not refine these details');
  });
});
