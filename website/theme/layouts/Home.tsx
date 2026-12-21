import { type LayoutProps, type MediaData, RichText } from "@contentflurry/theme-sdk";
import type { ComponentChildren } from "preact";
import { demo, repo } from "../components/data.ts";
import { code, reasons } from "../components/pitch.ts";

/** One of a few things to look at. Radio buttons switch between them, so it needs no script. */
const Views = ({
  name,
  label,
  views,
}: {
  name: string;
  label: string;
  views: { tab: string; says: string; body: ComponentChildren }[];
}) => (
  <fieldset class="views">
    <legend class="visually-hidden">{label}</legend>
    {views.map(({ tab }, i) => (
      <label key={tab} class="tab">
        <input type="radio" name={name} value={i} checked={i === 0} />
        {tab}
      </label>
    ))}
    {views.map(({ tab, says, body }) => (
      <div key={tab} class="view">
        {body}
        <p>{says}</p>
      </div>
    ))}
  </fieldset>
);

const Picture = ({ image }: { image: MediaData | null }) =>
  image ? (
    <img
      src={image.url}
      srcset={image.srcset || undefined}
      sizes="(max-width: 60rem) 100vw, 38rem"
      width={image.width}
      height={image.height}
      alt={image.alt}
    />
  ) : null;

/** The whole pitch on one screen, for people who write code and people who work with Claude. */
export function Home({ options, media }: LayoutProps) {
  return (
    <div class="wrap">
      <h1>
        <span>ContentFlurry</span> A WordPress alternative built with security in mind.
      </h1>
      <fieldset class="path">
        <legend class="visually-hidden">What describes you?</legend>
        <label>
          <input type="radio" name="path" value="code" checked />I write code
        </label>
        <label>
          <input type="radio" name="path" value="claude" />I work with Claude
        </label>
      </fieldset>

      <section class="way for-code" aria-label="For developers">
        <div>
          <p class="lede">
            Describe your content, draw it with Preact, and add features in single-file plugins.
            Sign-in, roles, backups and an admin are already built.
          </p>
          <p class="actions">
            <a class="button primary" href="/docs/learn-in-20-minutes">
              Learn it in 20 minutes
            </a>
            <a class="button" href={repo}>
              View on GitHub
            </a>
          </p>
          <pre class="command">
            <code>npx create-contentflurry my-site</code>
          </pre>
          <p class="muted">
            Or <a href={demo}>try the admin first</a>, with no install.
          </p>
        </div>
        <Views
          name="code"
          label="Examples"
          views={code.map(({ file, says, language, text }) => ({
            tab: file,
            says,
            body: (
              <RichText
                value={{
                  type: "doc",
                  content: [
                    { type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] },
                  ],
                }}
              />
            ),
          }))}
        />
      </section>

      <section class="way for-claude" aria-label="For everyone else">
        <div>
          <p class="lede">
            Tell Claude what you'd like, and it builds your website and helps you put it online. You
            write and change your pages in a calm editor. No code needed.
          </p>
          <p class="actions">
            <a class="button primary" href="/guides/build-with-claude">
              Build my site
            </a>
            <a class="button" href="/guides/use-cases">
              See what it's good for
            </a>
          </p>
          <p class="muted">
            <a href={demo}>Try the admin</a> in a private copy of a sample site, with no sign-up.
            Have a WordPress site? <a href="/guides/import-from-wordpress">Bring it with you</a>.
          </p>
        </div>
        <Views
          name="claude"
          label="Pictures"
          views={[
            {
              tab: "Watch",
              says: "Writing a post and publishing it, in the demo. 28 seconds, no sound.",
              body: (
                <video
                  src="/video/write-and-publish.mp4"
                  poster="/video/write-and-publish.jpg"
                  width={1280}
                  height={800}
                  controls
                  muted
                  playsinline
                  preload="none"
                >
                  <a href="/video/write-and-publish.mp4">Watch the video</a>
                </video>
              ),
            },
            {
              tab: "Your site",
              says: "A made-up blog that Claude built by following our guide.",
              body: <Picture image={media.get(options.site)} />,
            },
            {
              tab: "Your editor",
              says: "Write, preview, and publish when you're ready.",
              body: <Picture image={media.get(options.editor)} />,
            },
            {
              tab: "Your posts",
              says: "Find anything, also when there are hundreds.",
              body: <Picture image={media.get(options.posts)} />,
            },
          ]}
        />
      </section>

      <ul class="reasons">
        {reasons.map(({ title, text, link }) => (
          <li key={link}>
            <a href={link}>{title}</a>
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
