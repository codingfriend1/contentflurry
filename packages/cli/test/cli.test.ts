import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compareVersions, main } from "../src/index.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../testing/fixtures/${name}`, import.meta.url));

async function run(argv: string[], env: Record<string, string> = {}, node = "v24.23.0") {
  const lines: string[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), "cf-doctor-"));
  const code = await main(argv, { CONTENTFLURRY_DATA_DIR: dataDir, ...env }, node, (l) =>
    lines.push(l),
  );
  return { code, output: lines.join("\n") };
}

describe("contentflurry doctor", () => {
  it("passes on a valid fixture site", async () => {
    const { code, output } = await run(["doctor", fixture("basic-site")]);
    expect(code).toBe(0);
    expect(output).toContain("Config: theme @contentflurry/theme-starter; 1 type(s)");
    expect(output).toContain("Everything looks good.");
  });

  it("fails with a code and a fix on an invalid config", async () => {
    const { code, output } = await run(["doctor", fixture("invalid-site")]);
    expect(code).toBe(1);
    expect(output).toContain("CF-CFG003");
    expect(output).toContain("How to fix:");
  });

  it("fails on an old Node.js", async () => {
    const { code, output } = await run(["doctor", fixture("basic-site")], {}, "v20.10.0");
    expect(code).toBe(1);
    expect(output).toContain("CF-SYS001");
  });
});

describe("checks before going live", () => {
  const good = {
    CONTENTFLURRY_SECRET: "Qx7-v2Lr9pZk3mWb8tYc1nHs6dFj0aEu",
    CONTENTFLURRY_PUBLIC_URL: "https://example.com",
  };

  it("refuses to start a live site with no secret or address, and says how to fix it", async () => {
    const { code, output } = await run(["start", fixture("basic-site")]);
    expect(code).toBe(1);
    expect(output).toContain("[error] CONTENTFLURRY_SECRET isn't set");
    expect(output).toContain("[error] CONTENTFLURRY_PUBLIC_URL isn't set");
    expect(output).toContain("contentflurry secret");
    expect(output).toContain("ContentFlurry didn't start");
  });

  it("refuses a guessable secret and an address without HTTPS, and never prints the secret", async () => {
    const { code, output } = await run(["start", fixture("basic-site")], {
      CONTENTFLURRY_SECRET: "changeme",
      CONTENTFLURRY_PUBLIC_URL: "http://example.com",
    });
    expect(code).toBe(1);
    expect(output).toContain("too short or easy to guess");
    expect(output).toContain("doesn't use HTTPS");
    expect(output).toContain("https://example.com");
    expect(output).not.toContain("changeme");
  });

  it("points out misspelled settings and relative data folders", async () => {
    const { output } = await run(["doctor", "--production", fixture("basic-site")], {
      ...good,
      CONTENTFLURY_SECRET: "x",
      CONTENTFLURRY_DATA_DIR: "data",
    });
    expect(output).toContain("CONTENTFLURY_SECRET isn't a setting ContentFlurry knows");
    expect(output).toContain("Did you mean CONTENTFLURRY_SECRET?");
    expect(output).toContain("CONTENTFLURRY_DATA_DIR is a relative path");
  });

  it("asks about disk encryption until someone answers", async () => {
    const doctor = (env: Record<string, string>) =>
      run(["doctor", "--production", fixture("basic-site")], { ...good, ...env });
    expect((await doctor({})).output).toContain("Disk encryption");
    for (const answer of ["yes", "no"]) {
      const { output } = await doctor({ CONTENTFLURRY_DISK_ENCRYPTED: answer });
      expect(output).not.toContain("Disk encryption");
      expect(output).not.toContain("CONTENTFLURRY_DISK_ENCRYPTED");
    }
  });

  it("prints a strong random secret", async () => {
    const { code, output } = await run(["secret"]);
    expect(code).toBe(0);
    expect(output).toMatch(/^[\w-]{43}$/);
  });
});

describe("contentflurry deploy", () => {
  const answers = (...list: string[]) => {
    const asked: string[] = [];
    const ask = async (q: string) => {
      asked.push(q);
      return list.shift() ?? "";
    };
    return { asked, ask };
  };
  const deploy = async (...list: string[]) => {
    const lines: string[] = [];
    const a = answers(...list);
    const code = await main(["deploy", "~/my-site"], {}, "v24.23.0", (l) => lines.push(l), a.ask);
    return { code, output: lines.join("\n"), asked: a.asked };
  };

  it("walks through Node.js hosting and prints checked settings with a fresh secret", async () => {
    const { code, output } = await deploy("2", "example.com", "", "/home/me/site-data");
    expect(code).toBe(0);
    expect(output).toContain("CONTENTFLURRY_PUBLIC_URL=https://example.com");
    expect(output).toMatch(/CONTENTFLURRY_SECRET=[\w-]{43}\n/);
    expect(output).toContain("in place of <your-user>");
    expect(output).toContain("CONTENTFLURRY_DATA_DIR=/home/me/site-data");
    expect(output).toContain("CONTENTFLURRY_HOST=0.0.0.0");
    expect(output).toContain("setup-link ~/my-site");
    expect(output).not.toContain("[error]");
  });

  it("asks again for a choice it doesn't understand, an http address or a relative folder", async () => {
    const { code, output, asked } = await deploy(
      "9",
      "3",
      "http://example.com",
      "https://example.com/",
      "data",
      "/srv/site-data",
    );
    expect(code).toBe(0);
    expect(output).toContain("Please type 1, 2, 3 or 4.");
    expect(output).toContain("Live sites need https://");
    expect(output).toContain("Use a full path that starts with /");
    expect(output).toContain("CONTENTFLURRY_HOST=127.0.0.1");
    expect(output).toContain("reverse_proxy 127.0.0.1:4321");
    expect(asked).toHaveLength(6);
  });

  it("needs no secret for a static export", async () => {
    const { code, output } = await deploy("4", "https://example.com");
    expect(code).toBe(0);
    expect(output).toContain("contentflurry export https://example.com ~/my-site");
    expect(output).not.toContain("CONTENTFLURRY_SECRET=");
  });
});

describe("contentflurry CLI", () => {
  it("rejects unknown commands with CF-CLI001", async () => {
    const { code, output } = await run(["launch"]);
    expect(code).toBe(1);
    expect(output).toContain("CF-CLI001");
  });

  it("prints a one-time owner setup link", async () => {
    const { code, output } = await run(["setup-link", fixture("basic-site")]);
    expect(code).toBe(0);
    expect(output).toMatch(
      /sign in as the owner and add a passkey .*http:\/\/localhost:\d+\/admin\/login\?n=.*next=/,
    );
  });

  it("won't print a link the site would turn away, when its secret is only in the host's settings", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "cf-hosted-"));
    writeFileSync(join(dataDir, "site.db"), "");
    const env = { CONTENTFLURRY_DATA_DIR: dataDir };
    const refused = await run(["setup-link", fixture("basic-site")], env);
    expect(refused.code).toBe(1);
    expect(refused.output).toContain("CF-CLI008");
    expect(existsSync(join(dataDir, "secret.key"))).toBe(false);
  });

  it("prints help", async () => {
    const { code, output } = await run(["help"]);
    expect(code).toBe(0);
    expect(output).toContain("doctor");
  });
});

describe("compareVersions", () => {
  it("orders semver strings", () => {
    expect(compareVersions("v24.23.0", "24.11.0")).toBeGreaterThan(0);
    expect(compareVersions("24.11.0", "24.11.0")).toBe(0);
    expect(compareVersions("v22.1.0", "24.11.0")).toBeLessThan(0);
  });
});

describe("contentflurry import", () => {
  it("brings other content types and custom fields as the admin suggests, and leaves rating counts behind", async () => {
    const folder = mkdtempSync(join(tmpdir(), "cf-import-"));
    writeFileSync(join(folder, "contentflurry.config.ts"), "export default {};");
    const at = "https://old.invalid";
    const meta = (key: string, value: string) =>
      `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value>${value}</wp:meta_value></wp:postmeta>`;
    const item = (id: number, type: string, name: string, more = "") =>
      `<item><title>${name}</title><link>${at}/${type === "posts" ? "blog" : "books"}/${name}/</link><wp:post_id>${id}</wp:post_id><wp:post_date>2024-03-03 17:00:00</wp:post_date><wp:post_name>${name}</wp:post_name><wp:status>publish</wp:status><wp:post_type>${type}</wp:post_type><content:encoded>Hello.</content:encoded>${more}</item>`;
    const xml = join(folder, "export.xml");
    writeFileSync(
      xml,
      `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Old</title><link>${at}</link><wp:base_blog_url>${at}</wp:base_blog_url>
      ${item(1, "posts", "soup", meta("subtitle", "Hot") + meta("rmp_avg_rating", "4.5"))}
      ${item(2, "book", "emma")}
      </channel></rss>`,
    );
    const dataDir = join(folder, "data");
    const { code, output } = await run(["import", xml, folder, "--no-images"], {
      CONTENTFLURRY_DATA_DIR: dataDir,
    });
    expect(output).not.toContain("CF-");
    expect(code).toBe(0);
    expect(output).toContain("a new content type, Book");
    expect(output).toContain(
      "Custom fields that come along, as the admin's import suggests: subtitle.",
    );
    expect(output).toContain("Also 1 book.");
  });
});
