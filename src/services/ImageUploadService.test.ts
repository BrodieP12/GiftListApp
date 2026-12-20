import { ImageUploadError, ImageUploadService, isStoredItemImage } from './ImageUploadService';

jest.mock('../api/supabase', () => ({
  supabase: { functions: { invoke: jest.fn() } },
}));

const mockResize = jest.fn();
const mockManipulate = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: jest.fn((uri: string) => (mockManipulate(uri), {
      resize: (opts: { width: number }) => {
        mockResize(opts);
        return { renderAsync: async () => ({ saveAsync: async () => ({ base64: 'BASE64' }) }) };
      },
    })),
  },
}));

jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

const mockDownload = jest.fn();
const mockDelete = jest.fn();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    static downloadFileAsync(...args: unknown[]) { return mockDownload(...args); }
  },
}));

import { supabase } from '../api/supabase';

const invoke = supabase.functions.invoke as jest.Mock;

/** A function error as supabase-js reports it, with the server's JSON body. */
const functionError = (status: number, body: unknown) => ({
  data: null,
  error: { context: { status, json: async () => body } },
});

beforeEach(() => {
  invoke.mockReset();
  mockResize.mockReset();
});

describe('uploadProfilePhoto', () => {
  test('sends a small JPEG and the page to profile-photo and returns the URL', async () => {
    invoke.mockResolvedValue({ data: { url: 'https://cdn/p.jpg' }, error: null });

    await expect(ImageUploadService.uploadProfilePhoto('file://me.jpg', 'UserProfileScreen')).resolves.toBe(
      'https://cdn/p.jpg',
    );
    expect(mockResize).toHaveBeenCalledWith({ width: 512 });
    expect(invoke).toHaveBeenCalledWith('profile-photo', {
      body: { imageBase64: 'BASE64', contentType: 'image/jpeg', source: 'UserProfileScreen' },
    });
  });

  test('reports a flagged photo as nsfw', async () => {
    invoke.mockResolvedValue(functionError(422, { error: 'nsfw_detected', message: 'Flagged.' }));

    const error = await ImageUploadService.uploadProfilePhoto('file://me.jpg', 'UserProfileScreen').catch((e) => e);
    expect(error).toBeInstanceOf(ImageUploadError);
    expect(error).toMatchObject({ reason: 'nsfw', message: 'Flagged.' });
  });

  test('reports moderation being down as unavailable', async () => {
    invoke.mockResolvedValue(functionError(503, { error: 'moderation_unavailable' }));

    await expect(ImageUploadService.uploadProfilePhoto('file://me.jpg', 'UserProfileScreen')).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });
});

describe('uploadProfilePhoto refusals', () => {
  test("reports a child's account being refused as not_allowed, with the server's message", async () => {
    invoke.mockResolvedValue(functionError(403, { error: 'not_allowed', message: 'Not for under 13s.' }));

    await expect(ImageUploadService.uploadProfilePhoto('file://me.jpg', 'UserProfileScreen')).rejects.toMatchObject({
      reason: 'not_allowed',
      message: 'Not for under 13s.',
    });
  });
});

describe('removeProfilePhoto', () => {
  test('asks profile-photo to remove the photo', async () => {
    invoke.mockResolvedValue({ data: { url: null }, error: null });

    await ImageUploadService.removeProfilePhoto();
    expect(invoke).toHaveBeenCalledWith('profile-photo', { body: { remove: true } });
  });

  test('throws when it fails', async () => {
    invoke.mockResolvedValue(functionError(500, { error: 'remove_failed' }));

    await expect(ImageUploadService.removeProfilePhoto()).rejects.toMatchObject({ reason: 'unknown' });
  });
});

describe('uploadItemImage', () => {
  test('still sends item photos at full size to moderation', async () => {
    invoke.mockResolvedValue({ data: { url: 'https://cdn/i.jpg' }, error: null });

    await expect(ImageUploadService.uploadItemImage('file://item.jpg', 'AddItem')).resolves.toBe('https://cdn/i.jpg');
    expect(mockResize).toHaveBeenCalledWith({ width: 1200 });
    expect(invoke).toHaveBeenCalledWith('moderation', {
      body: { imageBase64: 'BASE64', contentType: 'image/jpeg', source: 'AddItem', purpose: 'item_photo' },
    });
  });
});

describe('uploadItemImageFromUrl', () => {
  beforeEach(() => {
    mockDownload.mockReset();
    mockDelete.mockReset();
  });

  test('downloads a photo from the link, uploads it through moderation and deletes the copy', async () => {
    mockDownload.mockResolvedValue({ uri: 'file:///cache/link-photo-1', delete: mockDelete });
    invoke.mockResolvedValue({ data: { url: 'https://cdn/i.jpg' }, error: null });

    await expect(ImageUploadService.uploadItemImageFromUrl('https://shop.example/a.jpg', 'AddItem:link'))
      .resolves.toBe('https://cdn/i.jpg');
    expect(mockDownload).toHaveBeenCalledWith('https://shop.example/a.jpg', expect.anything());
    expect(invoke).toHaveBeenCalledWith('moderation', {
      body: { imageBase64: 'BASE64', contentType: 'image/jpeg', source: 'AddItem:link', purpose: 'item_photo' },
    });
    expect(mockDelete).toHaveBeenCalled();
  });

  test('deletes the copy when the photo is flagged too', async () => {
    mockDownload.mockResolvedValue({ uri: 'file:///cache/link-photo-2', delete: mockDelete });
    invoke.mockResolvedValue(functionError(422, { error: 'nsfw_detected' }));

    await expect(ImageUploadService.uploadItemImageFromUrl('https://shop.example/b.jpg', 'AddItem:link'))
      .rejects.toMatchObject({ reason: 'nsfw' });
    expect(mockDelete).toHaveBeenCalled();
  });

  test('says so when the photo cannot be downloaded', async () => {
    mockDownload.mockRejectedValue(new Error('404'));

    const error = await ImageUploadService.uploadItemImageFromUrl('https://shop.example/c.jpg', 'AddItem:link')
      .catch((e) => e);
    expect(error).toBeInstanceOf(ImageUploadError);
    expect(error.reason).toBe('unknown');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('uploadItemImageFromUrl on the web', () => {
  const { Platform } = jest.requireActual('react-native');
  const savedOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'web';
    mockDownload.mockReset();
  });
  afterEach(() => {
    Platform.OS = savedOS;
  });

  test('has link-photo download it, then resizes and moderates it like a picked photo', async () => {
    invoke
      .mockResolvedValueOnce({ data: { imageBase64: 'UE5H', contentType: 'image/png' }, error: null })
      .mockResolvedValueOnce({ data: { url: 'https://cdn/w.jpg' }, error: null });

    await expect(ImageUploadService.uploadItemImageFromUrl('https://shop.example/a.png', 'AddItem:link'))
      .resolves.toBe('https://cdn/w.jpg');
    expect(invoke).toHaveBeenNthCalledWith(1, 'link-photo', { body: { url: 'https://shop.example/a.png' } });
    expect(mockManipulate).toHaveBeenCalledWith('data:image/png;base64,UE5H');
    expect(mockResize).toHaveBeenCalledWith({ width: 1200 });
    expect(invoke).toHaveBeenNthCalledWith(2, 'moderation', {
      body: { imageBase64: 'BASE64', contentType: 'image/jpeg', source: 'AddItem:link', purpose: 'item_photo' },
    });
    expect(mockDownload).not.toHaveBeenCalled();
  });

  test('says so when the store photo cannot be downloaded', async () => {
    invoke.mockResolvedValueOnce(functionError(502, { error: 'download_failed' }));
    const error = await ImageUploadService.uploadItemImageFromUrl('https://shop.example/b.jpg', 'AddItem:link')
      .catch((e) => e);
    expect(error).toBeInstanceOf(ImageUploadError);
    expect(error.message).toMatch(/Couldn't download a photo/);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  test('refuses an odd answer instead of uploading it', async () => {
    invoke.mockResolvedValueOnce({ data: { imageBase64: 'x', contentType: 'text/html;x' }, error: null });
    await expect(ImageUploadService.uploadItemImageFromUrl('https://shop.example/c.jpg', 'AddItem:link'))
      .rejects.toMatchObject({ reason: 'unknown' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  test('passes on a moderation refusal', async () => {
    invoke
      .mockResolvedValueOnce({ data: { imageBase64: 'SlBH', contentType: 'image/jpeg' }, error: null })
      .mockResolvedValueOnce(functionError(422, { error: 'nsfw_detected' }));
    await expect(ImageUploadService.uploadItemImageFromUrl('https://shop.example/d.jpg', 'AddItem:link'))
      .rejects.toMatchObject({ reason: 'nsfw' });
  });
});

describe('isStoredItemImage', () => {
  test('tells stored item photos from others', () => {
    expect(isStoredItemImage('https://proj.supabase.co/storage/v1/object/public/item-images/u/a.jpg')).toBe(true);
    expect(isStoredItemImage('https://proj.supabase.co/storage/v1/object/public/profile-photos/u/a.jpg')).toBe(false);
    expect(isStoredItemImage('https://shop.example/item-images/a.jpg')).toBe(false);
    expect(isStoredItemImage('file:///picked.jpg')).toBe(false);
  });
});
