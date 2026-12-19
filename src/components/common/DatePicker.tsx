/**
 * DatePicker.tsx
 *
 * The date picker for Android and iOS: the system one from
 * @react-native-community/datetimepicker, unchanged. Import it from here
 * rather than from the library so the web version gets `DatePicker.web.tsx`
 * instead, which the bundler picks for web builds; the library has no web
 * picker and draws nothing there.
 */
import DateTimePicker from '@react-native-community/datetimepicker';

export type { DateTimePickerEvent } from '@react-native-community/datetimepicker';
export default DateTimePicker;
