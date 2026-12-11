# `src/screens/ResetPasswordScreen.tsx`

## 1. Overview & Role
Lets a signed-out user reset a forgotten password. Reached from `LoginScreen`'s "Forgot password?" link (route `ResetPassword`, optional `{ email }` param that pre-fills the form).

The flow uses a **code** typed into the app, not a link, because the app has no deep-link handling. The Supabase "Reset Password" email template must therefore include `{{ .Token }}`. The template is kept in `supabase/templates/recovery.html` and has to be pasted into the dashboard (Authentication → Emails → Reset Password) by hand.

## 2. Flow
1. **Request step**: the user enters their email. `AuthService.sendPasswordReset` asks Supabase to email a code. The next step says "If an account exists for …" because Supabase doesn't reveal whether the account exists.
2. **Reset step**: the user enters the code, a new password and a confirmation.
   - `newPasswordError` checks the passwords first (at least 6 characters, matching), so a typo never uses up the single-use code.
   - `useAuth().verifyRecoveryCode(email, code)` checks the code and starts a recovery session. `RootNavigator` keeps this screen showing.
   - `useAuth().setNewPassword(password)` saves the password and loads the profile. `RootNavigator` then swaps to the app tabs; the screen doesn't navigate itself.
3. If the code was accepted but saving failed (e.g. the new password matches the old one), the code field is hidden and the user only retries the password.
4. "Resend code" is disabled for 60 seconds after each send (Supabase's per-email limit). "Use a different email" returns to step 1.

## 3. Leaving mid-flow
A `beforeRemove` listener calls `cancelPasswordRecovery()` if the user backs out after the code was accepted but before the password was saved, so a half-finished recovery session is not left signed in.

## 4. Exports
- `ResetPasswordScreen`: the screen component.
- `newPasswordError(password, confirm)`: returns an error message or `null`. Tested in `ResetPasswordScreen.test.ts`.
- `MIN_PASSWORD_LENGTH`: 6, matching Supabase Auth and `CreateProfile`.

## 5. Data Flow Diagram
```mermaid
graph TD
    L[LoginScreen: Forgot password?] --> A[Request step]
    A -->|AuthService.sendPasswordReset| E[Email with code]
    E --> B[Reset step: code + new password]
    B -->|useAuth.verifyRecoveryCode| R[Recovery session, still on auth stack]
    R -->|useAuth.setNewPassword| S[Signed in: AppTabs]
    R -->|back out| C[useAuth.cancelPasswordRecovery: signed out]
```
