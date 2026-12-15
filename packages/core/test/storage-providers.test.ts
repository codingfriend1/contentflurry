import { describe, expect, it } from "vitest";
import { checkStorage, type StorageProviderId, storageProviderOf } from "../src/index.ts";

const account = "ab12".repeat(8);
const id = "c".repeat(32);
const secret = "d".repeat(64);
const r2 = {
  endpoint: `https://${account}.r2.cloudflarestorage.com`,
  bucket: "my-backups",
  accessKey: id,
  secretKey: secret,
};
const b2 = {
  endpoint: "s3.us-west-004.backblazeb2.com",
  bucket: "my-backups",
  accessKey: "004a1b2c3d4e5f60000000001",
  secretKey: "K004abcdefghijklmnopqrstuvwxyz1",
};
const s3 = {
  endpoint: "",
  region: "eu-west-1",
  bucket: "my-backups",
  accessKey: "AKIAIOSFODNN7EXAMPLE",
  secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

describe("checking storage settings", () => {
  it("takes each provider's own values, and puts harmless slips right", () => {
    for (const [provider, typed, endpoint, region] of [
      ["r2", r2, r2.endpoint, "auto"],
      ["r2", { ...r2, endpoint: ` ${r2.endpoint}/my-backups/ `, bucket: "" }, r2.endpoint, "auto"],
      ["r2", { ...r2, endpoint: account, accessKey: ` ${id}\n` }, r2.endpoint, "auto"],
      [
        "r2",
        { ...r2, endpoint: `${account}.eu.r2.cloudflarestorage.com` },
        `https://${account}.eu.r2.cloudflarestorage.com`,
        "auto",
      ],
      ["b2", b2, "https://s3.us-west-004.backblazeb2.com", "us-west-004"],
      [
        "b2",
        { ...b2, endpoint: "https://my-backups.s3.us-west-004.backblazeb2.com", bucket: "" },
        "https://s3.us-west-004.backblazeb2.com",
        "us-west-004",
      ],
      ["s3", s3, "https://s3.eu-west-1.amazonaws.com", "eu-west-1"],
      [
        "other",
        { ...b2, endpoint: "https://storage.example:9000", accessKey: "me" },
        "https://storage.example:9000",
        "us-east-1",
      ],
    ] as const) {
      const { settings, problems } = checkStorage(typed, provider);
      expect(problems).toEqual({});
      expect(settings).toMatchObject({ endpoint, region, bucket: "my-backups" });
      expect(settings.accessKey).toBe(typed.accessKey.trim());
      // The same without being told which provider it is, as the command for a lost site does.
      expect(checkStorage(settings).problems).toEqual({});
      expect(storageProviderOf(settings.endpoint)).toBe(provider);
    }
  });

  it("says which value is in the wrong box, or what's wrong with it", () => {
    for (const [provider, typed, box, words] of [
      ["r2", { ...r2, accessKey: account }, "accessKey", "your account's ID"],
      ["r2", { ...r2, accessKey: secret, secretKey: "" }, "accessKey", "looks like the Secret"],
      ["r2", { ...r2, accessKey: "e".repeat(40) }, "accessKey", "40 characters"],
      ["r2", { ...r2, secretKey: "e".repeat(40) }, "secretKey", "create a new token"],
      ["r2", { ...r2, secretKey: id }, "secretKey", "same as the Access Key ID"],
      ["r2", { ...r2, endpoint: "https://pub-1.r2.dev" }, "endpoint", "public address"],
      ["r2", { ...r2, endpoint: `${r2.endpoint}/other` }, "endpoint", "Check which is right"],
      ["r2", { ...r2, endpoint: "abc.r2.cloudflarestorage.com" }, "endpoint", "has 3"],
      ["r2", { ...r2, endpoint: "" }, "endpoint", "Paste the address"],
      ["r2", { ...r2, bucket: "My Backups" }, "bucket", "only small letters"],
      ["b2", { ...b2, accessKey: b2.secretKey, secretKey: "" }, "accessKey", "applicationKey"],
      ["b2", { ...b2, accessKey: "a1b2c3d4e5f6" }, "accessKey", "master key"],
      ["b2", { ...b2, endpoint: "https://www.backblaze.com" }, "endpoint", "Endpoint"],
      ["s3", { ...s3, accessKey: "ASIAIOSFODNN7EXAMPLE" }, "accessKey", "temporary"],
      ["s3", { ...s3, accessKey: s3.secretKey, secretKey: "" }, "accessKey", "looks like"],
      ["s3", { ...s3, region: "Ireland" }, "region", "eu-west-1"],
      ["s3", { ...s3, region: "" }, "region", "Choose the region"],
      ["other", { ...b2, endpoint: "http://s3.example.com" }, "endpoint", "https://"],
      ["other", { ...b2, endpoint: "https://me:pw@s3.example.com" }, "endpoint", "extra parts"],
      ["other", { ...b2, endpoint: "https://192.168.1.4" }, "endpoint", "private network"],
      ["other", { ...b2, endpoint: "https://s3.example.com", accessKey: "" }, "accessKey", "Paste"],
    ] as [StorageProviderId, typeof r2, string, string][]) {
      const { problems } = checkStorage(typed, provider);
      expect(Object.keys(problems), words).toEqual([box]);
      expect(Object.values(problems)[0]).toContain(words);
    }
  });
});
