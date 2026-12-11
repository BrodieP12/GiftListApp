# `src/screens/ResetPasswordScreen.tsx` ("Forgot password")

## 1. Overview & Role
Starts a forgotten-password reset. Reached from `LoginScreen`'s "Forgot password?" link (route `ResetPassword`, optional `{ email }` param that pre-fills the form). The new password itself is chosen on `SetNewPasswordScreen`.

## 2. Flow
1. **Request step**: the user enters their email. `AuthService.sendPasswordReset` asks Supabase to email a reset link that comes back to `giftlistapp://reset-password`.
2. **Sent step**: "Check your email". The text says "If an account exists for …" because Supabase doesn't reveal whether the account exists.
3. Tapping the link on the phone opens the app. `useAuth` handles the link and `RootNavigator` switches to `SetNewPasswordScreen`. This works whether the app was closed or already open.
4. **Fallback code**: someone reading the email on a computer taps "Reading the email on another device? Enter its code" and types the code from the email. `useAuth().verifyRecoveryCode` then leads to the same `SetNewPasswordScreen`.
5. "Resend email" is disabled for 60 seconds after each send (Supabase's per-email limit). "Use a different email" returns to step 1.

## 3. Setup outside the app (Supabase dashboard)
- Authentication → URL Configuration → Redirect URLs: add `giftlistapp://reset-password`.
- Authentication → Emails → Reset Password: paste `supabase/templates/recovery.html` (link button plus fallback code).
- The `giftlistapp` scheme is registered in `app.json`. It's native config, so it takes a new app build, not an over-the-air update.

## 4. Data Flow Diagram
```mermaid
graph TD
    L[LoginScreen: Forgot password?] --> A[Request step]
    A -->|AuthService.sendPasswordReset| E[Email with link + code]
    E -->|tap link on phone| O[App opens: useAuth handles giftlistapp://reset-password]
    E -->|type code| C[useAuth.verifyRecoveryCode]
    O --> S[SetNewPasswordScreen]
    C --> S
```
