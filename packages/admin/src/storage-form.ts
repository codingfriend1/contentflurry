import {
  type StorageField,
  type StorageProviderId,
  storageProviderOf,
  storageProviders,
} from "@contentflurry/core";
import { html, raw } from "hono/html";

/**
 * Choosing where backups go (D-095). First the provider, then its own steps in order, with each box
 * next to the step that fills it and named the way the provider names it.
 */
type Html = ReturnType<typeof html>;

const about: Record<StorageProviderId, string> = {
  r2: "A good choice if you already use Cloudflare. Few steps to set up.",
  b2: "Made for backups and simple storage. Few steps to set up.",
  s3: "The best known. Takes more steps, because you also write a rule for who may use it.",
  other: "Anything else that works with S3, such as Wasabi or DigitalOcean Spaces.",
};

export function storageChoice(using: StorageProviderId | null | undefined): Html {
  return html`<div class="page-head"><div><h1>Where will you keep your backups?</h1>
      <p class="lede">Pick the company whose storage you use, and you'll get its own steps. They all keep your backups equally safe, since each one is locked before it leaves. The company may charge you for the space.</p></div></div>
    <ul class="provider-list">${Object.values(storageProviders).map(
      (p) =>
        html`<li><a href="/admin/backups/storage?with=${p.id}"><strong>${p.id === "other" ? "Another company" : p.name}${p.id === using ? html` <span class="badge">In use</span>` : ""}</strong><span>${about[p.id]}</span></a></li>`,
    )}</ul>`;
}

const out = (href: string, text: string) =>
  html`<a href="${href}" target="_blank" rel="noreferrer">${text}<span class="visually-hidden"> (opens in a new tab)</span></a>`;

// Straight to the page each step is about. A company's menus change more often than its addresses,
// and the other way round happens too, so each step also says how to get there (`lost`).
const pages = {
  r2: "https://dash.cloudflare.com/?to=/:account/r2/overview",
  r2Tokens: "https://dash.cloudflare.com/?to=/:account/r2/api-tokens",
  b2Buckets: "https://secure.backblaze.com/b2_buckets.htm",
  b2Keys: "https://secure.backblaze.com/app_keys.htm",
  s3Bucket: "https://console.aws.amazon.com/s3/bucket/create",
  s3Buckets: "https://console.aws.amazon.com/s3/buckets",
  iamPolicy: "https://console.aws.amazon.com/iam/home#/policies/create",
  iamUser: "https://console.aws.amazon.com/iam/home#/users/create",
  iamUsers: "https://console.aws.amazon.com/iam/home#/users",
};
const lost = (way: string) =>
  html`<span class="muted step-lost">Opened somewhere else? ${way}</span>`;

// What the policy for Amazon has to allow. The bucket's name is typed over.
const policy = `{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::YOUR-BUCKET" },
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET/*"
    }
  ]
}`;

export function storageForm(view: {
  provider: StorageProviderId;
  values: Partial<Record<Exclude<StorageField, "secretKey">, string>>;
  problems: Partial<Record<StorageField, string>>;
  /** Something that isn't about one box, or "marked" when the storage refused one of them. */
  trouble?: string;
  /** Whether a secret key is already known, so the box may stay empty. */
  hasSecret: boolean;
  /** Where a secret key that was just typed is waiting. */
  kept?: string;
  hidden: Html;
  /** Whether backups are being sent with the settings as they were. */
  working: boolean;
}): Html {
  const { provider, values, problems } = view;
  const { name, labels, lengths } = storageProviders[provider];
  const wrong = Object.keys(problems) as StorageField[];
  const field = (
    id: StorageField,
    help: Html | string,
    extra: { placeholder?: string; optional?: boolean; list?: readonly string[] } = {},
  ) => {
    const secret = id === "secretKey";
    const problem = problems[id];
    const length = lengths[id];
    return html`<div class="field ${problem ? "wrong" : ""}">
      <label for="away-${id}">${labels[id]}${extra.optional ? html` <span class="muted">(optional)</span>` : ""}</label>
      <input id="away-${id}" name="${id}" type="${secret ? "password" : "text"}" maxlength="${secret ? 1000 : 300}" autocomplete="${secret ? "new-password" : "off"}" autocapitalize="none" spellcheck="false"
        value="${secret ? "" : (values[id] ?? "")}" placeholder="${secret && view.hasSecret ? `${view.kept ? "Kept" : "Saved"}. Paste again only to change it` : (extra.placeholder ?? "")}"
        ${extra.optional || (secret && view.hasSecret) ? "" : "required"} ${length ? html`data-length="${length}"` : ""} ${extra.list ? html`list="away-${id}-list"` : ""}
        ${problem ? html`aria-invalid="true"` : ""} ${problem && id === wrong[0] ? "autofocus" : ""} aria-describedby="${problem ? `away-${id}-problem ` : ""}away-${id}-help" />
      ${extra.list ? html`<datalist id="away-${id}-list">${extra.list.map((v) => html`<option value="${v}"></option>`)}</datalist>` : ""}
      ${problem ? html`<p class="field-problem" id="away-${id}-problem">${problem}</p>` : ""}
      <p class="muted" id="away-${id}-help">${help}</p></div>`;
  };
  const step = (n: number, title: string, body: Html) =>
    html`<section class="card setup-step"><h2><span>${n}</span> ${title}</h2>${body}</section>`;

  const steps: Record<StorageProviderId, () => Html> = {
    r2: () =>
      html`${step(
        1,
        "Make a bucket",
        html`<ol><li>Open ${out(pages.r2, "R2 Overview")} in Cloudflare. The first time, it asks you to add R2 to your account.</li>
        <li>Choose <strong>Create bucket</strong>, give it a name and create it. It's private already, so there's nothing to set for that.</li></ol>
        ${field("bucket", "The name you gave it.", { placeholder: "my-site-backups" })}`,
      )}${step(
        2,
        "Make a token for that bucket",
        html`<ol><li>Open ${out(pages.r2Tokens, "R2 API Tokens")}. ${lost("On R2 Overview, under Account Details, choose Manage next to API Tokens. It isn't inside the bucket.")}</li>
        <li>Choose <strong>Create Account API token</strong>.</li>
        <li>For permissions, choose <strong>Object Read &amp; Write</strong>. Then choose <strong>Apply to specific buckets only</strong> and pick your bucket.</li>
        <li>If it asks how long the token lasts, choose one that doesn't end. Then create it.</li></ol>`,
      )}${step(
        3,
        "Copy three values from the next page",
        html`<p>Cloudflare shows these only once, so stay on that page until you've saved here. It shows the <strong>Token value</strong> first: <strong>skip that one</strong>. What you need is further down, under the part for S3 clients.</p>
        ${field("accessKey", "32 characters. It isn't your account's ID.")}
        ${field("secretKey", "64 characters. It's stored locked, and never shown again.")}
        ${field("endpoint", html`Ends in r2.cloudflarestorage.com. It's also on ${out(pages.r2, "R2 Overview")}. It doesn't matter if the bucket's name is at the end.`, { placeholder: "https://….r2.cloudflarestorage.com" })}`,
      )}`,
    b2: () =>
      html`${step(
        1,
        "Make a bucket",
        html`<ol><li>Open ${out(pages.b2Buckets, "Backblaze Buckets")} and choose <strong>Create a Bucket</strong>. ${lost("In the menu, under B2 Cloud Storage, choose Buckets.")}</li>
        <li>Give it a name, keep it <strong>Private</strong> and create it.</li>
        <li>Copy the <strong>Endpoint</strong> shown with the bucket.</li>
        <li>In the bucket's <strong>Lifecycle Settings</strong>, choose to keep only the last version. Otherwise old backups that your site clears out still take up space.</li></ol>
        ${field("bucket", "The name you gave it.", { placeholder: "my-site-backups" })}
        ${field("endpoint", "Shown with the bucket. The middle part is the region.", { placeholder: "s3.us-west-004.backblazeb2.com" })}`,
      )}${step(
        2,
        "Make an application key for that bucket",
        html`<ol><li>Open ${out(pages.b2Keys, "Backblaze Application Keys")} and choose <strong>Add a New Application Key</strong>. ${lost("In the menu, choose Application Keys.")} The master key at the top of that page doesn't work here.</li>
        <li>Under <strong>Allow Access to Bucket(s)</strong>, pick your bucket. Choose <strong>Read and Write</strong>, and leave the file name prefix and the duration empty.</li>
        <li>Choose <strong>Create New Key</strong>. The applicationKey is shown only once, so stay on that page until you've saved here.</li></ol>
        ${field("accessKey", "The first of the two values. It isn't the name you gave the key.")}
        ${field("secretKey", "The longer one, shown only once. It's stored locked, and never shown again.")}`,
      )}`,
    s3: () =>
      html`${step(
        1,
        "Make a bucket",
        html`<ol><li>Open ${out(pages.s3Bucket, "Create bucket in Amazon S3")}. ${lost("In S3, choose General purpose buckets, then Create bucket.")}</li>
        <li>Give it a name. Leave <strong>Block all public access</strong> on, and create it.</li></ol>
        ${field("bucket", "The name you gave it.", { placeholder: "my-site-backups" })}
        ${field("region", html`The code next to the bucket's name in ${out(pages.s3Buckets, "your list of buckets")}, such as eu-west-1.`, { placeholder: "eu-west-1", list: ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "eu-central-1", "eu-west-1", "eu-west-2", "eu-west-3", "eu-north-1", "ap-south-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1", "sa-east-1"] })}`,
      )}${step(
        2,
        "Make a user that can use only that bucket",
        html`<ol><li>Open ${out(pages.iamPolicy, "Create policy in Amazon IAM")} and choose <strong>JSON</strong>. ${lost("In IAM, choose Policies, then Create policy.")} Paste this, and put your bucket's name in both places that say YOUR-BUCKET:
          <div class="copy-row"><textarea readonly class="mono" rows="13" aria-label="The policy">${raw(policy)}</textarea><button type="button" data-copy hidden>Copy</button></div></li>
        <li>Open ${out(pages.iamUser, "Create user in Amazon IAM")}. ${lost("In IAM, choose Users, then Create user.")} Attach the policy you just made. The user doesn't need to sign in to the console.</li>
        <li>Open the user from ${out(pages.iamUsers, "your list of users")}, then <strong>Security credentials</strong>, then <strong>Create access key</strong>. If it asks what for, choose <strong>Other</strong>.</li></ol>`,
      )}${step(
        3,
        "Copy the two keys",
        html`<p>Amazon shows the secret only once, so stay on that page until you've saved here.</p>
        ${field("accessKey", "Starts with AKIA.")}
        ${field("secretKey", "40 characters. It's stored locked, and never shown again.")}`,
      )}`,
    other: () =>
      html`${step(
        1,
        "Make a bucket and a key",
        html`<p>With your provider, make a bucket that isn't public. Then make a key that can read, write and list files in only that bucket. If you can choose how long the key lasts, choose one that doesn't end.</p>`,
      )}${step(
        2,
        "Copy these from your provider",
        html`${field("endpoint", "Often called the “endpoint” or “S3 API”. It has to start with https://.", { placeholder: "https://s3.example.com" })}
        ${field("bucket", "Only small letters, numbers and dashes.", { placeholder: "my-site-backups" })}
        ${field("accessKey", "Often called the “access key ID” or “access key”.")}
        ${field("secretKey", "Often called the “secret access key”. It's stored locked, and never shown again.")}
        ${field("region", "Leave it empty unless your provider gives you one. Then it's usually worked out from the address.", { optional: true, placeholder: "eu-west-1" })}`,
      )}`,
  };

  return html`<div class="page-head"><div><h1>${provider === "other" ? "Set up your storage" : `Set up ${name}`}</h1>
      <p class="lede">Keep this page open next to your provider's. Nothing is saved until we've tried it and it works. <a href="/admin/backups/storage?with=choose">Use another company</a></p></div></div>
    ${
      wrong.length || view.trouble
        ? html`<section class="card storage-problem" role="alert"><h2>${view.trouble ? `We tried it, and ${provider === "other" ? "your storage" : name} said no` : "Not saved yet"}</h2>
          ${view.trouble && view.trouble !== "marked" ? html`<p>${view.trouble}</p>` : ""}
          ${wrong.length ? html`<ul class="problem-list">${wrong.map((id) => html`<li><a href="#away-${id}">${labels[id]}</a>: ${problems[id]}</li>`)}</ul>` : ""}
          ${view.kept ? html`<p class="muted">We've kept the ${labels.secretKey} you pasted for 15 minutes, so you don't need it again unless it's the one that's wrong.</p>` : ""}
          ${view.working ? html`<p class="muted">Backups carry on with the settings you had.</p>` : ""}</section>`
        : ""
    }
    <form method="post" action="/admin/backups/storage/save" class="storage-form" data-busy="Trying it with a small test file…">${view.hidden}
      <input type="hidden" name="provider" value="${provider}" />
      ${view.kept ? html`<input type="hidden" name="_kept" value="${view.kept}" />` : ""}
      ${steps[provider]()}
      <div class="actions"><button class="primary">Try it and save</button><a class="button quiet" href="/admin/backups">Cancel</a></div>
      <p class="muted">We save a small test file in your bucket, read it back and remove it.</p></form>`;
}

export const providerName = (endpoint: string): string => {
  const id = storageProviderOf(endpoint);
  return id === "other" ? new URL(endpoint).host : storageProviders[id].name;
};
