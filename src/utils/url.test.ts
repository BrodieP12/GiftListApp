import { Linking } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { parseUrlInput, isWebUrl, openItemLink, linkDomain } from './url';

describe('parseUrlInput', () => {
  it('treats a blank field as no link', () => {
    expect(parseUrlInput('  ')).toEqual({ ok: true, value: null });
  });

  it('keeps web links and adds https:// when the scheme is missing', () => {
    expect(parseUrlInput('https://shop.example/bike')).toEqual({ ok: true, value: 'https://shop.example/bike' });
    expect(parseUrlInput(' shop.example/bike ')).toEqual({ ok: true, value: 'https://shop.example/bike' });
  });

  it('rejects other schemes and links that are too long', () => {
    expect(parseUrlInput('javascript:alert(1)').ok).toBe(false);
    expect(parseUrlInput('intent://scan#Intent;end').ok).toBe(false);
    expect(parseUrlInput(`https://a.example/${'x'.repeat(2100)}`).ok).toBe(false);
  });
});

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

describe('openItemLink', () => {
  const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);
  beforeEach(() => {
    jest.clearAllMocks();
    openBrowser.mockResolvedValue({ type: 'opened' } as any);
    jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true);
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  });
  afterEach(() => jest.restoreAllMocks());

  it('opens web links in the in-app browser, in the theme color', async () => {
    await openItemLink('https://shop.example/bike', { toolbarColor: '#123456' });
    expect(openBrowser).toHaveBeenCalledWith(
      'https://shop.example/bike',
      expect.objectContaining({ toolbarColor: '#123456' }),
    );
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('falls back to the phone browser when there is no in-app browser', async () => {
    openBrowser.mockRejectedValueOnce(new Error('No browser'));
    await openItemLink('https://shop.example/bike');
    expect(Linking.openURL).toHaveBeenCalledWith('https://shop.example/bike');
  });

  it('ignores anything that is not a web link', async () => {
    expect(isWebUrl('tel:123')).toBe(false);
    await openItemLink('tel:123');
    await openItemLink(null);
    expect(openBrowser).not.toHaveBeenCalled();
    expect(Linking.openURL).not.toHaveBeenCalled();
  });
});

describe('linkDomain', () => {
  it('gives only the site, without www', () => {
    expect(linkDomain('https://www.Amazon.com/dp/B0123?tag=x')).toBe('amazon.com');
    expect(linkDomain('http://shop.example.co.uk:8080/item')).toBe('shop.example.co.uk');
  });

  it('gives null for no link or a link that is not a web link', () => {
    expect(linkDomain(null)).toBeNull();
    expect(linkDomain('')).toBeNull();
    expect(linkDomain('javascript:alert(1)')).toBeNull();
  });
});
