import 'react-native-gesture-handler/jestSetup';
import React from 'react';
import { Text } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import { goToConversation } from './goToConversation';

// The same shape as the app: tabs, each with its own stack, and the
// Messages stack not yet mounted when a chat is opened from another tab.
const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();
const Screen = () => <Text>screen</Text>;

const ListsStack = () => (
  <Stack.Navigator screenOptions={{ animation: "none" }}>
    <Stack.Screen name="ListDetail" component={Screen} />
  </Stack.Navigator>
);
const MessagesStack = () => (
  <Stack.Navigator screenOptions={{ animation: "none" }}>
    <Stack.Screen name="Conversations" component={Screen} />
    <Stack.Screen name="Conversation" component={Screen} />
  </Stack.Navigator>
);

const messagesRoutes = (ref: ReturnType<typeof createNavigationContainerRef>) => {
  const tabs = ref.getRootState();
  const messages = tabs?.routes.find((r) => r.name === 'MessagesTab');
  return (messages?.state?.routes ?? []).map((r: any) => r.name);
};

it('keeps the Messages list under a chat opened from another tab', async () => {
  const ref = createNavigationContainerRef();
  let tree: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <NavigationContainer ref={ref}>
        <Tab.Navigator>
          <Tab.Screen name="ListsTab" component={ListsStack} />
          <Tab.Screen name="MessagesTab" component={MessagesStack} />
        </Tab.Navigator>
      </NavigationContainer>,
    );
  });

  await act(async () => goToConversation(ref, 'c1'));

  expect(messagesRoutes(ref)).toEqual(['Conversations', 'Conversation']);
  // Back from the chat lands on the list of chats.
  await act(async () => ref.goBack());
  expect(messagesRoutes(ref)).toEqual(['Conversations']);

  await act(async () => tree.unmount());
});
