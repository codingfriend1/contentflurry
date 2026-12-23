// Passkey sign-in and setup, for the admin and for members' accounts. Plain browser JavaScript, no
// build step. The server sends WebAuthn options as JSON with base64url strings; the browser API
// wants bytes. `data-base` on the script tag says where to send them.
(() => {
  const base = document.currentScript?.dataset.base || "/admin/passkey";
  // Where to go if the server doesn't say.
  const home = base.replace(/\/passkey$/, "");
  const bytes = (s) => {
    const b = atob(
      s
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(s.length / 4) * 4, "="),
    );
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  };
  const text = (buf) =>
    btoa(String.fromCharCode(...new Uint8Array(buf)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  const say = (el, message) => {
    const out = el.closest("[data-passkey-area]")?.querySelector("[data-passkey-status]");
    if (out) out.textContent = message;
  };

  const post = async (url, fields) => {
    const res = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      body: new URLSearchParams(fields),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "That didn't work. Please try again.");
    return data;
  };

  const cancelled = (err) => err && (err.name === "NotAllowedError" || err.name === "AbortError");

  // Sign in, or confirm it's you: prove you hold a passkey for this site.
  // `quiet` offers it inside the email field's own suggestions, and says nothing if it isn't used.
  let waiting;
  async function assert(button, quiet = false) {
    waiting?.abort();
    waiting = new AbortController();
    const { signal } = waiting;
    const asked = button.dataset.passkeySignin;
    const purpose = asked === "confirm" || asked === "approve" ? asked : "signin";
    const csrf = button.dataset.csrf || "";
    // Approving one change: the passkey signs for it, and what was typed beside it goes along.
    const about = button.dataset.about ? { about: button.dataset.about } : {};
    const typed = Object.fromEntries(
      [...(button.closest("form")?.querySelectorAll("[name^='secret_']") ?? [])].map((i) => [
        i.name,
        i.value,
      ]),
    );
    let chosen = !quiet;
    if (!quiet) say(button, "Waiting for your passkey…");
    try {
      const { options } = await post(`${base}/${purpose}/options`, { _csrf: csrf, ...about });
      const credential = await navigator.credentials.get({
        signal,
        ...(quiet ? { mediation: "conditional" } : {}),
        publicKey: {
          ...options,
          challenge: bytes(options.challenge),
          allowCredentials: (options.allowCredentials || []).map((c) => ({
            ...c,
            id: bytes(c.id),
          })),
        },
      });
      chosen = true;
      const r = credential.response;
      const response = {
        id: credential.id,
        rawId: text(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          clientDataJSON: text(r.clientDataJSON),
          authenticatorData: text(r.authenticatorData),
          signature: text(r.signature),
          ...(r.userHandle ? { userHandle: text(r.userHandle) } : {}),
        },
      };
      const done = await post(`${base}/${purpose}`, {
        _csrf: csrf,
        next: button.dataset.next || "",
        credential: JSON.stringify(response),
        ...about,
        ...typed,
      });
      const then = button.dataset.then && document.getElementById(button.dataset.then);
      if (then) then.submit();
      else window.location.assign(done.next || home);
    } catch (err) {
      if (chosen)
        say(button, cancelled(err) ? "Cancelled. Try again when you're ready." : err.message);
    }
  }

  // Add a passkey to your account.
  async function register(form) {
    const data = new FormData(form);
    const csrf = String(data.get("_csrf") || "");
    say(form, "Follow your device's prompt…");
    try {
      const { options } = await post(`${base}/register/options`, { _csrf: csrf });
      const credential = await navigator.credentials.create({
        publicKey: {
          ...options,
          challenge: bytes(options.challenge),
          user: { ...options.user, id: bytes(options.user.id) },
          excludeCredentials: (options.excludeCredentials || []).map((c) => ({
            ...c,
            id: bytes(c.id),
          })),
        },
      });
      const r = credential.response;
      const response = {
        id: credential.id,
        rawId: text(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: {
          clientDataJSON: text(r.clientDataJSON),
          attestationObject: text(r.attestationObject),
          transports: typeof r.getTransports === "function" ? r.getTransports() : [],
        },
      };
      const done = await post(`${base}/register`, {
        _csrf: csrf,
        name: String(data.get("name") || ""),
        next: String(data.get("next") || ""),
        credential: JSON.stringify(response),
      });
      window.location.assign(done.next || home);
    } catch (err) {
      say(form, cancelled(err) ? "Cancelled. Try again when you're ready." : err.message);
    }
  }

  if (!window.PublicKeyCredential) {
    for (const el of document.querySelectorAll("[data-passkey-status]"))
      el.textContent =
        "This browser can't use passkeys. Try an up-to-date Safari, Chrome, Edge or Firefox.";
    return;
  }
  for (const b of document.querySelectorAll("[data-passkey-signin]")) {
    b.hidden = false;
    let used = false;
    b.addEventListener("click", () => {
      used = true;
      assert(b);
    });
    if (b.hasAttribute("data-passkey-autofill"))
      PublicKeyCredential.isConditionalMediationAvailable?.().then((can) => {
        if (!can) return;
        assert(b, true);
        // What the server sent is good for five minutes, and the page may stay open for longer.
        setInterval(() => used || assert(b, true), 4 * 60_000);
      });
  }
  for (const el of document.querySelectorAll("[data-passkey-only]")) el.hidden = false;
  for (const f of document.querySelectorAll("form[data-passkey-register]")) {
    f.hidden = false;
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      register(f);
    });
  }
})();
