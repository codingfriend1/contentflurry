# Text

Formatted text as Markdown, as a document and as safe HTML.

```ts
import { cleanHtml, docToMarkdown, htmlToText, markdownToDoc } from "@contentflurry/text";

const doc = markdownToDoc("Some **bold** words"); // ProseMirror JSON, ready to store
docToMarkdown(doc); // "Some **bold** words"

cleanHtml('<p onclick="x()">Hi<script>y()</script></p>'); // "<p>Hi</p>"
htmlToText("<p>Fish &amp; chips</p>"); // "Fish & chips"
```

- **Both ways, unchanged.** What Markdown can say comes back as it was, and equal text always gives an equal document. [`markdown.ts`](src/markdown.ts) lists every kind of block.
- **HTML in Markdown is only text.** The one exception is a fenced `html-block`, which is kept as it was written. Clean it each time it's shown.
- **Cleaning copies nothing through.** [`html.ts`](src/html.ts) reads the HTML and writes a new piece with only the elements and attributes on its list, so anything unknown is left out. Scripts, styles and event handlers never are on it, and another site's frame becomes a link.
- **Colors for code.** `codeParts(code, "ts")` from `@contentflurry/text/code` says which words are a comment, a string or a keyword. It never changes the text, and a sandbox can load it too.
- **Videos.** [`video.ts`](src/video.ts) knows every form of a YouTube or Vimeo address, and their players that keep the least about who watches. It imports nothing, so a browser can use it: `import { videoEmbed } from "@contentflurry/text/video"`.
