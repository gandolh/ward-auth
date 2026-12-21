import type { AuthError } from "./client.js";

/**
 * The words a person reads for each error code, on the sign-in page and in
 * account settings: one set for every app, with the app's own name in it.
 * Each function stands alone, so an app can destructure the set and export
 * the functions under their own names.
 */
export interface AuthMessages {
  /** How long to wait: "1 second", "59 seconds", then "2 minutes" from 90 seconds on. */
  waitText(seconds: number): string;
  /** A refused password sign-in (`useLogin().error`). */
  loginMessage(error: AuthError): string;
  /** A refused "Sign in with Ward" (`useWardSignIn().error`), `cancelled` included. */
  wardSignInMessage(error: AuthError): string;
  /** Why a signed-out session ended (`session.reason`), or `null` when there is nothing to say. */
  sessionReasonMessage(reason: string | undefined): string | null;
  /** A refused settings action: a rename, a password change, linking or unlinking Ward. */
  accountMessage(error: AuthError): string;
}

/**
 * The shared sign-in words for the app called `appName` (1.3.0). A code a
 * function does not list gets that function's own fallback, so a code a
 * later version adds still reads as something.
 */
export function authMessages(appName: string): AuthMessages {
  const unreachable = `${appName} can't be reached. Check your connection and try again.`;

  function waitText(seconds: number): string {
    if (seconds < 90) {
      const whole = Math.max(1, Math.ceil(seconds));
      return `${whole} ${whole === 1 ? "second" : "seconds"}`;
    }
    return `${Math.ceil(seconds / 60)} minutes`;
  }

  function tooManyTries(error: AuthError): string {
    return error.retryAfterSeconds === undefined
      ? "Too many tries. Wait a few minutes, then try again."
      : `Too many tries. Wait ${waitText(error.retryAfterSeconds)}, then try again.`;
  }

  function loginMessage(error: AuthError): string {
    switch (error.code) {
      case "invalid_credentials":
        return "Wrong username or password.";
      case "too_many_attempts":
        return tooManyTries(error);
      case "cross_site":
        return `Open ${appName} from its own address to sign in.`;
      case "network":
        return unreachable;
      default:
        return "Couldn't sign in. Try again.";
    }
  }

  function wardSignInMessage(error: AuthError): string {
    switch (error.code) {
      case "access_denied":
        return `Ward didn't let you in to ${appName}. Sign in with your password, or ask the owner to allow ${appName} for your account in Ward.`;
      case "cancelled":
        return "Sign-in cancelled.";
      case "ward_unavailable":
        return "Ward isn't answering. Sign in with your password instead.";
      case "ward_misconfigured":
        return "Sign in with Ward isn't set up right on this server. Sign in with your password.";
      case "invalid_callback":
        return "That Ward sign-in expired. Try again.";
      case "network":
        return unreachable;
      default:
        return "Couldn't sign in with Ward. Try again, or sign in with your password.";
    }
  }

  function sessionReasonMessage(reason: string | undefined): string | null {
    switch (reason) {
      case "ward_unavailable":
        return "Ward is unreachable right now, so your Ward sign-in has paused. Sign in with your password.";
      case "ward_session_ended":
        return "Your Ward session ended. Sign in again.";
      case "ward_misconfigured":
        return "Sign in with Ward isn't set up right on this server. Sign in with your password.";
      default:
        return null;
    }
  }

  function accountMessage(error: AuthError): string {
    switch (error.code) {
      case "invalid_credentials":
        return "That isn't your current password.";
      case "username_taken":
        return "That username is taken, or looks too much like one that is. Pick another.";
      case "invalid_username":
        return "Use 1 to 256 characters for a username.";
      case "invalid_request":
        return "Enter your current password.";
      case "password_too_short":
        return "Use at least 8 characters.";
      case "password_too_long":
        return "That password is too long. Use at most 1,024 characters.";
      case "too_many_attempts":
        return tooManyTries(error);
      case "already_linked":
        return "A Ward account is already linked.";
      case "ward_account_in_use":
        return `That Ward account is linked to another ${appName} user.`;
      case "ward_account_mismatch":
        return "That was a different Ward account. Use the one you linked.";
      case "access_denied":
        return `Ward didn't let you in to ${appName}. Allow ${appName} for your account in Ward, then try again.`;
      case "cancelled":
        return "Sign-in cancelled.";
      case "invalid_callback":
        return "That Ward sign-in expired. Try again.";
      case "ward_unavailable":
        return "Ward isn't answering right now. Try again later.";
      case "ward_misconfigured":
        return "Ward isn't set up right on this server. Check the WARD_OIDC settings.";
      case "no_local_password":
        return `Set your ${appName} password first (Change password), so you can still sign in without Ward.`;
      case "not_linked":
        return "No Ward account is linked.";
      case "reauthentication_required":
        return "Confirm it's you with Ward first, then set the password.";
      case "unauthorized":
        return "Your session ended. Sign in again.";
      case "network":
        return unreachable;
      default:
        return "That didn't work. Try again.";
    }
  }

  return { waitText, loginMessage, wardSignInMessage, sessionReasonMessage, accountMessage };
}
