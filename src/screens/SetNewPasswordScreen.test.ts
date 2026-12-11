import { newPasswordError } from './SetNewPasswordScreen';

jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: null }));

describe('newPasswordError', () => {
  test('accepts a matching password of the minimum length', () => {
    expect(newPasswordError('abcdef', 'abcdef')).toBeNull();
  });

  test('rejects empty, short and mismatched passwords', () => {
    expect(newPasswordError('', '')).not.toBeNull();
    expect(newPasswordError('abc', 'abc')).toMatch(/at least 6/);
    expect(newPasswordError('abcdef', 'abcdeg')).toBe('Passwords do not match.');
  });
});
