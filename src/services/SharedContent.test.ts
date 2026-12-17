import type { ShareIntent } from 'expo-share-intent';
import { toSharedItemDraft, MAX_SHARED_PHOTOS } from './SharedContent';

const share = (fields: Partial<ShareIntent>): ShareIntent => ({
  files: null, type: 'text', webUrl: null, text: null, meta: null, ...fields,
});

const image = (path: string) => ({
  path, mimeType: 'image/jpeg', fileName: 'a.jpg', size: 1, width: 1, height: 1, duration: null,
});

describe('toSharedItemDraft', () => {
  it('takes the link and page title Chrome shares', () => {
    expect(toSharedItemDraft(share({
      text: 'https://shop.example/bike',
      webUrl: 'https://shop.example/bike',
      meta: { title: 'Red Bike | Shop' },
    }))).toEqual({ url: 'https://shop.example/bike', title: 'Red Bike | Shop', imageUris: [] });
  });

  it('finds a link inside a shopping app’s message and keeps the rest as the name', () => {
    expect(toSharedItemDraft(share({
      text: 'Check out this product! LEGO Botanical Bonsai https://amzn.eu/d/abc123.',
    }))).toEqual({ url: 'https://amzn.eu/d/abc123', title: 'LEGO Botanical Bonsai', imageUris: [] });
  });

  it('uses plain text with no link as the name', () => {
    expect(toSharedItemDraft(share({ text: '  Fluffy   slippers ' })))
      .toEqual({ url: null, title: 'Fluffy slippers', imageUris: [] });
  });

  it('keeps shared images, up to the photo limit, and skips other files', () => {
    const files = [
      ...Array.from({ length: MAX_SHARED_PHOTOS + 2 }, (_, i) => image(`file:///cache/${i}.jpg`)),
      { ...image('file:///cache/clip.mp4'), mimeType: 'video/mp4' },
    ];
    const draft = toSharedItemDraft(share({ type: 'media', files }));
    expect(draft?.imageUris).toHaveLength(MAX_SHARED_PHOTOS);
    expect(draft?.imageUris[0]).toBe('file:///cache/0.jpg');
  });

  it('ignores links that are not web links, and long text that is not a name', () => {
    expect(toSharedItemDraft(share({ text: 'x'.repeat(400) }))).toBeNull();
    expect(toSharedItemDraft(share({ webUrl: 'javascript:alert(1)' }))).toBeNull();
  });

  it('returns null for nothing usable', () => {
    expect(toSharedItemDraft(null)).toBeNull();
    expect(toSharedItemDraft(share({ files: [{ ...image('file:///a.pdf'), mimeType: 'application/pdf' }] }))).toBeNull();
  });
});
