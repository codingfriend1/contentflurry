---
title: Show testimonials
section: Examples
order: 70
summary: Kind words from customers, which the owner adds in the admin and the home page shows.
---
**You'll use:** a content type without pages, and a component that finds its own content.

You need a theme of your own. If you don't have one yet, `npx contentflurry new theme starter` makes it.

Describe a testimonial. `drafts: true` means it.s published like a post and themes can show it, though it has no page of its own:

```ts contentflurry.config.ts
import { f } from "@contentflurry/schema";

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: [],
  content: {
    testimonials: {
      label: "Testimonials",
      one: "Testimonial",
      drafts: true,
      titleField: "name",
      fields: {
        name: f.text({ required: true }),
        quote: f.text({ required: true, multiline: true }),
        photo: f.media({ accept: ["image/*"] }),
      },
    },
  },
};
```

Draw them:

```tsx theme/components/Testimonials.tsx
import type { LayoutProps } from "@contentflurry/theme-sdk";

export async function Testimonials({ content }: Pick<LayoutProps, "content">) {
  const all = await content.testimonials.find({ limit: 3 });
  if (all.length === 0) return null;
  // The smallest copy of each photo that's at least 64 pixels wide.
  const photos = await Promise.all(all.map((one) => content.media.get(one.photo, { size: 64 })));

  return (
    <section class="testimonials">
      {all.map((one, i) => {
        const photo = photos[i];
        return (
          <figure key={one.id}>
            {photo && <img src={photo.url} alt="" width={64} height={64} />}
            <blockquote>{one.quote}</blockquote>
            <figcaption>{one.name}</figcaption>
          </figure>
        );
      })}
    </section>
  );
}
```

Put them under your home page as it is now:

```tsx theme/index.tsx
import { defineTheme, type LayoutProps } from "@contentflurry/theme-sdk";
import { Testimonials } from "./components/Testimonials.tsx";
import starter from "./index.original.tsx";

const StarterHome = starter.layouts.home;

function Home(props: LayoutProps) {
  return (
    <>
      <StarterHome {...props} />
      <Testimonials content={props.content} />
    </>
  );
}

export default defineTheme({
  ...starter,
  layouts: { ...starter.layouts, home: Home },
});
```

```css theme/styles.css
.testimonials {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: 1.5rem;
}

.testimonials img {
  border-radius: 50%;
  object-fit: cover;
}
```

Publish a testimonial, and it's on your home page.

**Make it yours:** let the owner put them in order. Add `position: f.int({ indexed: true })`, then `sort: { position: 1 }`.
