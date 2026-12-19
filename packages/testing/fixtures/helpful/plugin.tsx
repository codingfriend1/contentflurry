import { definePlugin } from "@contentflurry/plugin-sdk";

// A question that leads to another one, without a script of its own.
const Ask = (props: {
  text: string;
  name: string;
  to: string | undefined;
  answers: Record<string, string>;
}) => (
  <form action={props.to} method="post">
    <p>{props.text}</p>
    {Object.entries(props.answers).map(([value, label]) => (
      <button
        key={value}
        type="submit"
        id={`${props.name}-${value}`}
        name={props.name}
        value={value}
      >
        {label}
      </button>
    ))}
  </form>
);

export default definePlugin({
  name: "helpful",
  version: "1.0.0",
  description: "Asks whether a post helped, and why.",
  votes: {
    helped: { what: "people it helped" },
    why: { what: "reasons it helped", values: ["clear", "new"] },
  },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: ({ doc, votes, actions }) => {
        if (!doc) return null;
        const helped = votes.get("helped", doc.id);
        const to = actions.answer;
        if (!helped.mine)
          return (
            <>
              <Ask text="Did this help?" name="helped" to={to} answers={{ yes: "Yes" }} />
              <p>It helped {helped.total} people</p>
            </>
          );
        if (!votes.get("why", doc.id).mine)
          return (
            <Ask
              text="What did you like?"
              name="why"
              to={to}
              answers={{ clear: "It was clear", new: "I learned a lot" }}
            />
          );
        return <p>Thank you!</p>;
      },
    },
  },
  actions: {
    answer: ({ req, doc, votes }) => {
      const form = req.form();
      for (const name of ["helped", "why"])
        if (form[name]) votes.set(name, String(doc?.id), form[name]);
    },
    hello: () => ({ message: "Hi <there>" }),
    // What's typed is only ever text.
    show: ({ req }) => ({ show: <p style="color: red">You typed {req.form().text}</p> }),
  },
});
