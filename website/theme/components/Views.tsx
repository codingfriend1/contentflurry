import type { ComponentChildren } from "preact";

/** One of a few things to look at. Radio buttons switch between them, so it needs no script. */
export const Views = ({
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
