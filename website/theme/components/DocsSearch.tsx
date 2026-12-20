import { Interactive } from "@contentflurry/theme-sdk";

/** Looks through every page, heading and call as someone types. It runs in their browser. */
export const DocsSearch = () => (
  <div class="docs-search">
    <Interactive part="search" title="Search the docs" height={48} />
  </div>
);
