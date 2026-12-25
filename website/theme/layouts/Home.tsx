import type { LayoutProps, MediaData } from "@contentflurry/theme-sdk";
import { demo } from "../components/data.ts";
import { reasons } from "../components/pitch.ts";
import { Views } from "../components/Views.tsx";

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

/** The whole pitch on one screen, with one thing to do first and one to try. */
export async function Home({ options, content }: LayoutProps) {
  const picture = (id: unknown) => content.media.get(typeof id === "string" ? id : null);
  const [site, editor, posts] = await Promise.all([
    picture(options.site),
    picture(options.editor),
    picture(options.posts),
  ]);
  return (
    <div class="wrap">
      <h1>
        <span>ContentFlurry</span> A WordPress alternative built with security in mind.
      </h1>
      <div class="pitch">
        <p class="lede">
          Tell Claude what you'd like, and it builds your website and helps you put it online. You
          write and change your pages in a calm editor. No code needed.
        </p>
        <p class="actions">
          <a class="button primary" href="/guides/build-with-claude">
            Build my site
          </a>
          <a class="button" href={demo}>
            Try the admin
          </a>
        </p>
        <p class="muted">
          Do you write code? Start with the <a href="/docs">docs</a>.
        </p>
      </div>
      <Views
        name="pictures"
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
            body: <Picture image={site} />,
          },
          {
            tab: "Your editor",
            says: "Write, preview, and publish when you're ready.",
            body: <Picture image={editor} />,
          },
          {
            tab: "Your posts",
            says: "Find anything, also when there are hundreds.",
            body: <Picture image={posts} />,
          },
        ]}
      />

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
