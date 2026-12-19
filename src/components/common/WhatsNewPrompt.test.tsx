import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { WhatsNewPrompt } from './WhatsNewPrompt';
import { WhatsNewService } from '../../services/WhatsNewService';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
let mockRecovering = false;
jest.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'u1', createdAt: new Date() }, isRecoveringPassword: mockRecovering }),
}));
jest.mock('../../hooks/useAppUpdate', () => ({ useAppUpdate: () => ({ updateInfo: null }) }));

const flush = () => act(async () => {});

describe('WhatsNewPrompt', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockRecovering = false;
    jest.spyOn(WhatsNewService, 'markSeen').mockResolvedValue();
  });

  it('waits until a password reset is finished, then shows', async () => {
    const getSeen = jest.spyOn(WhatsNewService, 'getSeenVersion').mockResolvedValue(null);
    mockRecovering = true;
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<WhatsNewPrompt />);
    });
    await flush();
    expect(getSeen).not.toHaveBeenCalled();

    mockRecovering = false;
    await act(async () => tree.update(<WhatsNewPrompt />));
    await flush();
    expect(getSeen).toHaveBeenCalledTimes(1);
  });
});
