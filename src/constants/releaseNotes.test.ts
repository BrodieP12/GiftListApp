import { ALL_RELEASE_NOTES, ReleaseNoteEntry, releaseNotesFor } from './releaseNotes';

const entries: ReleaseNoteEntry[] = [
  {
    version: '2.0.0',
    date: '2027-01-02',
    title: 'Mixed',
    highlights: ['Both', { text: 'Phone only', phoneOnly: true }, 'Also both'],
  },
  { version: '1.9.0', date: '2027-01-01', title: 'Phone only', highlights: [{ text: 'Buzz', phoneOnly: true }] },
];

describe('releaseNotesFor', () => {
  it('shows everything in the phone app', () => {
    const notes = releaseNotesFor('android', entries);
    expect(notes.map((n) => n.highlights)).toEqual([['Both', 'Phone only', 'Also both'], ['Buzz']]);
  });

  it('drops phone-only highlights, and entries left empty, on the web', () => {
    const notes = releaseNotesFor('web', entries);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toEqual({ version: '2.0.0', date: '2027-01-02', title: 'Mixed', highlights: ['Both', 'Also both'] });
  });

  it('leaves the 1.1.0 web notes without sharing from other apps or vibration', () => {
    const web = releaseNotesFor('web').find((n) => n.version === '1.1.0')!;
    const text = web.highlights.join(' ');
    expect(text).not.toMatch(/tap Share, then GiftList|screenshot|buzz|open inside GiftList/i);
    expect(text).toMatch(/Search any list/);
    expect(web.title).toBe('GiftList 1.1: search and filter');
    expect(releaseNotesFor('android').find((n) => n.version === '1.1.0')!.title).toBe('GiftList 1.1: share, search and filter');
    expect(web).not.toHaveProperty('webTitle');
    const phoneCount = ALL_RELEASE_NOTES.find((n) => n.version === '1.1.0')!.highlights.length;
    expect(releaseNotesFor('android').find((n) => n.version === '1.1.0')!.highlights).toHaveLength(phoneCount);
  });
});
