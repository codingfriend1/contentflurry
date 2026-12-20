// Saves the edit form as a draft a few seconds after typing stops, and shows when it last did.
// The server merges these saves into one version per writing session. Without this script the
// page still works: Save draft does the same thing by hand.

const status = document.querySelector<HTMLElement>("[data-autosave]");
const form = status?.closest("form");

if (status && form) {
  const url = status.dataset.autosave as string;
  const idField = form.querySelector<HTMLInputElement>('input[name="_id"]');
  const versionField = form.querySelector<HTMLInputElement>('input[name="_version"]');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  /** The last save was refused, so what was typed is only here. */
  let unsaved = false;
  let saving: Promise<void> | null = null;
  let savedAt = 0;
  let stopped = false;

  const show = (text: string) => {
    status.textContent = text;
    status.title = "";
  };
  const ago = () => {
    if (!savedAt || stopped || dirty || unsaved) return;
    const s = Math.round((Date.now() - savedAt) / 1000);
    show(s < 5 ? "Saved" : s < 60 ? `Saved ${s}s ago` : `Saved ${Math.round(s / 60)} min ago`);
  };
  setInterval(ago, 5000);

  // What's worth a look changes as you write. The text in the editor doesn't know about a
  // description typed here, so its box stays and is sent with every save until the page reloads.
  const checks = form.querySelector<HTMLElement>("[data-checks]");
  const showChecks = (markup: string) => {
    if (!checks || checks.contains(document.activeElement)) return;
    const typed = [...checks.querySelectorAll<HTMLInputElement>("input")].filter((i) => i.value);
    const open = checks.querySelector("details")?.open;
    checks.innerHTML = markup;
    const details = checks.querySelector("details");
    if (details && open) details.open = true;
    for (const input of typed) {
      const same = [...checks.querySelectorAll("input")].find((i) => i.name === input.name);
      if (same) same.value = input.value;
      else {
        const kept = document.createElement("input");
        kept.type = "hidden";
        kept.name = input.name;
        kept.value = input.value;
        checks.append(kept);
      }
    }
  };

  const save = async () => {
    if (!dirty || stopped) return;
    dirty = false;
    show("Saving…");
    const data = new FormData(form);
    data.delete("_then");
    try {
      const res = await fetch(url, { method: "POST", body: data, credentials: "same-origin" });
      // Whoever isn't signed in is sent to the sign-in page, which isn't an answer to this.
      // Someone who signed in again in another tab is refused too, since this page belongs to the old sign-in.
      const signedOut = res.redirected || res.status === 401 || res.status === 403;
      const body = (signedOut ? {} : await res.json()) as {
        id?: string;
        versionId?: string;
        edit?: string;
        status?: string;
        statusLabel?: string;
        checks?: string;
        slug?: string;
        code?: string;
        detail?: string;
      };
      if (body.code === "CF-DOC003") {
        // Someone else saved a newer version: stop, so nothing is overwritten.
        stopped = true;
        show("Not saved: someone else changed this. Copy your changes, then reload.");
        status.classList.add("error");
        return;
      }
      if (!res.ok || !body.versionId) {
        // The next change tries again. Until one works, leaving the page asks first.
        unsaved = true;
        status.classList.add("error");
        show(
          signedOut
            ? "Not saved: you're signed out. Copy your changes, then reload to sign in."
            : res.status === 422
              ? "Not saved yet: fill in the required fields"
              : "Not saved: something went wrong. Your next change tries again.",
        );
        status.title = body.detail ?? "";
        return;
      }
      if (idField && !idField.value && body.id) {
        idField.value = body.id;
        if (body.edit) history.replaceState(null, "", body.edit);
      }
      if (versionField) versionField.value = body.versionId;
      // Who it was shared with as of this save, so the next one sends only new changes.
      const sharedWas = form.querySelector<HTMLInputElement>('input[name="_share_was"]');
      if (sharedWas) sharedWas.value = data.getAll("_share").join(",");
      const audienceWas = form.querySelector<HTMLInputElement>('input[name="_audience_was"]');
      if (audienceWas) audienceWas.value = String(data.get("_audience") ?? audienceWas.value);
      const badge = document.querySelector<HTMLElement>("[data-doc-status]");
      if (badge && body.status) {
        badge.className = `badge ${body.status}`;
        badge.textContent = body.statusLabel ?? body.status;
      }
      if (body.checks) showChecks(body.checks);
      form.dispatchEvent(new CustomEvent("cf:slug", { detail: body.slug ?? "" }));
      savedAt = Date.now();
      unsaved = false;
      status.classList.remove("error");
      ago();
    } catch {
      dirty = true;
      show("Offline: not saved yet");
    }
  };

  const schedule = () => {
    if (stopped) return;
    dirty = true;
    show("Unsaved changes");
    clearTimeout(timer);
    timer = setTimeout(() => {
      saving = save().finally(() => {
        saving = null;
        if (dirty) schedule();
      });
    }, 3000);
  };
  // Other names starting with _ are the form's own, such as the open tab.
  const edited = (event: Event) => {
    const name = (event.target as HTMLInputElement).name;
    if (
      (name === "_share" ||
        name === "_audience" ||
        name?.startsWith("_alt:") ||
        !name?.startsWith("_")) &&
      name !== "publish_at"
    )
      schedule();
  };
  form.addEventListener("input", edited);
  form.addEventListener("change", edited);

  // A normal submit (Save draft, Publish) waits for an autosave in flight, so it sends the
  // latest version number.
  form.addEventListener("submit", (event) => {
    clearTimeout(timer);
    const submitter = (event as SubmitEvent).submitter;
    // Scheduling doesn't save the page, so the last few seconds of typing go first. If
    // they can't be saved, stay here: the status says why.
    if (
      dirty &&
      !stopped &&
      /\/admin\/schedule\//.test(submitter?.getAttribute("formaction") ?? "")
    ) {
      event.preventDefault();
      const before = savedAt;
      saving = (saving ?? Promise.resolve()).then(save).finally(() => {
        saving = null;
        if (savedAt !== before) form.requestSubmit(submitter as HTMLElement);
      });
      return;
    }
    dirty = false;
    unsaved = false;
    if (!saving) return;
    event.preventDefault();
    void saving.then(() => form.requestSubmit(submitter as HTMLElement | null));
  });

  window.addEventListener("beforeunload", (event) => {
    if (dirty || unsaved) event.preventDefault();
  });
}
