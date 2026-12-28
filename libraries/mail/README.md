# Mail

Write a message once, as plain parts, and send it through a mail server.

```ts
import { smtpSender } from "@contentflurry/mail";

const send = smtpSender();
const problem = await send(
  { host: "smtp.example.com", port: 465, username: "me@example.com", password, fromName: "Garden", fromAddress: "me@example.com" },
  {
    to: "ana@example.com",
    subject: "Your sign-in link",
    paragraphs: ["Here's the link you asked for. It works for 15 minutes."],
    link: { label: "Sign in", url },
  },
);
if (problem) console.log(problem); // "The mail server didn't accept the user name and password. …"
```

- **One set of words.** `letterBody(letter)` makes the text and the HTML version from the same paragraphs, with a button that also writes its address out. No images, tracking or outside styles. Everything is escaped.
- **Always encrypted.** Port 465 from the start; any other port switches (STARTTLS) before the password is sent, or nothing is sent.
- **Never to this computer.** The server's name is looked up and checked first, then that address is used, so a name can't lead to this computer or its network.
- **Plain problems.** What went wrong comes back as a sentence, such as a refused password or a server that wants a different port. Only the server's codes are logged, never its words, which can repeat addresses.
- **One recipient.** `isMailAddress` takes one plain address and refuses lists, names and line breaks, and `oneLine` keeps a subject to one line.
- **Lists of addresses.** `readAddresses(text)` reads the file another newsletter service exports, whatever it calls its columns, and leaves out everyone who unsubscribed or bounced.
- A one-press unsubscribe header is added when the letter has an `https` `stop` link.

nodemailer loads with the first message sent, since many sites send none.
