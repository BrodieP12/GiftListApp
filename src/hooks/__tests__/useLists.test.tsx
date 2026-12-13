import React from 'react';
import { create, act } from 'react-test-renderer';
import { useLists } from '../useLists';
import { ListService } from '../../services/ListService';

// Mock dependencies
jest.mock('../../services/ListService');
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: jest.fn((cb) => cb()),
}));

describe('useLists Hook', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should fetch lists successfully for a valid user', async () => {
        (ListService.listenToOwnedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([{ id: '1', title: 'Test List' }]);
            return jest.fn();
        });
        (ListService.listenToSharedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        
        let hookResult: any;
        const TestComponent = () => {
            hookResult = useLists('user123');
            return null;
        };

        await act(async () => {
            create(<TestComponent />);
        });

        expect(ListService.listenToOwnedLists).toHaveBeenCalledWith('user123', expect.any(Function), expect.any(Function));
        expect(hookResult.ownedLists).toEqual([{ id: '1', title: 'Test List' }]);
        expect(hookResult.loading).toBe(false);
    });

    it('should handle errors gracefully when fetch fails', async () => {
        (ListService.listenToOwnedLists as jest.Mock).mockImplementation((uid, onUpdate, onError) => {
            onError(new Error('Network error'));
            return jest.fn();
        });
        (ListService.listenToSharedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        
        let hookResult: any;
        const TestComponent = () => {
            hookResult = useLists('user123');
            return null;
        };

        await act(async () => {
            create(<TestComponent />);
        });

        expect(hookResult.error).toBeInstanceOf(Error);
        expect(hookResult.error.message).toBe('Network error');
        expect(hookResult.loading).toBe(false);
    });

    it('should create a new list and return the result', async () => {
        (ListService.listenToOwnedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        (ListService.listenToSharedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        (ListService.createList as jest.Mock).mockResolvedValue({ listId: 'new-123', shareCode: 'ABCD' });
        
        let hookResult: any;
        const TestComponent = () => {
            hookResult = useLists('user123');
            return null;
        };

        await act(async () => {
            create(<TestComponent />);
        });

        let result;
        await act(async () => {
            result = await hookResult.createList('My New List', true);
        });

        expect(ListService.createList).toHaveBeenCalledWith('user123', 'My New List', true);
        expect(result).toEqual({ listId: 'new-123', shareCode: 'ABCD' });
    });

    it('puts an archived list back where it was if archiving fails', async () => {
        const lists = [{ id: '1', title: 'A' }, { id: '2', title: 'B' }, { id: '3', title: 'C' }];
        (ListService.listenToOwnedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate(lists);
            return jest.fn();
        });
        (ListService.listenToSharedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        (ListService.archiveList as jest.Mock).mockRejectedValue(new Error('offline'));

        let hookResult: any;
        const TestComponent = () => {
            hookResult = useLists('user123');
            return null;
        };
        await act(async () => {
            create(<TestComponent />);
        });

        await act(async () => {
            await expect(hookResult.archiveList('2')).rejects.toThrow('offline');
        });
        expect(hookResult.ownedLists).toEqual(lists);
    });

    it('leaving a shared list hides it and asks the service to remove the membership', async () => {
        (ListService.listenToOwnedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([]);
            return jest.fn();
        });
        (ListService.listenToSharedLists as jest.Mock).mockImplementation((uid, onUpdate) => {
            onUpdate([{ id: 's1', title: 'Shared' }]);
            return jest.fn();
        });
        (ListService.removeMember as jest.Mock).mockResolvedValue(undefined);

        let hookResult: any;
        const TestComponent = () => {
            hookResult = useLists('user123');
            return null;
        };
        await act(async () => {
            create(<TestComponent />);
        });
        await act(async () => {
            await hookResult.leaveList('s1');
        });
        expect(ListService.removeMember).toHaveBeenCalledWith('s1', 'user123');
        expect(hookResult.sharedLists).toEqual([]);
    });
});
