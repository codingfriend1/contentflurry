export type Plain = string | number | boolean;

/** Ways to compare, as plain data, so a role can keep them. Several in one must all be true. */
export interface Test<T = Plain> {
  oneOf?: readonly T[];
  over?: T;
  under?: T;
  atLeast?: T;
  atMost?: T;
  /** Both ends are included. */
  between?: readonly [T, T];
  not?: T;
  empty?: boolean;
}

/**
 * A test made by one of the functions below. Queries take only these: a visitor can send
 * `{ "over": "" }` where a code belongs, and it must never be read as "anything".
 */
export class Compare<T = Plain> {
  // Type only, so a test for text can't be used where a number belongs.
  declare protected readonly type: T;
  constructor(test: Test<T>) {
    Object.assign(this, test);
  }
}
const compare = <T>(test: Test<T>) => new Compare(test) as Compare<T> & Test<T>;

export const oneOf = <T>(values: readonly T[]) => compare({ oneOf: values });
export const over = <T>(value: T) => compare({ over: value });
export const under = <T>(value: T) => compare({ under: value });
export const atLeast = <T>(value: T) => compare({ atLeast: value });
export const atMost = <T>(value: T) => compare({ atMost: value });
export const between = <T>(from: T, to: T) => compare({ between: [from, to] });
export const not = <T>(value: T) => compare({ not: value });
export const empty = compare<never>({ empty: true });
export const filled = compare<never>({ empty: false });
