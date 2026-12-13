import React from 'react';
import { create, act } from 'react-test-renderer';
import { Accelerometer } from 'expo-sensors';
import { FeedbackTrigger } from './FeedbackTrigger';

let mockVisible = false;
const mockRemove = jest.fn();

jest.mock('expo-sensors', () => ({
  Accelerometer: { setUpdateInterval: jest.fn(), addListener: jest.fn() },
}));
jest.mock('react-native-gesture-handler', () => {
  const pan = { onFinalize: () => pan, runOnJS: () => pan };
  return {
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    Gesture: { Pan: () => pan },
  };
});
jest.mock('./FeedbackModal', () => ({ FeedbackModal: () => null }));
jest.mock('../../theme/FeedbackContext', () => ({
  useFeedback: () => ({ isFeedbackVisible: mockVisible, openFeedback: jest.fn(), closeFeedback: jest.fn() }),
}));

describe('FeedbackTrigger shake listener', () => {
  it('removes every accelerometer listener it adds', async () => {
    (Accelerometer.addListener as jest.Mock).mockReturnValue({ remove: mockRemove });
    let tree: ReturnType<typeof create>;
    await act(async () => {
      tree = create(<FeedbackTrigger>{null}</FeedbackTrigger>);
    });

    // Opening and closing the feedback form re-subscribes each time.
    for (const next of [true, false, true]) {
      mockVisible = next;
      await act(async () => tree.update(<FeedbackTrigger>{null}</FeedbackTrigger>));
    }
    const added = (Accelerometer.addListener as jest.Mock).mock.calls.length;
    expect(added).toBe(4);
    expect(mockRemove).toHaveBeenCalledTimes(added - 1); // only the current one is still live

    await act(async () => tree.unmount());
    expect(mockRemove).toHaveBeenCalledTimes(added);
  });
});
