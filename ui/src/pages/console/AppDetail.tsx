import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { consoleApi, type AppView, type GrantView } from "../../console-api.js";
import { consoleHref } from "./nav.js";
import { useFocusAfterWrite } from "./focus-after-write.js";
import { formatWhen, plural } from "./format.js";
import { useConsole, useConsoleLoad, useWriter } from "./session.js";
import { OidcClientPanel } from "./OidcClient.js";
import { Alert, Empty, Panel, TableScroll, TextField, type Loadable } from "./ui.js";
import { Confirm } from "./ui/Confirm.js";
import * as look from "./looks.js";

export function AppDetailScreen({ slug }: { slug: string }): React.JSX.Element {
  const { basePath } = useConsole();
  const app = useConsoleLoad(`app:${slug}`, () => consoleApi.getApp(slug));
  const grants = useConsoleLoad(`app-grants:${slug}`, () => consoleApi.grantsForApp(slug));
  const { request: requestFocus, settle: settleFocus } = useFocusAfterWrite();

  useEffect(() => {
    if (app.result.state === "ready") settleFocus();
  }, [app.result, settleFocus]);

  return (
    <>
      <Link className={look.back} to={consoleHref(basePath, { kind: "apps" })}>
        Back to apps
      </Link>

      {app.result.state === "loading" ? <p className={look.lede}>Loading the app…</p> : null}

      {app.result.state === "failed" ? (
        <Alert tone="error" title="The app did not load" takeFocus>
          {app.result.message}
        </Alert>
      ) : null}

      {app.result.state === "ready" ? (
        <AppBody
          app={app.result.data.app}
          grantCount={app.result.data.grantCount}
          grants={grants.result}
          reloadGrants={grants.reload}
          basePath={basePath}
          reload={() => {
            app.reload();
            grants.reload();
          }}
          requestFocus={requestFocus}
        />
      ) : null}
    </>
  );
}

type Pending = { kind: "none" } | { kind: "open" } | { kind: "close" } | { kind: "delete" };

const REGISTRATION_FOCUS = "registration";

const NAME_FOCUS = "app-name";

function AppBody({
  app,
  grantCount,
  grants,
  reloadGrants,
  basePath,
  reload,
  requestFocus,
}: {
  app: AppView;
  grantCount: number;
  grants: Loadable<GrantView[]>;
  reloadGrants: () => void;
  basePath: string;
  reload: () => void;
  requestFocus: (key: string) => void;
}): React.JSX.Element {
  const writer = useWriter();
  const [name, setName] = useState(app.name);
  const [baselineRole, setBaselineRole] = useState(app.baselineRole ?? "");
  const [pending, setPending] = useState<Pending>({ kind: "none" });
  const [deleted, setDeleted] = useState(false);

  const close = (): void => {
    setPending({ kind: "none" });
  };

  if (deleted) {
    return (
      <Alert tone="done" title={`${app.slug} was removed`} takeFocus>
        The app and every grant for it are gone.{" "}
        <Link to={consoleHref(basePath, { kind: "apps" })}>Back to the registry</Link>.
      </Alert>
    );
  }

  return (
    <>
      <div className={look.head}>
        <h1 tabIndex={-1}>{app.name}</h1>
        <span className={look.id}>{app.slug}</span>
        {app.publicRegistration ? (
          <span className={look.state} data-state="open">
            Open to public registration
          </span>
        ) : (
          <span className={look.state}>Closed to strangers</span>
        )}
      </div>

      <p className={look.lede}>
        Registered {formatWhen(app.createdAt)}, last changed {formatWhen(app.updatedAt)}.{" "}
        {plural(grantCount, "grant", "grants")} {grantCount === 1 ? "names" : "name"} this app.
      </p>

      {writer.error === undefined ? null : (
        <Alert tone="error" title={writer.errorTitle("Ward refused the change")} takeFocus>
          {writer.error}
        </Alert>
      )}

      <Panel
        title="Name"
        note="The display name only. The slug is permanent. Grants, access tokens and every audit row for this app are keyed on it."
      >
        <form
          className={look.form}
          onSubmit={(event) => {
            event.preventDefault();
            void writer
              .run(
                () => consoleApi.patchApp(app.slug, { name }),
                (updated) =>
                  updated.name === app.name
                    ? `The name was already ${updated.name}. Nothing changed and no audit row was written.`
                    : `Renamed ${app.slug} to ${updated.name}.`,
              )
              .then((ok) => {
                if (ok) {
                  requestFocus(NAME_FOCUS);
                  reload();
                }
              });
          }}
        >
          <TextField
            label="Display name"
            name="name"
            value={name}
            onChange={setName}
            autoComplete="off"
            required
            disabled={writer.busy}
          />
          <div className={look.actions}>
            <button
              type="submit"
              className={look.btn}
              data-wc-focus={NAME_FOCUS}
              disabled={writer.busy || name === "" || name === app.name}
            >
              Save the name
            </button>
          </div>
        </form>
      </Panel>

      <Panel
        title="Public registration"
        tone={app.publicRegistration ? "notice" : undefined}
        note={
          app.publicRegistration ? (
            <>
              This app is <strong>open</strong>. Anyone who can reach Ward may create an account without an invitation,
              and each one is granted <span className={look.id}>{app.baselineRole ?? "nothing"}</span> in this app on
              sign-up.
            </>
          ) : (
            <>
              This app is <strong>closed</strong>. Accounts for it exist only because the operator created them and
              issued a grant. This is the default, and it is the reason a newly registered app is reachable by nobody.
            </>
          )
        }
      >
        {app.publicRegistration ? (
          <div className={look.actions}>
            <button
              type="button"
              className={look.btn}
              data-tone="primary"
              data-wc-focus={REGISTRATION_FOCUS}
              disabled={writer.busy}
              onClick={() => {
                setPending({ kind: "close" });
              }}
            >
              Close registration
            </button>
            <span className={look.fieldHint}>
              Closing clears the baseline role, so reopening later has to name one again.
            </span>
          </div>
        ) : (
          <form
            className={look.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (baselineRole !== "") setPending({ kind: "open" });
            }}
          >
            <TextField
              label="Baseline role a stranger would get"
              name="baseline-role"
              value={baselineRole}
              onChange={setBaselineRole}
              autoComplete="off"
              spellCheck={false}
              opaque
              required
              disabled={writer.busy}
              placeholder="reader"
              hint="Ward will not open an app without one, in the same request. Free text. Ward never interprets a role."
            />
            <div className={look.actions}>
              <button
                type="submit"
                className={look.btn}
                data-tone="danger"
                data-wc-focus={REGISTRATION_FOCUS}
                disabled={writer.busy || baselineRole === ""}
              >
                Open registration…
              </button>
            </div>
          </form>
        )}
      </Panel>

      <Panel
        title="Who can reach this app"
        note="Every grant naming this app. Closing registration does not evict anyone already here; removing a grant does."
      >
        {grants.state === "loading" ? <p className={look.lede}>Loading the grants…</p> : null}

        {grants.state === "failed" ? (
          <>
            <Alert tone="error" title="The grants did not load">
              {grants.message}
            </Alert>
            <div className={look.actions}>
              <button type="button" className={look.btn} onClick={reloadGrants}>
                Try again
              </button>
            </div>
          </>
        ) : null}

        {grants.state === "ready" ? <GrantList slug={app.slug} grants={grants.data} basePath={basePath} /> : null}
      </Panel>

      <OidcClientPanel key={app.updatedAt} app={app} reload={reload} requestFocus={requestFocus} />

      <Panel
        title="Remove this app"
        tone="danger"
        note="Removing an app removes every grant for it and every service key in the same write. It is the one action on this console that silently removes rows you did not name. The audit row records how many went, and that count is the only trace they existed."
      >
        <div className={look.actions}>
          <button
            type="button"
            className={look.btn}
            data-tone="danger"
            disabled={writer.busy}
            onClick={() => {
              setPending({ kind: "delete" });
            }}
          >
            Remove {app.slug}
          </button>
        </div>
      </Panel>

      <Confirm
        open={pending.kind === "open"}
        title={`Open ${app.slug} to the public internet?`}
        confirmLabel="Open registration"
        busy={writer.busy}
        onCancel={close}
        onConfirm={() => {
          void writer
            .run(
              () => consoleApi.patchApp(app.slug, { publicRegistration: true, baselineRole }),
              (updated) =>
                `Registration opened for ${updated.slug}. Strangers who sign up get ${String(updated.baselineRole)}.`,
            )
            .then((ok) => {
              if (ok) requestFocus(REGISTRATION_FOCUS);
              close();
              if (ok) reload();
            });
        }}
      >
        <p>
          Anyone who can reach Ward will be able to create an account for <span className={look.id}>{app.slug}</span>{" "}
          without an invitation, and each will be granted <span className={look.id}>{baselineRole}</span> in it
          automatically.
        </p>
        <p>
          This is the only setting in Ward that lets anyone on the internet create accounts. It writes an{" "}
          <span className={look.id}>app.registration</span> audit row, which is the row to look for when asking who
          opened an app.
        </p>
      </Confirm>

      <Confirm
        open={pending.kind === "close"}
        title={`Close registration for ${app.slug}?`}
        confirmLabel="Close registration"
        tone="primary"
        busy={writer.busy}
        onCancel={close}
        onConfirm={() => {
          void writer
            .run(
              () => consoleApi.patchApp(app.slug, { publicRegistration: false, baselineRole: null }),
              (updated) => `Registration closed for ${updated.slug}. The baseline role was cleared with it.`,
            )
            .then((ok) => {
              if (ok) requestFocus(REGISTRATION_FOCUS);
              close();
              if (ok) {
                setBaselineRole("");
                reload();
              }
            });
        }}
      >
        <p>
          No new accounts can be self-created for this app. The baseline role{" "}
          <span className={look.id}>{app.baselineRole ?? "none"}</span> is cleared, so reopening later has to name one
          again. A reopen must not inherit an answer nobody re-checked.
        </p>
        <p>
          {grants.state === "ready"
            ? `The ${plural(grants.data.length, "person", "people")} already holding a grant here keep it.`
            : "Everyone already holding a grant here keeps it."}{" "}
          Closing registration stops new strangers; it does not evict anyone.
        </p>
      </Confirm>

      <Confirm
        open={pending.kind === "delete"}
        title={`Remove ${app.slug} from the registry?`}
        confirmLabel={`Remove ${app.slug} and ${plural(grantCount, "grant", "grants")}`}
        busy={writer.busy}
        onCancel={close}
        onConfirm={() => {
          void writer
            .run(
              () => consoleApi.deleteApp(app.slug),
              (result) => `Removed ${result.deleted} and ${plural(result.grantsRevoked, "grant", "grants")} with it.`,
            )
            .then((ok) => {
              close();
              if (ok) setDeleted(true);
            });
        }}
      >
        <p>
          {plural(grantCount, "grant", "grants")} will be removed along with the app, and everyone holding one loses
          access to it. Ward keeps no copy of which roles they were.
        </p>
        <p>
          Re-registering the same slug afterwards creates an app that nobody can reach. The grants do not come back.
        </p>
      </Confirm>
    </>
  );
}

function GrantList({
  slug,
  grants,
  basePath,
}: {
  slug: string;
  grants: GrantView[];
  basePath: string;
}): React.JSX.Element {
  if (grants.length === 0) {
    return (
      <Empty title="Nobody">
        <p>
          No account holds a grant in <span className={look.id}>{slug}</span>, so nobody can use it, not even the owner
          account. For a newly registered app that is the expected state, not a fault.
        </p>
        <p>Issue grants from each account&rsquo;s page.</p>
      </Empty>
    );
  }
  return (
    <TableScroll label="Grants">
      <table className={look.table}>
        <caption>{plural(grants.length, "grant", "grants")}.</caption>
        <thead>
          <tr>
            <th scope="col">Subject</th>
            <th scope="col">Role</th>
            <th scope="col">Granted</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        <tbody>
          {grants.map((grant) => (
            <tr key={`${grant.subject}:${grant.role}`}>
              <th scope="row">
                <Link to={consoleHref(basePath, { kind: "account", subject: grant.subject })} className={look.id}>
                  {grant.subject}
                </Link>
              </th>
              <td>
                <span className={look.id}>{grant.role}</span>
              </td>
              <td className={look.when}>
                <time dateTime={grant.grantedAt} title={grant.grantedAt}>
                  {formatWhen(grant.grantedAt)}
                </time>
              </td>
              <td>
                <span className={look.id}>{grant.grantedBy}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
