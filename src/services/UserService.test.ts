import { normalizeUsername, usernameFormatError, UserService } from './UserService';

jest.mock('../api/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn() },
}));

import { supabase } from '../api/supabase';

describe('username rules', () => {
  test('normalizes what the user typed', () => {
    expect(normalizeUsername('  @Jane_Doe ')).toBe('jane_doe');
  });

  test('accepts valid handles and rejects bad ones', () => {
    expect(usernameFormatError('jane.doe_99')).toBeNull();
    expect(usernameFormatError('jo')).not.toBeNull(); // too short
    expect(usernameFormatError('jane doe')).not.toBeNull(); // space
    expect(usernameFormatError('jane@doe')).not.toBeNull(); // '@' would clash with emails
    expect(usernameFormatError('a'.repeat(31))).not.toBeNull(); // too long
  });

  test('updateUsername turns a unique-violation into a friendly message', async () => {
    const eq = jest.fn().mockResolvedValue({ error: { code: '23505', message: 'duplicate key' } });
    const update = jest.fn(() => ({ eq }));
    (supabase.from as jest.Mock).mockReturnValue({ update });

    await expect(UserService.updateUsername('uid-1', 'taken_name')).rejects.toThrow(
      'That username is already taken.',
    );
    // Usernames live in display_name; there is no separate username column.
    expect(update).toHaveBeenCalledWith({ display_name: 'taken_name' });
  });
});
