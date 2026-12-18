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

describe('RetailerService.findProductListing', () => {
  it('turns the daily search limit into a SearchLimitError', async () => {
    const { SearchLimitError } = jest.requireActual('./SearchAllowanceService');
    mockInvoke.mockResolvedValue({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: { status: 429, json: async () => ({ error: "You've used today's online searches.", limited: true }) } },
    });
    const found = RetailerService.findProductListing('Bike');
    await expect(found).rejects.toBeInstanceOf(SearchLimitError);
    await expect(found).rejects.toThrow("You've used today's online searches.");
  });

  it('keeps other failures as plain errors', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'boom', context: { status: 500, json: async () => ({}) } } });
    await expect(RetailerService.findProductListing('Bike')).rejects.toThrow('boom');
  });
});
