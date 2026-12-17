/**
 * ShareIntentHandler.tsx
 *
 * Picks up links and photos shared to GiftList from other apps (#24) and
 * turns them into a new item: the user chooses one of their lists (or makes
 * one), then the Add Item form opens over that list with the shared details
 * in, and the link's page is read for the rest.
 *
 * Rendered inside the NavigationContainer while signed in. A share that
 * arrives while signed out waits in `ShareIntentProvider` until sign-in.
 */
import React, { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { useShareIntentContext } from 'expo-share-intent';
import { useAuth } from '../../hooks/useAuth';
import { useLists } from '../../hooks/useLists';
import { toSharedItemDraft, SharedItemDraft } from '../../services/SharedContent';
import { CrashLogger } from '../../services/LoggingService';
import { posthog } from '../../config/posthog';
import { SharedItemSheet } from '../modals/SharedItemSheet';
import { CreateListModal } from '../modals/CreateList';
import { GiftList } from '../../types/models';

interface Props {
  navigationRef: React.RefObject<any>;
}

/** Opens the list, then the Add Item form over it with the shared draft. */
export function openSharedDraft(nav: any, list: Pick<GiftList, 'id' | 'ownerId'>, draft: SharedItemDraft) {
  if (!nav) return;
  nav.navigate('ListsTab', {
    screen: 'ListDetail',
    params: { listId: list.id, ownerId: list.ownerId },
    initial: false,
  });
  nav.navigate('ListsTab', { screen: 'AddItem', params: { listId: list.id, shared: draft } });
}

export const ShareIntentHandler = ({ navigationRef }: Props) => {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();
  const { user } = useAuth();
  const draft = hasShareIntent && user ? toSharedItemDraft(shareIntent) : null;
  const unusable = Boolean(hasShareIntent && user && !draft);

  // Something GiftList can't use (a video, a PDF): say so once and let it go.
  useEffect(() => {
    if (!unusable) return;
    resetShareIntent();
    Alert.alert('Can’t Add That', 'GiftList can add links and photos from other apps.');
  }, [unusable, resetShareIntent]);

  // Mounted only while a share waits, so the lists aren't kept live otherwise.
  if (!draft || !user) return null;
  return (
    <SharedItemFlow
      draft={draft}
      userId={user.uid}
      navigationRef={navigationRef}
      onDone={resetShareIntent}
    />
  );
};

interface FlowProps {
  draft: SharedItemDraft;
  userId: string;
  navigationRef: React.RefObject<any>;
  /** Clears the share once it's used or cancelled. */
  onDone: () => void;
}

/** The list choice (or a new list) for one shared draft. */
const SharedItemFlow = ({ draft, userId, navigationRef, onDone }: FlowProps) => {
  const { ownedLists, loading, createList } = useLists(userId);
  const [creating, setCreating] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);

  const finish = (list: Pick<GiftList, 'id' | 'ownerId'>, isNew: boolean) => {
    posthog?.capture('shared_item_list_chosen', { new_list: isNew, list_count: ownedLists.length });
    onDone();
    openSharedDraft(navigationRef.current, list, draft);
  };

  const handleCreate = async (name: string, isSharable: boolean) => {
    setCreateLoading(true);
    try {
      const result = await createList(name, isSharable);
      posthog?.capture('list_created', { is_shareable: isSharable, source: 'share_sheet' });
      setCreating(false);
      finish({ id: result.listId, ownerId: userId }, true);
    } catch (error) {
      CrashLogger.error(error, 'ShareIntentHandler.createList');
      Alert.alert('Error', (error as Error).message || 'Failed to create list');
    } finally {
      setCreateLoading(false);
    }
  };

  const cancel = () => {
    posthog?.capture('shared_item_cancelled');
    onDone();
  };

  return (
    <>
      <SharedItemSheet
        draft={creating ? null : draft}
        lists={ownedLists}
        loading={loading}
        onPick={(list) => finish(list, false)}
        onNewList={() => setCreating(true)}
        onCancel={cancel}
      />
      <CreateListModal
        visible={creating}
        onClose={() => setCreating(false)}
        onCreate={handleCreate}
        loading={createLoading}
      />
    </>
  );
};
