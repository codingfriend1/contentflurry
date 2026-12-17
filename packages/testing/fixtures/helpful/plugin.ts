import {
  definePlugin,
  el,
  type FragmentNode,
  type FragmentRequest,
  type RouteRequest,
} from "@contentflurry/plugin-sdk";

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
    draw: ({ page }: FragmentRequest, { votes }) => {
      if (!page) return "";
      const helped = votes("helped", page.id);
      if (!helped.mine)
        return [
          ask("Did this help?", "helped", { yes: "Yes" }),
          el("p", null, `It helped ${helped.total} people`),
        ];
      if (!votes("why", page.id).mine)
        return ask("What did you like?", "why", { clear: "It was clear", new: "I learned a lot" });
      return el("p", null, "Thank you!");
    },
    answer: ({ form, page }: RouteRequest, { vote }) => {
      for (const name of ["helped", "why"])
        if (form[name]) vote(name, String(page?.id), form[name]);
    },
    hello: () => ({ message: "Hi <there>" }),
    show: ({ form }: RouteRequest) => ({
      show: el("p", { onclick: "x" }, `You typed ${form.text}`),
    }),
  },
});
