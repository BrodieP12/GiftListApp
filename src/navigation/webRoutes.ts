/**
 * webRoutes.ts
 *
 * The web version's addresses: which screen each gifttrack.app path opens,
 * and which path each screen shows. Pure functions, used by `webLinking` on
 * the web only; phones have no addresses.
 *
 * | Path | Screen |
 * |---|---|
 * | `/lists` | My Lists |
 * | `/CODE` | the list with that share code (also `/list/CODE`, `/join/CODE`, older links) |
 * | `/lists/ID` | a private list, which has no code |
 * | `/CODE/add`, `/CODE/edit`, `/CODE/items/ID`, `/CODE/who-gave-what` | that list's own pages |
 * | `/exchanges/ID` | a gift exchange |
 * | `/friends`, `/messages`, `/messages/ID`, … | the other tabs |
 * | `/account`, `/account/settings`, `/account/settings/…` | profile and settings |
 * | `/login`, `/signup`, `/forgot-password`, `/reset-password` | signed out |
 *
 * `/` is the website's home page (public/welcome.html), not the app.
 *
 * Fixed paths are lower case and win over codes, so `/account` and
 * `/friends` (also seven letters) are never read as one; an upper-case
 * `/ACCOUNT` still is. A code typed in lower case works anywhere else.
 */

/** A route in a navigation state, as React Navigation takes it. */
export interface RouteState {
  name: string;
  params?: Record<string, any>;
  state?: NavState;
}
export interface NavState {
  index?: number;
  routes: RouteState[];
}

/** One of a list's own pages, opened over the list. */
export type ListPage = { page: 'add' | 'edit' | 'who-gave-what' } | { page: 'item'; itemId: string };

/** What an address says about a list, before it has been looked up (see ListLinkScreen). */
export interface ListLinkParams {
  /** The share code, upper case; or… */
  code?: string;
  /** …the id, for a list without a code. */
  listId?: string;
  open?: ListPage;
}

const SHARE_CODE = /^[A-Za-z0-9]{7}$/;

/** Every fixed address: its tab (null when signed out) and screens, bottom first. */
const FIXED: Record<string, { tab: string | null; stack: string[] }> = {
  '/lists': { tab: 'ListsTab', stack: ['Dashboard'] },
  '/friends': { tab: 'FriendsTab', stack: ['Friends'] },
  '/messages': { tab: 'MessagesTab', stack: ['Conversations'] },
  '/messages/new': { tab: 'MessagesTab', stack: ['Conversations', 'NewGroupChat'] },
  '/account': { tab: 'ProfileTab', stack: ['UserProfileScreen'] },
  '/account/settings': { tab: 'ProfileTab', stack: ['UserProfileScreen', 'Settings'] },
  ...Object.fromEntries(
    Object.entries({
      lists: ['AccountSettings'],
      appearance: ['AppearanceSettings'],
      features: ['FeaturesSettings'],
      notifications: ['NotificationSettings'],
      privacy: ['PrivacySettings'],
      archived: ['ArchivedLists'],
      account: ['Account'],
      deliveries: ['Deliveries'],
      'deliveries/email': ['Deliveries', 'OrderEmail'],
    }).map(([path, stack]) => [
      `/account/settings/${path}`,
      { tab: 'ProfileTab', stack: ['UserProfileScreen', 'Settings', ...stack] },
    ]),
  ),
  '/login': { tab: null, stack: ['Login'] },
  '/signup': { tab: null, stack: ['Login', 'CreateProfile'] },
  '/forgot-password': { tab: null, stack: ['Login', 'ResetPassword'] },
  '/reset-password': { tab: null, stack: ['SetNewPassword'] },
};

const PATH_BY_SCREEN: Record<string, string> = Object.fromEntries(
  Object.entries(FIXED).map(([path, { stack }]) => [stack[stack.length - 1], path]),
);

const LIST_PAGE_SCREENS: Record<ListPage['page'], string> = {
  add: 'AddItem',
  edit: 'ListEdit',
  item: 'EditItem',
  'who-gave-what': 'WhoGaveWhat',
};

const inTab = (tab: string, routes: RouteState[]): NavState => ({
  routes: [{ name: tab, state: { index: routes.length - 1, routes } }],
});

/** The path split into decoded parts, or null if it can't be decoded. */
function partsOf(path: string): string[] | null {
  try {
    return path.split(/[?#]/)[0].split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** Reads what follows a list's address; null if it isn't one of its pages. */
function listPageOf(rest: string[]): { open?: ListPage } | null {
  const [page, id, ...extra] = rest;
  if (page === undefined) return {};
  if (extra.length > 0) return null;
  if (page === 'items' && id) return { open: { page: 'item', itemId: id } };
  if (id === undefined && (page === 'add' || page === 'edit' || page === 'who-gave-what')) return { open: { page } };
  return null;
}

/** What a list's address points at, or null when `path` is some other page. */
export function listLinkFromPath(path: string): ListLinkParams | null {
  const parts = partsOf(path);
  if (!parts?.length || FIXED[`/${parts.join('/')}`]) return null;
  const [first, second, ...rest] = parts;

  if (first === 'lists' && second) {
    const page = listPageOf(rest);
    return page && { listId: second, ...page };
  }
  // Links shared before lists had their own addresses.
  if (first === 'list' || first === 'join') {
    return second && SHARE_CODE.test(second) && rest.length === 0 ? { code: second.toUpperCase() } : null;
  }
  // `/account/…` and `/friends/…` are never a list, whatever follows.
  if (!SHARE_CODE.test(first) || FIXED[`/${first}`]) return null;
  const page = listPageOf(parts.slice(1));
  return page && { code: first.toUpperCase(), ...page };
}

/** The navigation state for an address, or undefined when no screen has it. */
export function stateFromPath(path: string): NavState | undefined {
  const parts = partsOf(path);
  if (!parts) return undefined;
  const fixed = FIXED[`/${parts.join('/')}`];
  if (fixed) {
    const routes = fixed.stack.map((name) => ({ name }));
    return fixed.tab ? inTab(fixed.tab, routes) : { index: routes.length - 1, routes };
  }

  const [first, id, page, ...extra] = parts;
  if (first === 'exchanges' && id && !page) {
    return inTab('ListsTab', [{ name: 'Dashboard' }, { name: 'Exchange', params: { exchangeId: id } }]);
  }
  if (first === 'messages' && id && extra.length === 0) {
    const chat = [{ name: 'Conversations' }, { name: 'Conversation', params: { conversationId: id } }];
    const details = { name: 'ChatInfo', params: { conversationId: id } };
    if (!page) return inTab('MessagesTab', chat);
    // `/add` needs to know who is already in the chat, so it opens the details.
    if (page === 'details' || page === 'add') return inTab('MessagesTab', [...chat, details]);
    return undefined;
  }

  const link = listLinkFromPath(path);
  return link ? inTab('ListsTab', [{ name: 'Dashboard' }, { name: 'ListLink', params: link }]) : undefined;
}

/** The signed-in page an address asks for (to open after signing in), or false for any other. */
export function needsSignIn(path: string): boolean {
  return /^.+Tab$/.test(stateFromPath(path)?.routes[0]?.name ?? '');
}

const encode = encodeURIComponent;

function listPath({ code, listId, open }: ListLinkParams): string {
  const base = code ? `/${encode(code)}` : `/lists/${encode(listId ?? '')}`;
  if (!open) return base;
  return open.page === 'item' ? `${base}/items/${encode(open.itemId)}` : `${base}/${open.page}`;
}

/** The address of the screen in front. */
export function pathFromState(state: NavState): string {
  let current: NavState = state;
  let route = current.routes[current.index ?? current.routes.length - 1];
  while (route?.state?.routes.length) {
    current = route.state;
    route = current.routes[current.index ?? current.routes.length - 1];
  }
  if (!route) return '/lists';
  // A tab whose stack hasn't drawn yet: `screen` says what it will show.
  if (!route.state && route.name.endsWith('Tab') && route.params?.screen) {
    route = { name: route.params.screen, params: route.params.params };
  }
  const params = route.params ?? {};

  switch (route.name) {
    case 'ListsTab':
      return '/lists';
    case 'FriendsTab':
      return '/friends';
    case 'MessagesTab':
      return '/messages';
    case 'ProfileTab':
      return '/account';
    case 'ListLink':
      return listPath(params);
    case 'ListDetail':
      return listPath({ code: params.shareCode ?? undefined, listId: params.listId });
    case 'Exchange':
      return `/exchanges/${encode(params.exchangeId)}`;
    case 'Conversation':
      return `/messages/${encode(params.conversationId)}`;
    case 'ChatInfo':
      return `/messages/${encode(params.conversationId)}/details`;
    case 'NewGroupChat':
      return params.conversationId ? `/messages/${encode(params.conversationId)}/add` : '/messages/new';
  }

  const page = (Object.keys(LIST_PAGE_SCREENS) as ListPage['page'][]).find((p) => LIST_PAGE_SCREENS[p] === route.name);
  if (page && params.listId) {
    // The list underneath knows its share code; the page over it doesn't.
    const list = current.routes.find((r) => r.name === 'ListDetail' && r.params?.listId === params.listId);
    return listPath({
      code: list?.params?.shareCode ?? undefined,
      listId: params.listId,
      open: page === 'item' ? { page, itemId: params.itemId } : { page },
    });
  }
  return PATH_BY_SCREEN[route.name] ?? '/lists';
}

/** The screens a looked-up list's address opens, over My Lists. Its pages are the owner's only. */
export function listRoutes(
  list: { id: string; ownerId: string; shareCode?: string | null },
  open: ListPage | undefined,
  userId: string | undefined,
): RouteState[] {
  const detail = {
    name: 'ListDetail',
    params: { listId: list.id, ownerId: list.ownerId, shareCode: list.shareCode ?? null },
  };
  if (!open || list.ownerId !== userId) return [detail];
  const params = open.page === 'item' ? { listId: list.id, itemId: open.itemId } : { listId: list.id };
  return [detail, { name: LIST_PAGE_SCREENS[open.page], params }];
}
