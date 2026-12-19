/**
 * Opens a conversation in the Messages tab from anywhere in the app.
 *
 * `initial: false` keeps the Messages list (`Conversations`) underneath the
 * chat. Without it, the first time the Messages tab is opened this way its
 * stack is built with the chat as its only screen: there is no Back, and
 * tapping the Messages tab can't pop to the list, so the user is stuck in
 * that one chat.
 */
export function goToConversation(navigation: any, conversationId: string) {
  navigation.navigate('MessagesTab', {
    screen: 'Conversation',
    params: { conversationId },
    initial: false,
  });
}
