/**
 * Image moderation rules: which Sightengine models an image is sent to, and
 * which scores in Sightengine's answer make an image fail.
 *
 * Pure functions only (no Deno or network APIs), so they can be unit tested
 * from the app's Jest suite. imageModeration.ts does the calls, the logging
 * and the storage.
 */

/** One score in Sightengine's answer that fails an image at or above `threshold`. */
export interface ModerationRule {
  /** The Sightengine model that produces the score, e.g. `nudity-2.1`. */
  model: string;
  /** Dotted path to the score in Sightengine's JSON, e.g. `nudity.erotica`. */
  path: string;
  /** Confidence (0-1) at or above which the image is flagged. */
  threshold: number;
  /** Plain words for the reason, used in the summary, e.g. `erotica`. */
  label: string;
}

/**
 * The rules every upload uses unless its caller passes its own. To check for
 * more (gore, weapons, offensive signs...), add rules for that Sightengine
 * model here; it is sent the image automatically. Each extra model costs
 * Sightengine operations.
 */
export const DEFAULT_MODERATION_RULES: readonly ModerationRule[] = [
  { model: 'nudity-2.1', path: 'nudity.sexual_activity', threshold: 0.5, label: 'sexual activity' },
  { model: 'nudity-2.1', path: 'nudity.sexual_display', threshold: 0.5, label: 'sexual display' },
  { model: 'nudity-2.1', path: 'nudity.erotica', threshold: 0.5, label: 'erotica' },
  { model: 'nudity-2.1', path: 'nudity.very_suggestive', threshold: 0.5, label: 'very suggestive' },
];

/** A rule an image broke, with the score Sightengine gave it. */
export interface ModerationFlag {
  label: string;
  path: string;
  score: number;
  threshold: number;
}

/** The Sightengine `models` parameter for these rules: each model once, comma separated. */
export function modelsFor(rules: readonly ModerationRule[]): string {
  return [...new Set(rules.map((rule) => rule.model))].join(',');
}

/** Reads the number at a dotted path in a JSON value; undefined if there is none. */
function scoreAt(value: unknown, path: string): number | undefined {
  let current: unknown = value;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'number' ? current : undefined;
}

/**
 * The rules a Sightengine answer breaks, highest score first. An empty list
 * means the image passed. A score missing from the answer breaks no rule.
 */
export function evaluateModeration(response: unknown, rules: readonly ModerationRule[]): ModerationFlag[] {
  const flags: ModerationFlag[] = [];
  for (const rule of rules) {
    const score = scoreAt(response, rule.path);
    if (score !== undefined && score >= rule.threshold) {
      flags.push({ label: rule.label, path: rule.path, score, threshold: rule.threshold });
    }
  }
  return flags.sort((a, b) => b.score - a.score);
}

/** How a moderation check ended. `error` means the image was never judged. */
export type ModerationVerdict = 'passed' | 'flagged' | 'error';

/**
 * The plain-words result stored with each upload attempt, e.g. `Passed`,
 * `Flagged: erotica (0.82), very suggestive (0.61)` or
 * `Not checked: Sightengine answered with status 500`.
 */
export function summarizeModeration(
  verdict: ModerationVerdict,
  flags: readonly ModerationFlag[],
  errorReason?: string,
): string {
  if (verdict === 'passed') return 'Passed';
  if (verdict === 'flagged') {
    return `Flagged: ${flags.map((flag) => `${flag.label} (${flag.score.toFixed(2)})`).join(', ')}`;
  }
  return `Not checked: ${errorReason ?? 'unknown error'}`;
}

/** Longest upload source (page name) stored. */
const MAX_SOURCE_LENGTH = 64;

/**
 * The page an upload came from, as the app sent it: trimmed, at most 64
 * characters of letters, digits, spaces and `_ . / : -`. Anything else, or
 * nothing (app versions before this was sent), reads as `unknown`.
 */
export function readUploadSource(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const trimmed = value.trim().slice(0, MAX_SOURCE_LENGTH);
  return /^[\w .\/:-]+$/.test(trimmed) ? trimmed : 'unknown';
}
