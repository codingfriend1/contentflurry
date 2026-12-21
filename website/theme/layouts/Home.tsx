import type { LayoutProps } from "@contentflurry/theme-sdk";
import { repo } from "../components/data.ts";
import { comparison, pillars } from "../components/pitch.ts";

const patchstack = "https://patchstack.com/whitepaper/state-of-wordpress-security-in-2026/";

export function Home({ options, media }: LayoutProps) {
  const hero = media.get(options.hero);
  return (
    <>
      <section class="hero">
        <div class="wrap">
          <p class="eyebrow">Open source · Self-hosted · Works with Claude</p>
          <h1>A WordPress alternative built with security in mind, on Node.js.</h1>
          <p class="lede">
            Plugins run in a sandbox and ask before they do anything, visitors aren't tracked unless
            you add it, and sign-in, roles and backups are already built. Claude can help, with the
            permissions you give it.
          </p>
          <p class="actions">
            <a class="button primary" href="/guides/install">
              Get started
            </a>
            <a class="button" href="#compare">
              Compare with WordPress
            </a>
            <a class="button ghost" href={repo}>
              View on GitHub
            </a>
          </p>
          {hero ? (
            <figure class="hero-shot">
              <img
                src={hero.url}
                srcset={hero.srcset || undefined}
                sizes="(max-width: 72rem) 100vw, 69rem"
                width={hero.width}
                height={hero.height}
                alt={hero.alt}
              />
            </figure>
          ) : null}
        </div>
      </section>

      <section class="wrap features" aria-label="In short">
        <article class="feature">
          <h2>Security first</h2>
          <p>Plugins and themes run in a sandbox, and your team signs in with passkeys.</p>
        </article>
        <article class="feature">
          <h2>Private</h2>
          <p>
            Little personal data and no tracking to start with, and people can download or delete
            theirs.
          </p>
        </article>
        <article class="feature">
          <h2>Fast</h2>
          <p>Pages are kept ready, and carry no JavaScript unless it's needed.</p>
        </article>
      </section>

      <section class="wrap paths" aria-labelledby="paths-title">
        <h2 id="paths-title">Start where you are</h2>
        <div class="belief-links">
          <a href="/guides/build-with-claude">
            <strong>I've never made a website</strong>
            <span>
              Describe it, and Claude builds it and puts it online. No code, step by step.
            </span>
          </a>
          <a href="/bloggers">
            <strong>I have a WordPress blog</strong>
            <span>
              Bring posts, drafts, comments, images and custom fields over, and send old addresses
              to the new ones.
            </span>
          </a>
          <a href="/developers">
            <strong>I build sites</strong>
            <span>A small, typed core with Preact themes, single-file plugins and a web API.</span>
          </a>
        </div>
      </section>

      <section class="wrap pillars" aria-labelledby="pillars-title">
        <h2 id="pillars-title">Why ContentFlurry</h2>
        <p class="lede">
          Our choices follow <a href="/guides/values">ten values</a>, and the trade-offs are written
          down in <a href="/guides/design-choices">design choices</a>.
        </p>
        <div class="pillar-grid">
          {pillars.map((p) => (
            <article key={p.title} class={p.wide ? "pillar wide" : "pillar"}>
              <h3>{p.title}</h3>
              <p>{p.text}</p>
              {p.points ? (
                <ul>
                  {p.points.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : null}
              {p.wide ? (
                <p class="muted">
                  Why it matters: Patchstack, a security company, counted 11,334 new vulnerabilities
                  in WordPress and its plugins and themes in 2025, 91% of them in plugins. For those
                  attacked most, the median time to the first attack was 5 hours (
                  <a href={patchstack}>State of WordPress Security in 2026</a>).
                </p>
              ) : null}
              <a href={p.link}>
                How it works<span class="visually-hidden">: {p.title}</span>
              </a>
            </article>
          ))}
        </div>
      </section>

      <section class="wrap proof" id="proof" aria-labelledby="proof-title">
        <h2 id="proof-title">What we measured</h2>
        <dl>
          <div>
            <dt>3 ms</dt>
            <dd>
              to serve an article with 58 comments, on one CPU core. WordPress took 136 ms on the
              same machine.
            </dd>
          </div>
          <div>
            <dt>61 times</dt>
            <dd>as many pages a second: 428 against WordPress's 7, with ten visitors at once.</dd>
          </div>
          <div>
            <dt>74 KB</dt>
            <dd>
              for that article, with no JavaScript and no outside requests. On WordPress it was 455
              KB, and it asked Gravatar for pictures.
            </dd>
          </div>
          <div>
            <dt>100 vs 83</dt>
            <dd>
              on Google's Lighthouse speed test for a phone, the test behind PageSpeed. The article
              appeared in 0.9 s, and in 4.8 s on WordPress.
            </dd>
          </div>
        </dl>
        <p class="muted">
          One test we ran ourselves on December 19, 2026, with the same made-up blog in both: 500
          posts and 1,245 comments, WordPress 7.2 with its default theme and no cache plugin, and
          ContentFlurry with Editorial. A cache plugin makes WordPress faster. Your results depend
          on your host, theme, plugins and content.{" "}
          <a href={`${repo}/tree/main/scripts/compare-wordpress`}>Run it yourself</a>. A real blog,{" "}
          <a href="https://revelationsingrace.com">revelationsingrace.com</a>, scored 100 on
          PageSpeed for phone and desktop when we tested it in December 2026, after it moved off
          WordPress. This website is built with ContentFlurry too.
        </p>
      </section>

      <section class="wrap compare" id="compare" aria-labelledby="compare-title">
        <h2 id="compare-title">Compared with WordPress</h2>
        <p class="muted">
          How we see it in December 2026, for each one as it comes. Plugins can change much of what
          WordPress does.
        </p>

        <table>
          <thead>
            <tr>
              <th scope="col">
                <span class="visually-hidden">What</span>
              </th>
              <th scope="col">WordPress</th>
              <th scope="col">ContentFlurry</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map(([what, wp, cf]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td data-label="WordPress">{wp}</td>
                <td data-label="ContentFlurry">{cf}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section class="wrap steps" aria-labelledby="start-title">
        <h2 id="start-title">Get started</h2>
        <ol>
          <li>
            <strong>With a terminal:</strong> run <code>npx create-contentflurry my-site</code> and
            the admin opens in your browser. <a href="/guides/install">Install guide</a>
          </li>
          <li>
            <strong>Without a terminal:</strong> let Claude build your site and put it online for
            you. <a href="/guides/build-with-claude">Step by step</a>
          </li>
          <li>
            <strong>Coming from WordPress:</strong> import from your site's address or its export
            file. <a href="/guides/import-from-wordpress">Import guide</a>
          </li>
        </ol>
        <p class="note">
          ContentFlurry is an early build, and nobody outside the project has checked its security
          yet. It's ready to try and to build on. Don't rely on it yet for a site where a break-in
          or lost data would hurt, and keep your WordPress backup. It comes “as is”:{" "}
          <a href="/disclaimer">what that means</a>.
        </p>
      </section>
    </>
  );
}
