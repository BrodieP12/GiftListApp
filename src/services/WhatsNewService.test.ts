import AsyncStorage from '@react-native-async-storage/async-storage';
import { RELEASE_NOTES, ReleaseNote, noteKey } from '../constants/releaseNotes';
import { WhatsNewService, notesToShowOnLaunch, latestKeyFor } from './WhatsNewService';

const appJson = require('../../app.json');

const notes: ReleaseNote[] = [
  { version: '1.0.15', date: '2026-12-09', title: 'New', highlights: ['a'] },
  { version: '1.0.14', date: '2026-11-26', title: 'Old', highlights: ['b'] },
];

const compareVersions = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

const titles = (shown: ReleaseNote[]) => shown.map((note) => note.title);

describe('notesToShowOnLaunch', () => {
  it('shows the installed version once after an update', () => {
    expect(titles(notesToShowOnLaunch('1.0.15', '1.0.14', notes))).toEqual(['New']);
  });

  it('shows it to someone upgrading from a version that never stored a seen version', () => {
    expect(titles(notesToShowOnLaunch('1.0.15', null, notes))).toEqual(['New']);
  });

  it('does not show again once seen', () => {
    expect(notesToShowOnLaunch('1.0.15', '1.0.15', notes)).toEqual([]);
  });

  it('shows nothing for a version without notes', () => {
    expect(notesToShowOnLaunch('1.0.16', '1.0.15', notes)).toEqual([]);
  });

  describe('with an over-the-air update entry', () => {
    const withUpdate: ReleaseNote[] = [
      { version: '1.0.15', update: 1, date: '2026-12-10', title: 'OTA', highlights: ['c'] },
      ...notes,
    ];

    it('shows only the new entry to someone who saw the version already', () => {
      expect(titles(notesToShowOnLaunch('1.0.15', '1.0.15', withUpdate))).toEqual(['OTA']);
    });

    it('shows every entry for the version to someone arriving from an older one', () => {
      expect(titles(notesToShowOnLaunch('1.0.15', '1.0.14', withUpdate))).toEqual(['OTA', 'New']);
    });

    it('shows nothing once the update entry was seen', () => {
      expect(notesToShowOnLaunch('1.0.15', '1.0.15#1', withUpdate)).toEqual([]);
    });

    it('marks the newest entry as seen', () => {
      expect(latestKeyFor('1.0.15', withUpdate)).toBe('1.0.15#1');
      expect(latestKeyFor('1.0.14', withUpdate)).toBe('1.0.14');
      expect(latestKeyFor('9.9.9', withUpdate)).toBe('9.9.9');
    });
  });
});

describe('WhatsNewService seen version', () => {
  beforeEach(() => AsyncStorage.clear());

  it('remembers the version that was shown', async () => {
    expect(await WhatsNewService.getSeenVersion()).toBeNull();
    await WhatsNewService.markSeen('1.0.15');
    expect(await WhatsNewService.getSeenVersion()).toBe('1.0.15');
  });
});

describe('RELEASE_NOTES', () => {
  it('has notes for the version in app.json, so every release shows its "What\'s new"', () => {
    expect(RELEASE_NOTES.some((note) => note.version === appJson.expo.version)).toBe(true);
  });

  it('is newest first with unique entries, real dates and at least one highlight each', () => {
    expect(new Set(RELEASE_NOTES.map(noteKey)).size).toBe(RELEASE_NOTES.length);
    RELEASE_NOTES.forEach((note, i) => {
      expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(new Date(note.date).getTime())).toBe(false);
      expect(note.highlights.length).toBeGreaterThan(0);
      if (i > 0) {
        const prev = RELEASE_NOTES[i - 1];
        const byVersion = compareVersions(prev.version, note.version);
        // Same version: the over-the-air update entry comes first, numbered up from 1.
        if (byVersion === 0) expect((prev.update ?? 0) - (note.update ?? 0)).toBe(1);
        else expect(byVersion).toBeGreaterThan(0);
        expect(prev.date >= note.date).toBe(true);
      }
    });
  });
});
