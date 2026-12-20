import React from 'react';
import { create, act } from 'react-test-renderer';
import { useListDetail } from '../useListDetail';
import { ListService } from '../../services/ListService';
import { ClaimService } from '../../services/ClaimService';
import { UserService } from '../../services/UserService';

jest.mock('../../services/ListService');
jest.mock('../../services/ClaimService');
jest.mock('../../services/UserService', () => ({ UserService: { getUserProfiles: jest.fn() } }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

describe('useListDetail Hook', () => {
  let itemsCallback: ((items: any[]) => void) | null = null;
  let claimsCallback: ((claims: Record<string, any>) => void) | null = null;

  beforeEach(() => {
    jest.clearAllMocks();
    itemsCallback = null;
    claimsCallback = null;

    (ListService.listenToItems as jest.Mock).mockImplementation(
      (_listId: string, onUpdate: (items: any[]) => void) => {
        itemsCallback = onUpdate;
        return () => {};
      }
    );

    (ClaimService.listenToClaimsForList as jest.Mock).mockImplementation(
      (_listId: string, onUpdate: (claims: Record<string, any>) => void) => {
        claimsCallback = onUpdate;
        return () => {};
      }
    );

    (ClaimService.unclaimItem as jest.Mock).mockResolvedValue(undefined);
    (ClaimService.claimItem as jest.Mock).mockResolvedValue(undefined);
    (ClaimService.setStage as jest.Mock).mockResolvedValue(undefined);
    (UserService.getUserProfiles as jest.Mock).mockResolvedValue([
      { id: 'jordan1', givenName: 'Jordan', displayName: 'jordo' },
      { id: 'mum1', givenName: '', displayName: 'mum' },
    ]);
  });

  it('merges items and claims for a non-owner', async () => {
    let hookResult: any;
    const TestComponent = () => {
      hookResult = useListDetail('owner123', 'list456', false, 'user123');
      return null;
    };

    await act(async () => { create(<TestComponent />); });

    await act(async () => {
      itemsCallback?.([{ id: 'item1', name: 'Toy' }]);
      claimsCallback?.({ item1: { claimedBy: 'user123' } });
    });

    expect(hookResult.items).toEqual([
      { id: 'item1', name: 'Toy', claimStatus: { claimedBy: 'user123' } },
    ]);
    expect(hookResult.loading).toBe(false);
  });

  it('removes a deleted item at once (Realtime sends no filtered deletes)', async () => {
    let hookResult: any;
    const TestComponent = () => {
      hookResult = useListDetail('owner123', 'list456', true, 'owner123');
      return null;
    };

    await act(async () => { create(<TestComponent />); });
    await act(async () => {
      itemsCallback?.([{ id: 'item1', name: 'Bike' }, { id: 'item2', name: 'Book' }]);
    });
    await act(async () => { hookResult.removeItem('item2'); });

    expect(hookResult.items).toEqual([{ id: 'item1', name: 'Bike', claimStatus: null }]);
  });

  it('does not subscribe to claims for the owner', async () => {
    const TestComponent = () => {
      useListDetail('owner123', 'list456', true, 'owner123');
      return null;
    };

    await act(async () => { create(<TestComponent />); });

    expect(ClaimService.listenToClaimsForList).not.toHaveBeenCalled();
  });

  it('unclaims an item the current user claimed', async () => {
    let hookResult: any;
    const TestComponent = () => {
      hookResult = useListDetail('owner123', 'list456', false, 'user123');
      return null;
    };

    await act(async () => { create(<TestComponent />); });

    await act(async () => {
      await hookResult.handleToggleClaim('item1', 'user123');
    });

    expect(ClaimService.unclaimItem).toHaveBeenCalledWith('item1');
    expect(ClaimService.claimItem).not.toHaveBeenCalled();
  });

  it('claims a free item', async () => {
    let hookResult: any;
    const TestComponent = () => {
      hookResult = useListDetail('owner123', 'list456', false, 'user123');
      return null;
    };

    await act(async () => { create(<TestComponent />); });

    await act(async () => {
      await hookResult.handleToggleClaim('item1', null);
    });

    expect(ClaimService.claimItem).toHaveBeenCalledWith('item1', 'user123', 'owner123', 'list456', { autoRelease: false });
    expect(ClaimService.unclaimItem).not.toHaveBeenCalled();
  });

  describe('with claim stages', () => {
    /** Renders the hook with claim stages on and returns a getter for its result. */
    const renderWithStages = async (isOwner = false, uid = 'user123') => {
      let hookResult: any;
      const TestComponent = () => {
        hookResult = useListDetail('owner123', 'list456', isOwner, uid, true);
        return null;
      };
      await act(async () => { create(<TestComponent />); });
      return () => hookResult;
    };

    it('reserves with automatic release', async () => {
      const result = await renderWithStages();
      await act(async () => { await result().handleToggleClaim('item1', null); });
      expect(ClaimService.claimItem).toHaveBeenCalledWith('item1', 'user123', 'owner123', 'list456', { autoRelease: true });
    });

    it('moves a claim to a stage', async () => {
      const result = await renderWithStages();
      let ok: boolean | undefined;
      await act(async () => { ok = await result().handleSetStage('item1', 'bought'); });
      expect(ClaimService.setStage).toHaveBeenCalledWith('item1', 'bought');
      expect(ok).toBe(true);
    });

    it('reports a stage change that fails', async () => {
      (ClaimService.setStage as jest.Mock).mockRejectedValueOnce(new Error('not your claim'));
      const result = await renderWithStages();
      let ok: boolean | undefined;
      await act(async () => { ok = await result().handleSetStage('item1', 'bought'); });
      expect(ok).toBe(false);
      expect(result().error?.message).toBe('not your claim');
    });

    it('looks up the names of other people who claimed items, once', async () => {
      const result = await renderWithStages();
      await act(async () => {
        itemsCallback?.([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
        claimsCallback?.({
          a: { claimedBy: 'jordan1' },
          b: { claimedBy: 'mum1' },
          c: { claimedBy: 'user123' },
        });
      });
      expect(UserService.getUserProfiles).toHaveBeenCalledTimes(1);
      expect(UserService.getUserProfiles).toHaveBeenCalledWith(['jordan1', 'mum1']);
      expect(result().claimerNames).toEqual({ jordan1: 'Jordan', mum1: 'mum' });

      // A fresh snapshot with the same people asks for nobody again.
      await act(async () => {
        claimsCallback?.({ a: { claimedBy: 'jordan1' }, b: { claimedBy: 'mum1' } });
      });
      expect(UserService.getUserProfiles).toHaveBeenCalledTimes(1);
    });

    it('looks up no names for the owner', async () => {
      await renderWithStages(true, 'owner123');
      await act(async () => { itemsCallback?.([{ id: 'a' }]); });
      expect(UserService.getUserProfiles).not.toHaveBeenCalled();
    });
  });
});
