import AsyncStorage from '@react-native-async-storage/async-storage';
import { RELEASE_NOTES, ReleaseNote } from '../constants/releaseNotes';
import { WhatsNewService, noteToShowOnLaunch } from './WhatsNewService';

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

describe('noteToShowOnLaunch', () => {
  it('shows the installed version once after an update', () => {
    expect(noteToShowOnLaunch('1.0.15', '1.0.14', notes)?.title).toBe('New');
  });

  it('shows it to someone upgrading from a version that never stored a seen version', () => {
    expect(noteToShowOnLaunch('1.0.15', null, notes)?.title).toBe('New');
  });

  it('does not show again once seen', () => {
    expect(noteToShowOnLaunch('1.0.15', '1.0.15', notes)).toBeNull();
  });

  it('shows nothing for a version without notes', () => {
    expect(noteToShowOnLaunch('1.0.16', '1.0.15', notes)).toBeNull();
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

  it('is newest first with unique versions, real dates and at least one highlight each', () => {
    RELEASE_NOTES.forEach((note, i) => {
      expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(new Date(note.date).getTime())).toBe(false);
      expect(note.highlights.length).toBeGreaterThan(0);
      if (i > 0) {
        const prev = RELEASE_NOTES[i - 1];
        expect(compareVersions(prev.version, note.version)).toBeGreaterThan(0);
        expect(prev.date >= note.date).toBe(true);
      }
    });
  });
});
