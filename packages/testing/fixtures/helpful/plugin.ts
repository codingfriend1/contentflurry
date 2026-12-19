import { definePlugin, el, type FragmentNode } from "@contentflurry/plugin-sdk";

// A question that leads to another one, without a script of its own.
const ask = (text: string, name: string, answers: Record<string, string>): FragmentNode =>
  el(
    "form",
    { action: "/_p/helpful/answer", method: "post" },
    el("p", null, text),
    ...Object.entries(answers).map(([value, label]) =>
      el("button", { type: "submit", id: `${name}-${value}`, name, value }, label),
    ),
  );

export default definePlugin({
  name: "helpful",
  version: "1.0.0",
  description: "Asks whether a post helped, and why.",
  votes: {
    helped: { what: "people it helped" },
    why: { what: "reasons it helped", values: ["clear", "new"] },
  },
  fragments: { "article.end": { run: "draw", answers: true } },
  routes: { answer: "answer", hello: "hello", show: "show" },
  handlers: {
    draw: ({ doc, votes }) => {
      if (!doc) return "";
      const helped = votes.get("helped", doc.id);
      if (!helped.mine)
        return [
          ask("Did this help?", "helped", { yes: "Yes" }),
          el("p", null, `It helped ${helped.total} people`),
        ];
      if (!votes.get("why", doc.id).mine)
        return ask("What did you like?", "why", { clear: "It was clear", new: "I learned a lot" });
      return el("p", null, "Thank you!");
    },
    answer: ({ req, doc, votes }) => {
      const form = req.form();
      for (const name of ["helped", "why"])
        if (form[name]) votes.set(name, String(doc?.id), form[name]);
    },
    hello: () => ({ message: "Hi <there>" }),
    show: ({ req }) => ({
      show: el("p", { onclick: "x" }, `You typed ${req.form().text}`),
    }),
  },
});
