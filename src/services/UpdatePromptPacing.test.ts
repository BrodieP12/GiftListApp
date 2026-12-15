import AsyncStorage from '@react-native-async-storage/async-storage';
import { UpdatePromptPacing, UPDATE_PROMPT_INTERVAL_MS } from './UpdatePromptPacing';

jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

beforeEach(() => AsyncStorage.clear());

it('allows the first prompt, then waits the interval before the next', async () => {
  const t0 = 1_700_000_000_000;
  expect(await UpdatePromptPacing.mayPrompt(t0)).toBe(true);
  await UpdatePromptPacing.markPrompted(t0);
  expect(await UpdatePromptPacing.mayPrompt(t0 + 60_000)).toBe(false);
  expect(await UpdatePromptPacing.mayPrompt(t0 + UPDATE_PROMPT_INTERVAL_MS)).toBe(true);
});
