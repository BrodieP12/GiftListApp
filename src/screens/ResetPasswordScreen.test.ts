import { newPasswordError } from './ResetPasswordScreen';

jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

describe('newPasswordError', () => {
  test('accepts a matching password of the minimum length', () => {
    expect(newPasswordError('abcdef', 'abcdef')).toBeNull();
  });

  test('rejects empty, short and mismatched passwords before the code is used', () => {
    expect(newPasswordError('', '')).not.toBeNull();
    expect(newPasswordError('abc', 'abc')).toMatch(/at least 6/);
    expect(newPasswordError('abcdef', 'abcdeg')).toBe('Passwords do not match.');
  });
});
