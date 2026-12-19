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
  votes: { helped: { label: "People it helped" } },
  polls: { why: { label: "What did you like?", choices: ["clear", "new"] } },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, user, insights, actions }) => {
        if (!doc) return null;
        const to = actions.answer;
        if (!(await user.voted(doc.id))) {
          const { votes } = await insights.get(doc.id);
          return (
            <>
              <Ask text="Did this help?" name="helped" to={to} answers={{ yes: "Yes" }} />
              <p>It helped {votes.helped} people</p>
            </>
          );
        }
        if (!(await user.polled(doc.id)))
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
    answer: async ({ req, doc, user }) => {
      const { helped, why } = req.form();
      if (!doc) return;
      if (helped) await user.vote(doc.id);
      if (why) await user.poll(doc.id, why);
    },
    hello: () => ({ message: "Hi <there>" }),
    // What's typed is only ever text.
    show: ({ req }) => ({ show: <p style="color: red">You typed {req.form().text}</p> }),
  },
});
