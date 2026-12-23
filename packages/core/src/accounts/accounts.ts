import { EmailCodes, SignIns } from "@contentflurry/authentication";
import { hashToken } from "../data/broker/helpers.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";

type Without<T, K extends string> = Omit<T, K>;

/** Signing in for one list of people, with the site's hash of tokens. */
export const signInsFor = (options: Without<ConstructorParameters<typeof SignIns>[0], "hash">) =>
  new SignIns({ ...options, hash: hashToken });

/** Codes and links by email for one list of people, refused with the site's error codes. */
export const emailCodesFor = (
  options: Without<ConstructorParameters<typeof EmailCodes>[0], "hash" | "refuse">,
) =>
  new EmailCodes({
    ...options,
    hash: hashToken,
    refuse: (why, wait = "a while") =>
      why === "wrong"
        ? new ContentFlurryError("CF-MEM001", {})
        : why === "gone"
          ? new ContentFlurryError("CF-MEM002", {})
          : new ContentFlurryError("CF-MEM003", { wait }),
  });
