import { listLinkFromPath, listRoutes, needsSignIn, NavState, pathFromState, stateFromPath } from './webRoutes';

/** The screens an address opens, bottom first. */
const screens = (path: string) => {
  const top = stateFromPath(path)?.routes[0];
  return top?.state ? top.state.routes.map((r) => r.name) : stateFromPath(path)?.routes.map((r) => r.name);
};
/** Lists tab with these routes, the last in front. */
const lists = (...routes: NavState['routes']): NavState => ({
  index: 0,
  routes: [{ name: 'ListsTab', state: { index: routes.length - 1, routes } }, { name: 'ProfileTab' }],
});
const detail = (shareCode?: string | null) => ({ name: 'ListDetail', params: { listId: 'L1', ownerId: 'u1', shareCode } });

describe('addresses and screens', () => {
  it.each([
    '/lists', '/friends', '/messages', '/messages/new', '/messages/c1', '/messages/c1/details', '/exchanges/x1',
    '/account', '/account/settings', '/account/settings/lists', '/account/settings/appearance',
    '/account/settings/features', '/account/settings/notifications', '/account/settings/privacy',
    '/account/settings/archived', '/account/settings/account', '/account/settings/deliveries',
    '/account/settings/deliveries/email', '/login', '/signup', '/forgot-password', '/reset-password',
    '/ABC1234', '/ABC1234/add', '/ABC1234/edit', '/ABC1234/items/i1', '/ABC1234/who-gave-what', '/lists/L1', '/lists/L1/edit',
  ])('%s opens a screen that shows the same address', (path) => {
    expect(pathFromState(stateFromPath(path)!)).toBe(path);
  });

  it('puts the screens you would go back to underneath', () => {
    expect(screens('/account/settings/privacy')).toEqual(['UserProfileScreen', 'Settings', 'PrivacySettings']);
    expect(screens('/messages/c1')).toEqual(['Conversations', 'Conversation']);
    expect(screens('/signup')).toEqual(['Login', 'CreateProfile']);
  });

  it('ignores a trailing slash, a query and a fragment', () => {
    expect(screens('/account/?x=1#y')).toEqual(['UserProfileScreen']);
  });

  it('has no screen for unknown or unreadable addresses', () => {
    for (const path of ['/', '/nope', '/account/nope', '/friends/x', '/ABC1234/nope', '/ABC1234/add/x', '/%E0%A4%A']) {
      expect(stateFromPath(path)).toBeUndefined();
    }
  });
});

describe('list addresses', () => {
  it('reads codes in any case, and links shared before', () => {
    expect(listLinkFromPath('/abc1234')).toEqual({ code: 'ABC1234' });
    expect(listLinkFromPath('/list/ABC1234')).toEqual({ code: 'ABC1234' });
    expect(listLinkFromPath('/join/abc1234?utm=x')).toEqual({ code: 'ABC1234' });
    expect(listLinkFromPath('/list/ABC')).toBeNull();
  });

  it('never takes a page for a code, but allows that code in upper case', () => {
    expect(listLinkFromPath('/account')).toBeNull();
    expect(listLinkFromPath('/friends')).toBeNull();
    expect(listLinkFromPath('/account/edit')).toBeNull();
    expect(listLinkFromPath('/ACCOUNT')).toEqual({ code: 'ACCOUNT' });
  });

  it('uses the share code, or the id for a private list', () => {
    expect(pathFromState(lists({ name: 'Dashboard' }, detail('ABC1234')))).toBe('/ABC1234');
    expect(pathFromState(lists({ name: 'Dashboard' }, detail(null)))).toBe('/lists/L1');
    expect(pathFromState(lists({ name: 'Dashboard' }, detail()))).toBe('/lists/L1');
  });

  it('keeps the list’s address under its pages', () => {
    const edit = { name: 'EditItem', params: { listId: 'L1', itemId: 'i1' } };
    expect(pathFromState(lists({ name: 'Dashboard' }, detail('ABC1234'), edit))).toBe('/ABC1234/items/i1');
    expect(pathFromState(lists({ name: 'Dashboard' }, detail(null), { name: 'AddItem', params: { listId: 'L1' } }))).toBe('/lists/L1/add');
  });

  it('opens a list’s own pages for its owner only', () => {
    const list = { id: 'L1', ownerId: 'u1', shareCode: 'ABC1234' };
    expect(listRoutes(list, { page: 'edit' }, 'u1').map((r) => r.name)).toEqual(['ListDetail', 'ListEdit']);
    expect(listRoutes(list, { page: 'edit' }, 'u2').map((r) => r.name)).toEqual(['ListDetail']);
  });
});

it('names a tab whose screens have not drawn yet', () => {
  expect(pathFromState({ routes: [{ name: 'FriendsTab' }] })).toBe('/friends');
  expect(pathFromState({ routes: [{ name: 'MessagesTab', params: { screen: 'Conversation', params: { conversationId: 'c1' } } }] })).toBe('/messages/c1');
});

it('knows which pages need signing in', () => {
  expect(needsSignIn('/ABC1234')).toBe(true);
  expect(needsSignIn('/account/settings')).toBe(true);
  expect(needsSignIn('/login')).toBe(false);
  expect(needsSignIn('/reset-password')).toBe(false);
  expect(needsSignIn('/')).toBe(false);
});

it('gives every screen in the app an address', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, 'AppNavigator.tsx'), 'utf8') as string;
  const names = [...source.matchAll(/<(?:App|Auth|Recovery)Stack\.Screen\s+name="(\w+)"/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(25);
  const params = { listId: 'L1', ownerId: 'u1', itemId: 'i1', exchangeId: 'x1', conversationId: 'c1' };
  const shown = names.filter((n) => n !== 'ListLink').map((name) => pathFromState({ routes: [{ name, params }] }));
  // My Lists is also what an unknown screen falls back to, so it may appear only once.
  expect(new Set(shown).size).toBe(shown.length);
});
