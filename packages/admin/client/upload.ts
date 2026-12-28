// Sending pictures and PDFs to the library, one at a time with a progress bar each, so one that's refused
// doesn't take the others with it. Used by the Media page and the editor's chooser.
/** An image, or a PDF, whose `alt` is its title. */
export interface LibraryImage {
  id: string;
  url: string;
  alt: string;
  caption: string;
  filename: string;
  mime: string;
}
type Added = LibraryImage & { already: boolean };

const maxBytes = 25 * 1024 * 1024;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text });

const send = (file: File, token: string, folder: string, progress: (part: number) => void) =>
  new Promise<Added>((resolve, reject) => {
    const body = new FormData();
    body.append("_csrf", token);
    body.append("files", file);
    if (folder) body.append("folder", folder);
    const request = new XMLHttpRequest();
    request.open("POST", "/admin/media/upload");
    request.setRequestHeader("Accept", "application/json");
    request.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) progress(e.loaded / e.total);
    });
    request.addEventListener("error", () =>
      reject(new Error("It didn't reach your site. Check your connection, then try again.")),
    );
    request.addEventListener("load", () => {
      try {
        const answer = JSON.parse(request.responseText) as {
          added?: Added[];
          failed?: { why: string }[];
        };
        const [added] = answer.added ?? [];
        if (added) resolve(added);
        else reject(new Error(answer.failed?.[0]?.why ?? "It couldn't be added. Try again."));
      } catch {
        // Not our answer: most often the sign-in ran out.
        reject(
          new Error(
            "Your site didn't accept it. You may be signed out: reload this page to check.",
          ),
        );
      }
    });
    request.send(body);
  });

/** A small drawing of the file itself. Drawn on a canvas, so the page's rules on images stay strict. */
const draw = async (file: File, canvas: HTMLCanvasElement) => {
  try {
    const picture = await createImageBitmap(file, { resizeWidth: 160, resizeQuality: "medium" });
    canvas.width = picture.width;
    canvas.height = picture.height;
    canvas.getContext("2d")?.drawImage(picture, 0, 0);
    picture.close();
  } catch {
    // Not something the browser can draw; a PDF has no picture, and the server says why if it isn't either.
  }
};

/** Upload files, showing each in `list`. Gives back the ones that arrived. */
export const uploadAll = async (files: File[], token: string, list: HTMLElement, folder = "") => {
  const added: Added[] = [];
  list.hidden = false;
  const waiting = files.map((file) => {
    const row = el("li", "uploading");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const words = el("div", "upload-words");
    const status = el("span", "muted", "Waiting");
    status.setAttribute("role", "status");
    const bar = document.createElement("progress");
    bar.max = 1;
    bar.value = 0;
    bar.setAttribute("aria-label", `Uploading ${file.name}`);
    words.append(el("strong", "", file.name), status, bar);
    row.append(canvas, words);
    list.append(row);
    return { file, row, canvas, status, bar };
  });
  const next = async (): Promise<void> => {
    const job = waiting.shift();
    if (!job) return;
    const { file, row, canvas, status, bar } = job;
    const attempt = async (): Promise<void> => {
      row.classList.remove("failed");
      row.querySelectorAll("button").forEach((b) => {
        b.remove();
      });
      bar.hidden = false;
      try {
        if (file.size > maxBytes)
          throw new Error("It's over 25 MB. Make it smaller, then add it again.");
        void draw(file, canvas);
        status.textContent = "Uploading";
        added.push(
          await send(file, token, folder, (part) => {
            bar.value = part;
            // The server is making the smaller copies once everything has arrived.
            if (part === 1) status.textContent = "Getting it ready";
          }),
        );
        row.remove();
      } catch (err) {
        row.classList.add("failed");
        bar.hidden = true;
        status.textContent = (err as Error).message;
        const dismiss = el("button", "quiet", "Dismiss");
        dismiss.type = "button";
        dismiss.setAttribute("aria-label", `Dismiss ${file.name}`);
        dismiss.addEventListener("click", () => {
          row.remove();
          list.hidden = !list.children.length;
        });
        row.append(dismiss);
      }
    };
    await attempt();
    await next();
  };
  // Leaving now would stop the ones that haven't arrived.
  const stay = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", stay);
  await Promise.all([next(), next()]);
  window.removeEventListener("beforeunload", stay);
  list.hidden = !list.children.length;
  return added;
};

/** Let files be dropped on, or pasted into, part of the page. */
export const takeDrops = (on: HTMLElement, where: HTMLElement, take: (files: File[]) => void) => {
  const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
  let depth = 0;
  on.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    where.classList.add("dropping");
  });
  on.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  on.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) where.classList.remove("dropping");
  });
  on.addEventListener("drop", (e) => {
    depth = 0;
    where.classList.remove("dropping");
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    take(files);
  });
  on.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    // Text copied from Word or a web page brings a picture of itself along. The text is what's meant.
    if (!files.length || e.clipboardData?.types.includes("text/plain")) return;
    e.preventDefault();
    take(files);
  });
};
