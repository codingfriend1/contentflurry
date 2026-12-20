// What a plugin's tests import: `import { assert, test, testPlugin } from "contentflurry/testing"`.
import nodeAssert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test as nodeTest } from "node:test";
import { configFileName, loadConfig } from "@contentflurry/core";
import {
  type TestPlugin,
  type TestPluginOptions,
  testPlugin as testAlone,
} from "@contentflurry/plugins";

export type { TestPlugin, TestPluginOptions };

/**
 * Runs the plugin in `dir` on a small site in memory, with the kinds of content that the site you're in
 * describes in its settings file. Nothing is saved or sent.
 */
export async function testPlugin(
  dir: string,
  options: TestPluginOptions = {},
): Promise<TestPlugin> {
  const site = process.cwd();
  const own = existsSync(`${site}/${configFileName}`) ? (await loadConfig(site)).content : {};
  return testAlone(dir, { ...options, types: { ...own, ...options.types } });
}

declare global {
  interface ImportMeta {
    /** The folder this file is in. */
    dirname: string;
  }
}

type Thrown = RegExp | Error | ((err: unknown) => boolean);

/**
 * The checks tests need most, from Node.js's own `node:assert`. They're spelled out so that a code
 * editor knows them without Node.js's types, which a site doesn't install.
 */
interface Assert {
  ok(value: unknown, message?: string): asserts value;
  equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
  notEqual(actual: unknown, expected: unknown, message?: string): void;
  /** The same for lists and objects, compared by what's in them. */
  deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
  match(text: string, pattern: RegExp, message?: string): void;
  doesNotMatch(text: string, pattern: RegExp, message?: string): void;
  throws(run: () => unknown, expected?: Thrown, message?: string): void;
  rejects(
    run: Promise<unknown> | (() => Promise<unknown>),
    expected?: Thrown,
    message?: string,
  ): Promise<void>;
}

export const assert: Assert = nodeAssert as Assert;

/** Describe what should happen, and check it. */
export const test: (name: string, run: () => unknown) => void = (name, run) => {
  nodeTest(name, async () => {
    await run();
  });
};
