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
  insights: {
    helped: { label: "People it helped", onePer: "browser", likes: true },
    why: { label: "What did you like?", choices: ["clear", "new"], onePer: "browser" },
  },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, insights, actions }) => {
        if (!doc) return null;
        const to = actions.answer;
        if (!(await insights.recorded("helped", { id: doc.id }))) {
          const { helped } = await insights.get(doc.id);
          return (
            <>
              <Ask text="Did this help?" name="helped" to={to} answers={{ yes: "Yes" }} />
              <p>It helped {helped} people</p>
            </>
          );
        }
        if (!(await insights.recorded("why", { id: doc.id })))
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
    answer: async ({ req, doc, insights }) => {
      const { helped, why } = req.form();
      if (!doc) return;
      if (helped) await insights.record("helped", { id: doc.id });
      if (why) await insights.record("why", { id: doc.id, choice: why });
    },
    hello: () => ({ message: "Hi <there>" }),
    // What's typed is only ever text.
    show: ({ req }) => ({ show: <p style="color: red">You typed {req.form().text}</p> }),
  },
});
