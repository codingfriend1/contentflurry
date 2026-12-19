import { definePlugin, f, Picture } from "@contentflurry/plugin-sdk";

// Shows the newest posts, as a list the owner can place more than once, each with its own choices.
export default definePlugin({
  name: "latest",
  version: "1.0.0",
  description: "Lists your newest posts wherever you want them.",
  permissions: ["content:read:posts"],
  widgets: {
    list: {
      label: "List",
      areas: ["footer", "*"],
      options: {
        heading: f.text({ label: "Heading", default: "New here", required: true }),
        count: f.number({ label: "How many posts", default: 3, min: 1, max: 10, int: true }),
        showImages: f.boolean({ label: "Show their cover pictures", default: true }),
      },
      render: async ({ widget, content }) => {
        const posts = await content.posts.find({ sort: { publishedAt: -1 }, limit: widget.count });
        return (
          <section class="cf-latest">
            <h2>{widget.heading}</h2>
            <ul>
              {posts.map(({ id, url, title, cover }) => (
                <li key={id}>
                  {widget.showImages && <Picture media={cover} alt="" />}
                  <a href={url ?? ""}>{title}</a>
                </li>
              ))}
            </ul>
          </section>
        );
      },
    },
    hello: {
      label: "Greeting",
      areas: ["top"],
      render: ({ widget }) => `Hello from ${widget.area}`,
    },
  },
});
