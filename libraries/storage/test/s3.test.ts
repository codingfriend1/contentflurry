import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { StorageError, s3, signRequest } from "../src/index.ts";

it("signs requests the way Amazon's example does", async () => {
  // "GET Object", "PUT Object" and "GET Bucket (List Objects)" in Amazon's Signature Version 4 examples.
  const sign = async (request: Partial<Parameters<typeof signRequest>[1]>) =>
    (
      await signRequest(
        {
          region: "us-east-1",
          accessKey: "AKIAIOSFODNN7EXAMPLE",
          secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        },
        { method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/", ...request },
        new Date("2013-05-24T00:00:00Z"),
      )
    ).headers.authorization?.split("Signature=")[1];
  expect(await sign({ path: "/test.txt", headers: { range: "bytes=0-9" } })).toBe(
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  expect(
    await sign({
      method: "PUT",
      path: "/test%24file.text",
      headers: {
        date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
      bodyHash: createHash("sha256").update("Welcome to Amazon S3.").digest("hex"),
    }),
  ).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  expect(await sign({ query: { prefix: "J", "max-keys": "2" } })).toBe(
    "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
  );
});

it("never connects to storage on this computer or its network", async () => {
  const storage = s3({
    endpoint: "http://127.0.0.1:9000",
    region: "auto",
    bucket: "backups",
    accessKey: "key",
    secretKey: "secret",
  });
  const refused = await storage.list("").catch((err: unknown) => err);
  expect(refused).toBeInstanceOf(StorageError);
  expect(refused).toMatchObject({
    kind: "address",
    message: "The address leads to this computer or a private network",
  });
});
