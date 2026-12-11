# `src/hooks/useAuth.ts`

## 1. Overview & Role
This file provides authentication state management for the entire application. It uses React's Context API to expose the current authenticated user, the Supabase session, a loading state, and a logout method to any component in the app. The `useAuth` hook is the primary way components check if a user is logged in.

## 2. Imports & Dependencies
- `React`, `createContext`, `useContext`, `useEffect`, `useState`, `ReactNode`: Core React tools to create and manage the context and state.
- `Session`: Type definition from `@supabase/supabase-js` representing the active user session.
- `supabase`: The configured database client from `../api/supabase`, used to check the session and listen to auth changes.
- `User`: TypeScript model from `../types/models` representing the user object.
- `UserService`, `createDefaultUser`: Service and helper from `../services/UserService` used to fetch or create a user's profile in the database.
- `CrashLogger`: Utility from `../services/LoggingService` for error reporting.

## 3. Data Structures / Interfaces
### `AuthContextType`
Defines the shape of the data provided by the AuthContext.
- `user`: `User | null` - The detailed profile of the currently logged-in user.
- `session`: `Session | null` - The raw Supabase session data containing access tokens.
- `loading`: `boolean` - Indicates if the auth state or user profile is currently being loaded.
- `logout`: `() => Promise<void>` - Function to sign the user out.
- `isRecoveringPassword`: `boolean` - True from an accepted reset link or code until the new password is saved.
- `verifyRecoveryCode`: `(email, code) => Promise<void>` - Checks a reset code and starts a recovery session.
- `setNewPassword`: `(password) => Promise<void>` - Saves the new password, ends recovery and loads the profile (signs the user in).
- `cancelPasswordRecovery`: `() => Promise<void>` - Ends recovery and signs the recovery session out on this device.

## 4. Deep-Dive: Methods & Functions

### `AuthProvider` Component
- **Signature**: `export const AuthProvider = ({ children }: { children: ReactNode })`
- **Purpose**: Wraps the application to provide auth context to all child components.
- **Step-by-Step Logic**:
  1. Initializes `user`, `session`, and `loading` states using `useState`.
  2. Runs a `useEffect` on mount to fetch the initial session using `supabase.auth.getSession()`.
  3. If an initial session exists, it calls `loadProfile`. If not, it sets `loading` to `false`.
  4. Sets up a listener using `supabase.auth.onAuthStateChange` to detect logins/logouts.
  5. If the session changes to valid, it calls `loadProfile`. If the session becomes null (logout), it clears the `user` state and stops loading.
  6. Returns `unsubscribe` from the effect to clean up the listener when the component unmounts.
  7. Renders the `AuthContext.Provider` with the context value.
- **Error Handling**: `useEffect` runs asynchronously, but inner functions handle their own errors (see `loadProfile`).
- **Modification Guide**: To expose an additional piece of state (e.g., `isGuestMode`), you would add it to `AuthContextType`, initialize it with a `useState` inside `AuthProvider`, and pass it down in the `value` prop.

### `loadProfile`
- **Signature**: `const loadProfile = async (uid: string, email: string)`
- **Purpose**: Fetches the user profile from the database based on the Supabase ID. Creates a new profile if one doesn't exist.
- **Step-by-Step Logic**:
  1. Sets `loading` to `true`.
  2. Calls `UserService.getUserProfile(uid)` to fetch the user from the database.
  3. If no profile is returned, calls `createDefaultUser(uid, email)` and then `UserService.createUserProfile(profile)` to save it to the DB.
  4. Updates the local `user` state with the resulting profile.
  5. In a `finally` block, sets `loading` to `false`.
- **Error Handling**: Uses a `try...catch` block. On failure, logs the error using `CrashLogger.error` and sets `user` to `null`.
- **Modification Guide**: If you want to load additional related data (like a list of user settings) during login, you can fetch it here before setting `loading` back to `false`.

### `logout`
- **Signature**: `const logout = async () => Promise<void>`
- **Purpose**: Signs the user out of the application.
- **Step-by-Step Logic**:
  1. Awaits the resolution of `supabase.auth.signOut()`.
- **Error Handling**: Does not catch errors internally. If the sign out fails, the error will bubble up to the caller.
- **Modification Guide**: To clear local cache or storage upon logout, add those clear functions here before or after the Supabase sign out call.

### Password recovery (reset links, `verifyRecoveryCode`, `setNewPassword`, `cancelPasswordRecovery`)
- **Purpose**: Lets the user reset a forgotten password in the app without the recovery session acting like a normal sign-in.
- **Why it's here**: Both ways into a reset create a real Supabase session: opening the email's link (`setSession` with the link's tokens, which emits `SIGNED_IN`) and entering its code (`verifyOtp`, which emits `PASSWORD_RECOVERY`). Without special handling the listener would load the profile and `RootNavigator` would show the app tabs before the user had chosen a new password.
- **Reset links**: On mount the provider reads `Linking.getInitialURL()` (the app was launched by the link) and listens for `Linking` `url` events (the app was already running). `parseResetLink` (`src/services/PasswordResetLink.ts`) decides whether a URL is a reset link. Each URL is handled once. An error link (expired or already used) shows an alert.
- **Step-by-Step Logic**:
  1. `beginRecovery` sets `recoveringRef` **before** creating the session, because Supabase emits its auth event from inside that call. It sets `isRecoveringPassword` only after the call succeeds, so a rejected code never flashes the new-password screen. On failure the ref is cleared.
  2. While `recoveringRef` is set, the auth listener (and the initial `getSession`) store the session but skip `loadProfile`. This covers `SIGNED_IN`, `PASSWORD_RECOVERY`, `USER_UPDATED` and token refreshes.
  3. `RootNavigator` shows `SetNewPasswordScreen` while `isRecoveringPassword` is true.
  4. `setNewPassword` calls `AuthService.updatePassword`; on success it clears recovery and loads the profile, which signs the user in. On failure recovery stays on so the user can try another password.
  5. `cancelPasswordRecovery` signs out with `scope: 'local'` (no network needed) and clears recovery. A `SIGNED_OUT` event also clears it.
- **Note**: If the app is killed mid-recovery, the persisted session is restored as a normal sign-in on the next launch.

### `useAuth`
- **Signature**: `export const useAuth = () => AuthContextType`
- **Purpose**: Custom hook that makes it easy to consume the AuthContext.
- **Step-by-Step Logic**:
  1. Calls `useContext(AuthContext)`.
  2. If the context is undefined, throws an error warning that it must be used within an `AuthProvider`.
  3. Returns the context value.
- **Error Handling**: Throws a runtime error if used outside of `AuthProvider` to prevent silent failures.
- **Modification Guide**: No need to modify this unless you rename the context.

## 5. Code Examples
```tsx
import { useAuth } from '../hooks/useAuth';

const ProfileScreen = () => {
  const { user, logout, loading } = useAuth();

  if (loading) return <Text>Loading...</Text>;
  
  return (
    <View>
      <Text>Welcome, {user?.name}</Text>
      <Button title="Sign Out" onPress={logout} />
    </View>
  );
};
```

## 6. Data Flow Diagram
```mermaid
flowchart TD
    A[Component] -->|calls| B(useAuth Hook)
    B -->|reads| C{AuthContext}
    C -->|provides| D[user, session, loading, logout]
    E[AuthProvider] -->|listens to| F[Supabase Auth]
    E -->|fetches| G[UserService.loadProfile]
    G --> C
```
