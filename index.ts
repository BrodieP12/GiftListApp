import { registerRootComponent } from 'expo';

import App from './App';
import { installWebAlert } from './src/services/webAlert';

// On the web, Alert.alert does nothing until this points it at the app's own
// dialog (drawn by WebAlertHost in App.tsx). No effect on phones.
installWebAlert();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
