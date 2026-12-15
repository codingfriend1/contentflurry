// Passkey sign-in and setup for the admin. Plain browser JavaScript, no build step. The server
// sends WebAuthn options as JSON with base64url strings; the browser API wants bytes.
(() => {
  const bytes = (s) => {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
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
  async function assert(button) {
    const purpose = button.dataset.passkeySignin === "confirm" ? "confirm" : "signin";
    const csrf = button.dataset.csrf || "";
    say(button, "Waiting for your passkey…");
    try {
      const { options, handle } = await post(`/admin/passkey/${purpose}/options`, { _csrf: csrf });
      const credential = await navigator.credentials.get({
        publicKey: {
          ...options,
          challenge: bytes(options.challenge),
          allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: bytes(c.id) })),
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
          authenticatorData: text(r.authenticatorData),
          signature: text(r.signature),
          ...(r.userHandle ? { userHandle: text(r.userHandle) } : {}),
        },
      };
      const done = await post(`/admin/passkey/${purpose}`, {
        _csrf: csrf,
        handle,
        credential: JSON.stringify(response),
      });
      const then = button.dataset.then && document.getElementById(button.dataset.then);
      if (then) then.submit();
      else window.location.assign(done.next || "/admin");
    } catch (err) {
      say(button, cancelled(err) ? "Cancelled. Try again when you're ready." : err.message);
    }
  }

  // Add a passkey to your account.
  async function register(form) {
    const data = new FormData(form);
    const csrf = String(data.get("_csrf") || "");
    say(form, "Follow your device's prompt…");
    try {
      const { options, handle } = await post("/admin/passkey/register/options", { _csrf: csrf });
      const credential = await navigator.credentials.create({
        publicKey: {
          ...options,
          challenge: bytes(options.challenge),
          user: { ...options.user, id: bytes(options.user.id) },
          excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: bytes(c.id) })),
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
      const done = await post("/admin/passkey/register", {
        _csrf: csrf,
        handle,
        name: String(data.get("name") || ""),
        credential: JSON.stringify(response),
      });
      window.location.assign(done.next || "/admin/account");
    } catch (err) {
      say(form, cancelled(err) ? "Cancelled. Try again when you're ready." : err.message);
    }
  }

  if (!window.PublicKeyCredential) {
    for (const el of document.querySelectorAll("[data-passkey-status]"))
      el.textContent = "This browser can't use passkeys. Try an up-to-date Safari, Chrome, Edge or Firefox.";
    return;
  }
  for (const b of document.querySelectorAll("[data-passkey-signin]")) {
    b.hidden = false;
    b.addEventListener("click", () => assert(b));
  }
  for (const f of document.querySelectorAll("form[data-passkey-register]")) {
    f.hidden = false;
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      register(f);
    });
  }
})();
