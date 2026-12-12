# Documentation: src/services/AuthService.ts

## 1. Overview & Role
The `AuthService` acts as the bridge between the app and Supabase's authentication system. It provides all functions required for users to log in, register, log out, and manage their passwords.

## 2. Imports & Dependencies
- `supabase` from `../api/supabase`: Provides the initialized connection to Supabase to execute auth commands.
- `CrashLogger` from `./LoggingService`: Used to silently report any background failures (like logout errors) without crashing the app.

## 3. Data Structures / Interfaces
No specific interfaces are defined here, but the functions return basic primitives or simple objects.

## 4. Deep-Dive: Methods & Functions

### `login(email, password)`
- **Signature**: `async login(email: string, password: string): Promise<void>`
- **Purpose**: Authenticates an existing user.
- **Step-by-Step Logic**:
  1. Calls `supabase.auth.signInWithPassword`.
  2. Modifies the email on the fly: `email.trim().toLowerCase()` ensures that " User@Email.com " is treated as "user@email.com".
  3. Checks for an `error` returned by Supabase.
  4. If an error exists, it throws a new Error by passing the message through a helper function `mapAuthError`.
- **Error Handling**: Throws an error to be caught by the UI (so it can show an alert).
- **Modification Guide**: To add magic link logins, you would create a new method calling `supabase.auth.signInWithOtp({ email })`.

### `register(email, password)`
- **Signature**: `async register(email: string, password: string): Promise<{ id: string; email: string }>`
- **Purpose**: Creates a new user account.
- **Step-by-Step Logic**:
  1. Calls `supabase.auth.signUp`, again cleaning the email with `.trim().toLowerCase()`.
  2. Checks for `error`. If it exists, throws mapped error.
  3. Validates that `data.user` exists. If not, throws a specific failure message.
  4. Returns the new user's ID and email.
- **Modification Guide**: To save the user's first name during signup, add a `metadata` payload to the options in `signUp()`.

### `logout()`
- **Signature**: `async logout(): Promise<void>`
- **Purpose**: Signs the user out locally and destroys the active session on the server.
- **Step-by-Step Logic**:
  1. Wraps the call in a `try...catch` block.
  2. Calls `supabase.auth.signOut()`.
- **Error Handling**: If `signOut` fails (e.g., no internet), it does *not* throw to the user. Instead, it logs the error silently via `CrashLogger.error`.

### `sendPasswordReset(email)`
- **Signature**: `async sendPasswordReset(email: string): Promise<void>`
- **Purpose**: Emails a password-reset **link** that opens the app (`ResetPasswordScreen`).
- **Step-by-Step Logic**: Cleans the email string and calls `supabase.auth.resetPasswordForEmail` with `redirectTo: PASSWORD_RESET_REDIRECT_URL` (`giftlistapp://reset-password`). Errors go through `mapAuthError` (e.g. the once-a-minute resend limit).
- **Important (Supabase dashboard, not deployed by CI)**:
  - `giftlistapp://reset-password` must be in Authentication → URL Configuration → Redirect URLs. Otherwise Supabase sends the user to the Site URL instead of the app.
  - Supabase's default reset email already works: its link comes back into the app. `supabase/templates/recovery.html` is an optional nicer version, which can only be pasted in (Authentication → Emails → Reset Password) on the Pro plan or with custom SMTP.
- **Note**: Supabase reports success whether or not the email has an account, so the UI never says the account exists.

### `startRecoveryFromLink(accessToken, refreshToken)`
- **Purpose**: Starts the recovery session from the tokens in an opened reset link (`supabase.auth.setSession`). `useAuth` calls it when the app is opened by the link, and stops the recovery session counting as a normal sign-in.

### `updatePassword(password)`
- **Signature**: `async updatePassword(password: string): Promise<void>`
- **Purpose**: Sets a new password with `supabase.auth.updateUser`. During recovery, call it through `useAuth().setNewPassword`.

### `isEmailInUse(email)`
- **Signature**: `async isEmailInUse(email: string): Promise<boolean>`
- **Purpose**: Checks if an email is already registered, usually during a multi-step signup process.
- **Step-by-Step Logic**:
  1. Queries the `profiles` table looking for a match on the cleaned email.
  2. Uses `.maybeSingle()` which returns 0 or 1 row without throwing an error if 0 are found.
  3. Returns `true` if `data !== null`.

### `mapAuthError(error, context?)`
- **Signature**: `export function mapAuthError(error: { message?, status?, code?, name? } | string, context?: 'email'): string`
- **Purpose**: Translates Supabase Auth errors into user-friendly messages.
- **Step-by-Step Logic**:
  1. Known messages (wrong password, rate limits, reused password, expired reset session…) get their own copy.
  2. No connection (`Network request failed`, or a retryable fetch error with no status): "Couldn't connect. Check your internet connection and try again."
  3. Server failures, meaning status 500 or higher, a message that is raw JSON, or a message over 200 characters: a plain "try again in a few minutes" message. With `context: 'email'` (used by `sendPasswordReset`) it says the email couldn't be sent. These are reported to `CrashLogger` with only the status and code. For a 5xx, supabase-js puts the whole HTTP response, headers and cookies included, in `message`, so it is never shown or logged.
  4. Anything else short is passed through unchanged.
- **Seen in practice**: when the custom SMTP provider rejects a reset email, `/auth/v1/recover` returns 500 `unexpected_failure`. The actual reason (e.g. an unverified sending domain) is only in the Supabase Auth logs.

## 5. Code Examples
```typescript
import { AuthService } from '../services/AuthService';

async function handleLoginButton() {
  try {
    await AuthService.login(emailInput, passwordInput);
    // Navigate to dashboard
  } catch (error) {
    alert(error.message); // Displays the mapped, user-friendly error
  }
}
```

## 6. Data Flow Diagram
```mermaid
flowchart TD
    A[UI Components] --> B(AuthService)
    B -->|signIn/signUp/signOut/reset| C[supabase.auth]
    B -.->|Logs errors| D[CrashLogger]
    C --> E[(Supabase Auth)]
```
