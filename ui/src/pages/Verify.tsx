import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Notice } from "../components/Notice.js";
import { Threshold } from "../components/Threshold.js";
import { footLink } from "../components/looks.js";
import { WardApiError, verifyEmail, type WardErrorCode } from "../lib/api.js";
import { onceByKey } from "../lib/once.js";

type Outcome = "verified" | WardErrorCode;

const spend = onceByKey(async (token: string): Promise<Outcome> =>
  verifyEmail(token).then(
    (): Outcome => "verified",
    (error: unknown): Outcome => (error instanceof WardApiError ? error.code : "unexpected"),
  ),
);

export function Verify(): React.JSX.Element {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [fetched, setFetched] = useState<Outcome | undefined>();

  useEffect(() => {
    if (token === "") return;
    let live = true;
    void spend(token).then((result) => {
      if (live) setFetched(result);
    });
    return () => {
      live = false;
    };
  }, [token]);

  const outcome: Outcome | undefined = token === "" ? "invalid_request" : fetched;

  if (outcome === undefined) {
    return <Threshold heading="Checking your link" lede="One moment."></Threshold>;
  }

  if (outcome === "verified") {
    return (
      <Threshold
        heading="Email confirmed"
        lede="That's your address confirmed. Nothing else to do here — sign in and carry on."
        footer={
          <Link className={footLink} to="/login">
            Sign in
          </Link>
        }
      />
    );
  }

  if (outcome === "expired_token") {
    return (
      <Threshold
        heading="The link expired"
        lede="Confirmation links last 24 hours and this one is past that. Your account still works exactly as before — confirming an address doesn't unlock anything, so nothing is waiting on it."
        footer={
          <Link className={footLink} to="/login">
            Sign in
          </Link>
        }
      >
        <Notice tone="info">
          Ward can't send a replacement link yet. If you want the address on your account, ask whoever runs the estate
          to set it.
        </Notice>
      </Threshold>
    );
  }

  if (outcome === "unreachable") {
    return (
      <Threshold
        heading="Ward isn't answering"
        lede="The link is probably fine. Reload this page in a moment to try again."
      ></Threshold>
    );
  }

  return (
    <Threshold
      heading="That link doesn't work"
      lede="Most likely it's already been used, in which case your address is confirmed and there's nothing left to do. Otherwise check it was copied in full — they're long."
      footer={
        <Link className={footLink} to="/login">
          Sign in
        </Link>
      }
    >
      <Notice tone="info">Either way your account works. Confirming an address doesn't unlock anything.</Notice>
    </Threshold>
  );
}
