import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";

/**
 * Backups are locked in the age file format (age-encryption.org/v1) with X25519 keys, by the reference
 * library its author wrote. Whoever holds the recipient ("age1…") can lock a file, and only the
 * identity ("AGE-SECRET-KEY-1…") opens it. A published format means a backup can be opened with the
 * `age` program, without ContentFlurry.
 */
const identityStart = "AGE-SECRET-KEY-1";

/** A file that can't be opened: another key, or it was changed or cut short. */
export class AgeError extends Error {}

export interface AgeKeys {
  /** Locks files. Not secret, but worth keeping private: with it someone could make a fake one. */
  recipient: string;
  /** Opens them. */
  identity: string;
}

export async function newAgeKeys(): Promise<AgeKeys> {
  const identity = await generateX25519Identity();
  return { identity, recipient: await identityToRecipient(identity) };
}

/**
 * The recipient that goes with an identity, or null if what was typed isn't one. Spaces and line
 * breaks are left out, since a key copied from a page or an email often has some.
 */
export async function recipientOf(typed: string): Promise<string | null> {
  const identity = typed.replace(/\s+/g, "");
  if (!identity.startsWith(identityStart)) return null;
  try {
    return await identityToRecipient(identity);
  } catch {
    return null;
  }
}

export async function* ageEncrypt(
  source: AsyncIterable<Uint8Array>,
  recipient: string,
): AsyncGenerator<Buffer> {
  if (!recipient.startsWith("age1") || recipient.startsWith("age1pq"))
    throw new AgeError("Not an age recipient");
  const encrypter = new Encrypter();
  try {
    encrypter.addRecipient(recipient);
  } catch {
    throw new AgeError("Not an age recipient");
  }
  const { stream, failed } = streamOf(source);
  try {
    for await (const part of await encrypter.encrypt(stream)) yield Buffer.from(part);
  } catch (err) {
    throw failed(err) ?? err;
  }
}

export async function* ageDecrypt(
  source: AsyncIterable<Uint8Array>,
  typed: string,
): AsyncGenerator<Buffer> {
  const identity = typed.replace(/\s+/g, "");
  if (!identity.startsWith(identityStart)) throw new AgeError("Not an age identity");
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const { stream, failed } = streamOf(source);
  try {
    for await (const part of await decrypter.decrypt(stream)) yield Buffer.from(part);
  } catch (err) {
    // What went wrong reading the file stays what it was. Anything else is the library refusing it.
    throw failed(err) ?? new AgeError(err instanceof Error ? err.message : "Not an age file");
  }
}

/**
 * The library reads web streams. `failed` tells an error from reading the source apart from one of the
 * library's own, so a network failure isn't reported as a wrong key.
 */
function streamOf(source: AsyncIterable<Uint8Array>) {
  let fromSource: unknown;
  const watched = async function* () {
    try {
      yield* source;
    } catch (err) {
      fromSource = err;
      throw err;
    }
  };
  const parts = watched();
  return {
    stream: new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await parts.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() {
        await parts.return(undefined);
      },
    }),
    failed: (err: unknown) => (fromSource !== undefined && err === fromSource ? err : undefined),
  };
}
