import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { ListLinkScreen } from './ListLinkScreen';
import { ListService } from '../services/ListService';
import { ExchangeService } from '../services/ExchangeService';

jest.mock('../services/ListService', () => ({ ListService: { findListByCode: jest.fn(), getList: jest.fn() } }));
jest.mock('../services/ExchangeService', () => ({ ExchangeService: { mine: jest.fn() } }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
jest.mock('../navigation/AppNavigator', () => ({}));

const list = { id: 'L1', ownerId: 'u1', shareCode: 'ABC1234' };
const stack = { key: 's', index: 1, routes: [{ key: 'd', name: 'Dashboard' }, { key: 'l', name: 'ListLink' }] };

/** Opens the screen; returns the routes it put in its place, and the tree. */
async function open(params: any) {
  let routes: any[] | null = null;
  const navigation = {
    dispatch: jest.fn((make: any) => { routes = make(stack).payload.routes; }),
    popToTop: jest.fn(),
  };
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<ListLinkScreen {...({ route: { params }, navigation } as any)} />);
  });
  return { routes: () => routes, tree };
}

beforeEach(() => {
  jest.clearAllMocks();
  (ExchangeService.mine as jest.Mock).mockResolvedValue([]);
});

it('opens a list you are on, with My Lists underneath', async () => {
  (ListService.findListByCode as jest.Mock).mockResolvedValue(list);
  const { routes } = await open({ code: 'ABC1234', open: { page: 'edit' } });
  expect(routes()!.map((r) => r.name)).toEqual(['Dashboard', 'ListDetail', 'ListEdit']);
  expect(routes()![1].params).toEqual({ listId: 'L1', ownerId: 'u1', shareCode: 'ABC1234' });
});

it('opens a gift exchange you are in by its code', async () => {
  (ListService.findListByCode as jest.Mock).mockResolvedValue(null);
  (ExchangeService.mine as jest.Mock).mockResolvedValue([{ id: 'x1', code: 'XCH1234' }]);
  const { routes } = await open({ code: 'XCH1234' });
  expect(routes()![1]).toEqual({ name: 'Exchange', params: { exchangeId: 'x1' } });
});

it('offers to join any other code, without joining', async () => {
  (ListService.findListByCode as jest.Mock).mockResolvedValue(null);
  const { routes } = await open({ code: 'NEW1234' });
  expect(routes()).toEqual([{ key: 'd', name: 'Dashboard', params: { joinCode: 'NEW1234' } }]);
});

it('says so when a private list is not found, or the lookup fails', async () => {
  (ListService.getList as jest.Mock).mockResolvedValue(null);
  const missing = await open({ listId: 'gone' });
  expect(missing.routes()).toBeNull();
  expect(JSON.stringify(missing.tree.toJSON())).toContain('List not found');

  (ListService.findListByCode as jest.Mock).mockRejectedValue(new Error('offline'));
  const offline = await open({ code: 'ABC1234' });
  expect(offline.routes()).toBeNull();
  expect(JSON.stringify(offline.tree.toJSON())).toContain('Try Again');
});
