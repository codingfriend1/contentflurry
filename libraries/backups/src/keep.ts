/** How many copies made for one reason to keep: the newest, and after those one a week. */
export interface Keep {
  newest: number;
  weeks?: number;
}

/**
 * Which copies are old enough to go, from all of them, newest first. A reason without a rule is kept
 * for good.
 */
export function outdated(
  all: readonly { name: string; createdAt: string; reason: string }[],
  rules: Readonly<Record<string, Keep>>,
): string[] {
  return Object.entries(rules).flatMap(([reason, { newest, weeks = 0 }]) => {
    const kept = new Set<string>();
    return all
      .filter((copy) => copy.reason === reason)
      .slice(newest)
      .filter(({ createdAt }) => {
        const week = weekOf(createdAt);
        if (kept.size >= weeks || kept.has(week)) return true;
        kept.add(week);
        return false;
      })
      .map((copy) => copy.name);
  });
}

/** The Monday a moment's week starts on. */
function weekOf(iso: string): string {
  const d = new Date(iso);
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)),
  );
  return monday.toISOString().slice(0, 10);
}
