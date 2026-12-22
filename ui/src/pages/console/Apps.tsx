import * as Collapsible from "./ui/Collapsible.js";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { consoleApi, type AppView } from "../../console-api.js";
import { consoleHref } from "./nav.js";
import { useFocusAfterWrite } from "./focus-after-write.js";
import { formatWhen, plural } from "./format.js";
import { useConsole, useConsoleLoad, useWriter } from "./session.js";
import { Alert, Empty, TableScroll, TextField } from "./ui.js";
import { Confirm } from "./ui/Confirm.js";
import * as look from "./looks.js";

export function AppsScreen(): React.JSX.Element {
  const { basePath } = useConsole();
  const { result, reload } = useConsoleLoad("apps-list", () => consoleApi.listApps());
  const [creating, setCreating] = useState(false);
  const { request: requestFocus, settle: settleFocus } = useFocusAfterWrite();

  useEffect(() => {
    if (result.state === "ready") settleFocus();
  }, [result, settleFocus]);

  return (
    <>
      <Collapsible.Root open={creating} onOpenChange={setCreating}>
        <div className={look.head}>
          <h1 tabIndex={-1}>Apps</h1>
          <div className={look.headActions}>
            <Collapsible.Trigger className={look.btn} data-tone="primary">
              {creating ? "Close the new-app form" : "Register an app"}
            </Collapsible.Trigger>
          </div>
        </div>

        <p className={look.lede}>
          An app has to be registered here before a grant can name it. Registering one takes no deploy, and a new app
          arrives closed to strangers and reachable by nobody, including the owner account, until grants are issued for
          it.
        </p>

        <Collapsible.Panel>
          <NewAppForm
            onCreated={() => {
              requestFocus(REGISTER_FOCUS);
              setCreating(false);
              reload();
            }}
          />
        </Collapsible.Panel>
      </Collapsible.Root>

      {result.state === "loading" ? <p className={look.lede}>Loading the registry…</p> : null}

      {result.state === "failed" ? (
        <Alert tone="error" title="The registry did not load" takeFocus>
          {result.message}
        </Alert>
      ) : null}

      {result.state === "ready" ? (
        result.data.length === 0 ? (
          <Empty title="No apps registered">
            <p>
              Ward knows of no apps, so no grant can be issued for anything and the estate has no security boundary to
              configure yet.
            </p>
            <p>Register the estate&rsquo;s apps here, one row each, slug and name.</p>
          </Empty>
        ) : (
          <AppTable apps={result.data} basePath={basePath} />
        )
      ) : null}
    </>
  );
}

function AppTable({ apps, basePath }: { apps: AppView[]; basePath: string }): React.JSX.Element {
  const open = apps.filter((app) => app.publicRegistration).length;
  return (
    <TableScroll label="Apps">
      <table className={look.table}>
        <caption>
          {plural(apps.length, "app", "apps")} registered,{" "}
          {open === 0 ? "none open to public registration" : `${String(open)} open to strangers`}.
        </caption>
        <thead>
          <tr>
            <th scope="col">Slug</th>
            <th scope="col">Name</th>
            <th scope="col">Public registration</th>
            <th scope="col">Baseline role</th>
            <th scope="col">Updated</th>
          </tr>
        </thead>
        <tbody>
          {apps.map((app) => (
            <tr key={app.slug}>
              <th scope="row">
                <Link to={consoleHref(basePath, { kind: "app", slug: app.slug })}>
                  <span className={look.id}>{app.slug}</span>
                </Link>
              </th>
              <td>{app.name}</td>
              <td>
                {app.publicRegistration ? (
                  <span className={look.state} data-state="open">
                    Open to strangers
                  </span>
                ) : (
                  <span className={look.state}>Closed</span>
                )}
              </td>
              <td>
                {app.baselineRole === null ? (
                  <span className={look.state} data-state="none">
                    none
                  </span>
                ) : (
                  <span className={look.id}>{app.baselineRole}</span>
                )}
              </td>
              <td className={look.when}>
                <time dateTime={app.updatedAt} title={app.updatedAt}>
                  {formatWhen(app.updatedAt)}
                </time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

const REGISTER_FOCUS = "register-app";

function NewAppForm({ onCreated }: { onCreated: () => void }): React.JSX.Element {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const [baselineRole, setBaselineRole] = useState("");
  const [confirming, setConfirming] = useState(false);
  const writer = useWriter();

  async function create(): Promise<void> {
    const ok = await writer.run(
      () =>
        consoleApi.createApp({
          slug,
          name,
          ...(open ? { publicRegistration: true, baselineRole } : {}),
        }),
      (app) =>
        app.publicRegistration
          ? `Registered ${app.slug}, open to public registration. A stranger who signs up gets ${String(app.baselineRole)}.`
          : `Registered ${app.slug}, closed to strangers and reachable by nobody until a grant names it.`,
    );
    setConfirming(false);
    if (ok) {
      setSlug("");
      setName("");
      setOpen(false);
      setBaselineRole("");
      onCreated();
    }
  }

  function submit(event: React.FormEvent): void {
    event.preventDefault();
    if (slug === "" || name === "") return;
    if (open) {
      setConfirming(true);
      return;
    }
    void create();
  }

  return (
    <section className={look.panel}>
      <h2>Register an app</h2>
      <p className={look.panelNote}>
        The slug is what grants, tokens and the audit log name this app by, and it is permanent. Renaming later changes
        the display name only. Keep it to lower-case letters, digits and single hyphens.
      </p>

      {writer.error === undefined ? null : (
        <Alert tone="error" title={writer.errorTitle("Ward refused the app")} takeFocus>
          {writer.error}
        </Alert>
      )}

      <form className={look.form} onSubmit={submit}>
        <TextField
          label="Slug"
          name="slug"
          value={slug}
          onChange={setSlug}
          autoComplete="off"
          spellCheck={false}
          opaque
          required
          disabled={writer.busy}
          placeholder="public-resource-map"
          hint="Permanent. It appears in the app's configuration and in every audit row for this app."
        />
        <TextField
          label="Display name"
          name="name"
          value={name}
          onChange={setName}
          autoComplete="off"
          required
          disabled={writer.busy}
          placeholder="Public Resource Map"
          hint="Shown to people. Change it later as often as you like."
        />

        <p className={look.check}>
          <input
            id="wc-new-app-open"
            type="checkbox"
            checked={open}
            disabled={writer.busy}
            onChange={(event) => {
              setOpen(event.target.checked);
              if (!event.target.checked) setBaselineRole("");
            }}
          />
          <label htmlFor="wc-new-app-open">
            Open this app to public registration. Anyone on the internet may create an account for it without an
            invitation.
          </label>
        </p>

        {open ? (
          <TextField
            label="Baseline role a stranger gets"
            name="baseline-role"
            value={baselineRole}
            onChange={setBaselineRole}
            autoComplete="off"
            spellCheck={false}
            opaque
            required
            disabled={writer.busy}
            placeholder="reader"
            hint="Required: Ward will not open an app without being told what signing up confers. Free text. Ward never interprets a role."
          />
        ) : null}

        <div className={look.actions}>
          <button
            type="submit"
            className={look.btn}
            data-tone="primary"
            data-wc-focus={REGISTER_FOCUS}
            disabled={writer.busy || slug === "" || name === "" || (open && baselineRole === "")}
          >
            {open ? "Register and review" : "Register app"}
          </button>
        </div>
      </form>

      <Confirm
        open={confirming}
        title={`Open ${slug === "" ? "this app" : slug} to the public internet?`}
        confirmLabel="Register it open"
        busy={writer.busy}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          void create();
        }}
      >
        <p>
          Anyone who can reach Ward will be able to create an account for <span className={look.id}>{slug}</span>{" "}
          without an invitation, and each one will be granted <span className={look.id}>{baselineRole}</span> in it
          automatically.
        </p>
        <p>
          This is the only Ward setting that lets strangers create accounts. It can be closed again from the app&rsquo;s
          page, which also clears the baseline role. Closing it stops new strangers arriving and does not evict the ones
          already inside.
        </p>
      </Confirm>
    </section>
  );
}
