# `src/screens/SetNewPasswordScreen.tsx`

## 1. Overview & Role
The last step of a forgotten-password reset. `RootNavigator` shows this screen, alone in `RecoveryNavigator`, while `useAuth().isRecoveringPassword` is true. That happens after the user taps the reset link in the email (it opens the app) or enters the email's code on `ResetPasswordScreen`.

## 2. Behaviour
- The user types the new password twice. `newPasswordError` requires at least 6 characters (Supabase's minimum, as on `CreateProfile`) and matching fields.
- **Save Password** calls `useAuth().setNewPassword`, which saves the password and loads the profile. `RootNavigator` then shows the app tabs, with the user signed in.
- If saving fails (e.g. the new password matches the old one), the error is shown and the user can try again on the same screen.
- **Cancel**, or the Android back button, asks for confirmation and then calls `cancelPasswordRecovery`. That signs the recovery session out and returns to Login, leaving the password unchanged.

## 3. Exports
- `SetNewPasswordScreen`: the screen.
- `newPasswordError(password, confirm)`: error message or `null`. Tested in `SetNewPasswordScreen.test.ts`.
- `MIN_PASSWORD_LENGTH`: 6.
