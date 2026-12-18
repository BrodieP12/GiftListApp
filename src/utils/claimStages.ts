/**
 * Wording and dates for claim stages (Reserved, Bought, Delivered; see
 * `ItemClaim`). Shared by the list row and the item sheet. Only ever used
 * for people buying: the list owner never sees claims.
 */
import { ClaimStage, ItemClaim } from '../types/models';

/** The stages in order. */
export const CLAIM_STAGES: ClaimStage[] = ['reserved', 'bought', 'delivered'];

export const STAGE_LABELS: Record<ClaimStage, string> = {
  reserved: 'Reserved',
  bought: 'Bought',
  delivered: 'Delivered',
};

/** Days after reserving that an unbought reservation gets its reminder, and is released. */
export const REMIND_AFTER_DAYS = 10;
export const RELEASE_AFTER_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The claim's stage, treating claims from before stages as Reserved. */
export function stageOf(claim: Pick<ItemClaim, 'stage'> | null | undefined): ClaimStage {
  return claim?.stage ?? 'reserved';
}

/** The stage after this one, or null once delivered. */
export function nextStage(stage: ClaimStage): ClaimStage | null {
  const i = CLAIM_STAGES.indexOf(stage);
  return i < CLAIM_STAGES.length - 1 ? CLAIM_STAGES[i + 1] : null;
}

/**
 * One line saying where a claimed gift has got, e.g. "Reserved by you",
 * "Reserved by Jordan · not bought yet", "Bought by Mum" or "Delivered".
 * `claimerName` is left out when unknown.
 */
export function claimStatusText(claim: ItemClaim, currentUserId: string, claimerName?: string | null): string {
  const mine = claim.claimedBy === currentUserId;
  const who = mine ? 'you' : claimerName?.trim() || null;
  switch (stageOf(claim)) {
    case 'delivered':
      return 'Delivered';
    case 'bought':
      return who ? `Bought by ${who}` : 'Bought';
    default:
      if (mine) return 'Reserved by you';
      return who ? `Reserved by ${who} · not bought yet` : 'Reserved · not bought yet';
  }
}

/** When an unbought reservation is released, or null if it never is. */
export function releaseDate(claim: ItemClaim): Date | null {
  if (!claim.autoRelease || stageOf(claim) !== 'reserved' || !claim.claimedAt) return null;
  const at = Date.parse(claim.claimedAt);
  return Number.isNaN(at) ? null : new Date(at + RELEASE_AFTER_DAYS * DAY_MS);
}

/** A short date such as "Dec 28". */
export function shortDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** When the claim reached a stage, if it has. */
export function stageReachedAt(claim: ItemClaim, stage: ClaimStage): string | null {
  if (stage === 'reserved') return claim.claimedAt;
  if (stage === 'bought') return claim.boughtAt ?? null;
  return claim.deliveredAt ?? null;
}

/** What the person who reserved it is told about the stage it's at. */
export function stageHint(claim: ItemClaim): string {
  switch (stageOf(claim)) {
    case 'delivered':
      return 'The list owner got an “A gift for you has arrived” notification. It doesn’t say what or from whom.';
    case 'bought':
      return 'Other givers now see Bought, so nobody buys it twice. Mark it delivered when it arrives.';
    default: {
      const release = releaseDate(claim);
      if (!release) return 'Other givers see this as Reserved. Mark it bought once you’ve got it.';
      const remind = new Date(release.getTime() - (RELEASE_AFTER_DAYS - REMIND_AFTER_DAYS) * DAY_MS);
      return `Other givers see this as Reserved. If you haven’t bought it by ${shortDate(remind)} we’ll remind you once; it’s released on ${shortDate(release)}.`;
    }
  }
}
