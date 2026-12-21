/**
 * `ward-auth-react.js` — the browser bundle: unstyled hooks over a small
 * client. React is a peer dependency and is never bundled; nothing here
 * imports the server bundle or any `node:` module.
 */

export {
  configureAuth,
  createAuthClient,
  getAuthClient,
  type ActionResult,
  type AuthClient,
  type AuthClientOptions,
  type AuthError,
  type AuthErrorCode,
  type SessionInfo,
  type SessionState,
  type SessionUser,
  type WardResult,
  type WardStatus,
} from "./client.js";
export {
  useChangePassword,
  useLogin,
  useLogout,
  useRegister,
  useRenameUser,
  useSession,
  useSetLocalPassword,
  useWardLink,
  useWardResult,
  useWardSignIn,
  useWardSignOut,
  useWardUnlink,
  type HookOptions,
} from "./hooks.js";
export { authMessages, type AuthMessages } from "./messages.js";
export { useSignInForm, type SignInForm, type SignInFormOptions } from "./sign-in-form.js";
