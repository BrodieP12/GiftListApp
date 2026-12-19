import { Alert } from 'react-native';
import {
  currentWebAlert,
  installWebAlert,
  resetWebAlertForTests,
  resolveWebAlert,
  showWebAlert,
  subscribeWebAlert,
} from './webAlert';

describe('webAlert', () => {
  const originalAlert = Alert.alert;

  beforeEach(() => resetWebAlertForTests());
  afterEach(() => {
    Alert.alert = originalAlert;
  });

  it('shows a single OK when called without buttons', () => {
    showWebAlert('Saved');
    expect(currentWebAlert()).toMatchObject({ title: 'Saved', buttons: [{ text: 'OK' }] });
  });

  it('shows one dialog at a time, in order', () => {
    const seen: (string | null)[] = [];
    subscribeWebAlert((a) => seen.push(a?.title ?? null));
    showWebAlert('First');
    showWebAlert('Second');
    expect(currentWebAlert()?.title).toBe('First');

    resolveWebAlert(currentWebAlert()!.id, { text: 'OK' });
    expect(currentWebAlert()?.title).toBe('Second');
    resolveWebAlert(currentWebAlert()!.id, { text: 'OK' });
    expect(currentWebAlert()).toBeNull();
    expect(seen).toEqual(['First', 'Second', null]);
  });

  it("runs the chosen button's onPress after closing, so it can open another dialog", () => {
    const onPress = jest.fn(() => {
      expect(currentWebAlert()).toBeNull();
      showWebAlert('Deleted');
    });
    const remove = { text: 'Delete', style: 'destructive' as const, onPress };
    showWebAlert('Delete list?', 'This cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, remove]);

    resolveWebAlert(currentWebAlert()!.id, remove);
    expect(onPress).toHaveBeenCalled();
    expect(currentWebAlert()?.title).toBe('Deleted');
  });

  it('calls onDismiss when closed without a button', () => {
    const onDismiss = jest.fn();
    showWebAlert('Hi', undefined, undefined, { cancelable: true, onDismiss });
    resolveWebAlert(currentWebAlert()!.id);
    expect(onDismiss).toHaveBeenCalled();
  });

  it('ignores a second answer to a dialog that already closed', () => {
    const onPress = jest.fn();
    showWebAlert('A', undefined, [{ text: 'OK', onPress }]);
    const { id } = currentWebAlert()!;
    showWebAlert('B');
    resolveWebAlert(id, { text: 'OK', onPress });
    resolveWebAlert(id, { text: 'OK', onPress });
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(currentWebAlert()?.title).toBe('B');
  });

  it('replaces Alert.alert on the web only', () => {
    installWebAlert('android');
    expect(Alert.alert).toBe(originalAlert);
    installWebAlert('ios');
    expect(Alert.alert).toBe(originalAlert);
    installWebAlert('web');
    expect(Alert.alert).toBe(showWebAlert);

    Alert.alert('Oops', 'Something went wrong');
    expect(currentWebAlert()).toMatchObject({ title: 'Oops', message: 'Something went wrong' });
  });
});
