import { crc32 } from "node:zlib";

/** One file in a zip, stored as it is. It's how WordPress takes a plugin. */
export function zipOf(name: string, text: string): Uint8Array<ArrayBuffer> {
  const path = Buffer.from(name);
  const data = Buffer.from(text);
  // What both headers say about the file: version, flags (names are UTF-8), no compression, a date
  // that's always the same, the checksum, both sizes and how long the name is.
  const about = Buffer.alloc(26);
  about.writeUInt16LE(20, 0);
  about.writeUInt16LE(0x800, 2);
  about.writeUInt16LE(0x21, 8);
  about.writeUInt32LE(crc32(data), 10);
  about.writeUInt32LE(data.length, 14);
  about.writeUInt32LE(data.length, 18);
  about.writeUInt16LE(path.length, 22);
  const local = Buffer.concat([Buffer.from("PK\x03\x04"), about, path, data]);
  const made = Buffer.alloc(2);
  made.writeUInt16LE(20);
  const central = Buffer.concat([Buffer.from("PK\x01\x02"), made, about, Buffer.alloc(14), path]);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(1, 4);
  end.writeUInt16LE(1, 6);
  end.writeUInt32LE(central.length, 8);
  end.writeUInt32LE(local.length, 12);
  return new Uint8Array(Buffer.concat([local, central, Buffer.from("PK\x05\x06"), end]));
}
