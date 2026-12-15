import React from 'react';
import { Alert, Switch, TextInput } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { FeedbackModal } from './FeedbackModal';
import { FeedbackService } from '../../services/FeedbackService';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../services/FeedbackService', () => ({
  FeedbackService: { submitFeedback: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../../services/PostHogLogger', () => ({ PostHogLogger: { info: jest.fn() } }));
jest.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'u1', email: 'me@example.com' } }),
}));
const { posthog } = jest.requireMock('../../config/posthog');
const { PostHogLogger } = jest.requireMock('../../services/PostHogLogger');

const send = async (anonymous: boolean) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<FeedbackModal visible onClose={jest.fn()} />);
  });
  act(() => tree.root.findByType(TextInput).props.onChangeText('Love it'));
  if (anonymous) act(() => tree.root.findByType(Switch).props.onValueChange(true));
  const sendButton = tree.root.find(
    (n) => n.props.accessibilityLabel === 'Send' && typeof n.props.onPress === 'function',
  );
  await act(async () => {
    await sendButton.props.onPress();
  });
  act(() => tree.unmount());
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

it('records named feedback in analytics', async () => {
  await send(false);
  expect(FeedbackService.submitFeedback).toHaveBeenCalledWith('u1', 'me@example.com', 'Love it', 'general', false);
  expect(posthog.capture).toHaveBeenCalledWith('feedback_submitted', { feedback_type: 'general' });
});

it('sends analytics nothing for anonymous feedback, so it cannot be traced', async () => {
  await send(true);
  expect(FeedbackService.submitFeedback).toHaveBeenCalledWith('u1', 'me@example.com', 'Love it', 'general', true);
  expect(posthog.capture).not.toHaveBeenCalled();
  expect(PostHogLogger.info).not.toHaveBeenCalled();
});
