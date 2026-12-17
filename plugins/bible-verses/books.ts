/** A book of the Bible: its code, how many chapters it has, its name, and other ways people write it. */
export interface Book {
  code: string;
  chapters: number;
  name: string;
}

const list = `
GEN 50 Genesis, Gen, Gn
EXO 40 Exodus, Exod, Exo, Ex
LEV 27 Leviticus, Lev, Lv
NUM 36 Numbers, Num, Nm
DEU 34 Deuteronomy, Deut, Deu, Dt
JOS 24 Joshua, Josh, Jos
JDG 21 Judges, Judg, Jdg
RUT 4 Ruth, Rut
1SA 31 1 Samuel, Sam, Sa
2SA 24 2 Samuel, Sam, Sa
1KI 22 1 Kings, Kgs, Ki
2KI 25 2 Kings, Kgs, Ki
1CH 29 1 Chronicles, Chron, Chr, Ch
2CH 36 2 Chronicles, Chron, Chr, Ch
EZR 10 Ezra, Ezr
NEH 13 Nehemiah, Neh
EST 10 Esther, Esth, Est
JOB 42 Job
PSA 150 Psalm, Psalms, Psa, Pss, Ps
PRO 31 Proverbs, Prov, Pro, Prv
ECC 12 Ecclesiastes, Eccles, Eccl, Ecc
SNG 8 Song of Solomon, Song of Songs, Song
ISA 66 Isaiah, Isa
JER 52 Jeremiah, Jer
LAM 5 Lamentations, Lam
EZK 48 Ezekiel, Ezek, Eze
DAN 12 Daniel, Dan, Dn
HOS 14 Hosea, Hos
JOL 3 Joel
AMO 9 Amos
OBA 1 Obadiah, Obad
JON 4 Jonah, Jon
MIC 7 Micah, Mic
NAM 3 Nahum, Nah
HAB 3 Habakkuk, Hab
ZEP 3 Zephaniah, Zeph
HAG 2 Haggai, Hag
ZEC 14 Zechariah, Zech
MAL 4 Malachi, Mal
MAT 28 Matthew, Matt, Mat, Mt
MRK 16 Mark, Mrk, Mk
LUK 24 Luke, Luk, Lk
JHN 21 John, Jhn, Jn
ACT 28 Acts
ROM 16 Romans, Rom
1CO 16 1 Corinthians, Cor, Co
2CO 13 2 Corinthians, Cor, Co
GAL 6 Galatians, Gal
EPH 6 Ephesians, Eph
PHP 4 Philippians, Phil, Php
COL 4 Colossians, Col
1TH 5 1 Thessalonians, Thess, Thes, Th
2TH 3 2 Thessalonians, Thess, Thes, Th
1TI 6 1 Timothy, Tim, Ti
2TI 4 2 Timothy, Tim, Ti
TIT 3 Titus, Tit
PHM 1 Philemon, Philem, Phlm
HEB 13 Hebrews, Heb
JAS 5 James, Jas
1PE 5 1 Peter, Pet, Pt
2PE 3 2 Peter, Pet, Pt
1JN 5 1 John, Jhn, Jn
2JN 1 2 John, Jhn, Jn
3JN 1 3 John, Jhn, Jn
JUD 1 Jude
REV 22 Revelation, Revelations, Rev`;

const byWords = new Map<string, Book>();
export const books: Book[] = list
  .trim()
  .split("\n")
  .map((line) => {
    const [, code = "", chapters, names = ""] = /^(\w+) (\d+) (.+)$/.exec(line) ?? [];
    const [name = "", ...others] = names.split(", ");
    const book = { code, chapters: Number(chapters), name };
    const number = /^\d/.exec(name)?.[0] ?? "";
    for (const words of [name.replace(/^\d /, ""), ...others])
      byWords.set(number + words.toLowerCase(), book);
    return book;
  });

const numbers: Record<string, string> = {
  i: "1",
  ii: "2",
  iii: "3",
  first: "1",
  second: "2",
  third: "3",
};

/** The book people mean by a number, if there is one, and a name: `1`, `II` or `First`, and `Cor`. */
export const bookOf = (number: string | undefined, words: string): Book | undefined => {
  const first = number?.toLowerCase() ?? "";
  return byWords.get((numbers[first] ?? first) + words.toLowerCase().replace(/\s+/g, " "));
};

const pattern = (names: Iterable<string>) =>
  [...new Set(names)]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/ /g, "\\s+"))
    .join("|");
const withNumber = [...byWords.keys()].filter((k) => /^\d/.test(k)).map((k) => k.slice(1));
/** For a regular expression: names that follow a number, and names that don't. */
export const numbered = pattern(withNumber);
export const plain = pattern([...byWords.keys()].filter((k) => !/^\d/.test(k)));
