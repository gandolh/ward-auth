import { useCallback, useRef, useState, type FormEvent, type RefObject } from "react";

export interface SignInFormOptions {
  /** A sign-in is running (`useLogin().pending`): a submit meanwhile does nothing. */
  pending: boolean;
  /** Sends the trimmed name and the password; true when signed in (`useLogin().login`). Without it nothing is sent. */
  login?: (username: string, password: string) => Promise<boolean>;
  /** Runs after `login` answers true, for instance to clear a Ward error (`useWardSignIn().reset`). */
  onSignedIn?: () => void;
}

/**
 * The sign-in form's state and its submit. It renders nothing: the app keeps
 * its own markup, puts `usernameRef` and `passwordRef` on its two inputs and
 * shows its own hint for the field `missing` names.
 */
export interface SignInForm {
  username: string;
  password: string;
  /** Also clears `missing` when it is `"username"`. */
  setUsername(value: string): void;
  /** Also clears `missing` when it is `"password"`. */
  setPassword(value: string): void;
  /** The first empty field at the last submit, or `null`. */
  missing: "username" | "password" | null;
  usernameRef: RefObject<HTMLInputElement | null>;
  passwordRef: RefObject<HTMLInputElement | null>;
  /**
   * The form's `onSubmit`. It trims the name, then marks and focuses the
   * first empty field and stops there. Otherwise it calls `login`; after a
   * refusal it clears the password and focuses its field, and after a
   * sign-in it calls `onSignedIn`.
   */
  submit(event: FormEvent): void;
}

type Missing = SignInForm["missing"];

/**
 * The library is typed without the DOM, where React's `HTMLInputElement` is
 * an empty interface; in an app it is the browser's input, which has `focus()`.
 */
function focus(ref: RefObject<HTMLInputElement | null>): void {
  (ref.current as { focus(): void } | null)?.focus();
}

/** The sign-in form's state and its submit (1.3.0). See `SignInForm`. */
export function useSignInForm({ pending, login, onSignedIn }: SignInFormOptions): SignInForm {
  const [username, setUsernameState] = useState("");
  const [password, setPasswordState] = useState("");
  const [missing, setMissing] = useState<Missing>(null);
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);

  const setUsername = useCallback((value: string) => {
    setUsernameState(value);
    setMissing((current) => (current === "username" ? null : current));
  }, []);

  const setPassword = useCallback((value: string) => {
    setPasswordState(value);
    setMissing((current) => (current === "password" ? null : current));
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const name = username.trim();
    const empty: Missing = name === "" ? "username" : password === "" ? "password" : null;
    setMissing(empty);
    if (empty !== null) {
      focus(empty === "username" ? usernameRef : passwordRef);
      return;
    }
    if (login === undefined) return;
    void login(name, password).then((signedIn) => {
      if (signedIn) {
        onSignedIn?.();
        return;
      }
      setPasswordState("");
      focus(passwordRef);
    });
  };

  return { username, password, setUsername, setPassword, missing, usernameRef, passwordRef, submit };
}
