jest.mock('../config/posthog', () => ({
  posthog: { optIn: jest.fn(), optOut: jest.fn(), capture: jest.fn() },
}));

import { posthog } from '../config/posthog';
import { AnalyticsConsent, MAX_PENDING_EVENTS, mayTrack } from './AnalyticsConsent';
import { User } from '../types/models';

const ph = posthog as unknown as Record<string, jest.Mock>;
const adult = { uid: 'a', minorProtection: { isMinor: false, parentEmail: '' } } as User;
const child = { uid: 'c', minorProtection: { isMinor: true, parentEmail: 'p@example.com' } } as User;
const optedOut = { ...adult, analyticsOptOut: true } as User;

beforeEach(() => {
  AnalyticsConsent.pause();
  jest.clearAllMocks();
});

describe('mayTrack', () => {
  it('tracks only signed-in accounts over 13 that left sharing on', () => {
    expect(mayTrack(adult)).toBe(true);
    expect(mayTrack(child)).toBe(false);
    expect(mayTrack({ ...child, analyticsOptOut: false })).toBe(false);
    expect(mayTrack(optedOut)).toBe(false);
    expect(mayTrack(null)).toBe(false);
  });
});

describe('AnalyticsConsent', () => {
  it('holds events until the profile is known, then sends them for an adult', () => {
    AnalyticsConsent.capture('logged_in');
    expect(ph.capture).not.toHaveBeenCalled();

    AnalyticsConsent.apply(adult);
    expect(ph.optIn).toHaveBeenCalled();
    expect(ph.capture).toHaveBeenCalledWith('logged_in', undefined);
  });

  it("switches tracking off and drops held events for a child's account", () => {
    AnalyticsConsent.capture('signed_up');
    AnalyticsConsent.apply(child);
    expect(ph.optOut).toHaveBeenCalled();
    expect(ph.optIn).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it('switches tracking off for someone who turned it off', () => {
    AnalyticsConsent.capture('logged_in');
    AnalyticsConsent.apply(optedOut);
    expect(ph.optOut).toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it('sends straight away once decided, and holds again after pausing', () => {
    AnalyticsConsent.apply(adult);
    AnalyticsConsent.capture('logged_out');
    expect(ph.capture).toHaveBeenCalledWith('logged_out', undefined);

    ph.capture.mockClear();
    AnalyticsConsent.pause();
    AnalyticsConsent.capture('password_reset_requested');
    AnalyticsConsent.pause();
    AnalyticsConsent.apply(adult);
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it('holds at most MAX_PENDING_EVENTS events', () => {
    for (let i = 0; i < MAX_PENDING_EVENTS + 5; i++) AnalyticsConsent.capture(`e${i}`);
    AnalyticsConsent.apply(adult);
    expect(ph.capture).toHaveBeenCalledTimes(MAX_PENDING_EVENTS);
  });

  it('treats signing out (no profile) as a pause', () => {
    AnalyticsConsent.apply(null);
    expect(ph.optOut).toHaveBeenCalled();
  });
});
