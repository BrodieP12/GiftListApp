import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Switch, Image, ScrollView,
} from 'react-native';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { ListService } from '../services/ListService';
import { useAuth } from '../hooks/useAuth';
import { RetailerService, ProductMatchCandidate, RefinedDetails } from '../services/RetailerService';
import { UserService } from '../services/UserService';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import * as ImagePicker from 'expo-image-picker';
import { FontAwesome5 } from '@expo/vector-icons';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { CrashLogger } from '../services/LoggingService';
import { ImageUploadService, ImageUploadError } from '../services/ImageUploadService';
import { ProductMatchModal } from '../components/modals/ProductMatchModal';
import { ConfirmationModal, ConfirmationButton } from '../components/modals/Confirmation';
import { posthog } from '../config/posthog';
import { GiftItem } from '../types/models';
import { parsePriceInput, formatPriceForInput } from '../utils/price';
import { parseUrlInput, MAX_URL_LENGTH } from '../utils/url';

/**
 * ItemFormScreen
 * ---------------------------------------------------------------------------
 * The form for adding an item to a list (`AddItem` route) and for editing one
 * (`EditItem` route). Both are owner-only and presented as modal sheets from
 * `ListDetailScreen`.
 *
 * Navigation:
 * - `AddItem`: `{ listId }`. `EditItem`: `{ listId, itemId }`; the item is
 *   loaded fresh so the form never starts from stale data.
 * - On save it goes back; the list screen's realtime item subscription shows
 *   the change. Leaving with unsaved changes asks first.
 *
 * Business rules enforced here:
 * - Only the name is required. Price, link, description and photo are
 *   optional; a blank price is stored as "no price".
 * - Links must be web links (see `utils/url`), since other people open them.
 * - A newly picked photo is compressed, moderated and uploaded only when the
 *   form is saved; if that fails, nothing is saved, so the user never thinks a
 *   photo was attached when it wasn't.
 * - When editing, only the fields that changed are sent. The database stamps
 *   the edit time, which tells anyone who already claimed the item that it
 *   changed (see `ItemDetailModal`).
 * - Text lengths match the database limits from migration 013.
 * - "Refine" tidies the name and description (refine-item-details function).
 *   The result is offered in a small card under the Refine link; nothing in
 *   the form changes until the user taps "Use Refined". After the first use
 *   the user is asked, once, whether to refine every time details are filled
 *   in from a link; that choice is the account setting
 *   (`profiles.auto_refine_details`), which a list can override
 *   (`lists.auto_refine_details`). When it is on, the page's details fill
 *   the form straight away and are replaced by the refined version a moment
 *   later, without blocking anything.
 * - Whenever refined text went into the form, an "Undo" link puts back what
 *   was there before (only in fields the user hasn't changed since).
 *
 * Authorization is enforced by RLS: only the list's owner can add or change
 * its items.
 */
type Props = StackScreenProps<AppStackParamList, 'AddItem' | 'EditItem'>;

/** Database limits on item text (migration 013). */
const MAX_NAME_LENGTH = 500;
const MAX_DESCRIPTION_LENGTH = 5000;

/** The form's editable values. */
interface FormValues {
  name: string;
  price: string;
  description: string;
  url: string;
  substitutions: boolean;
  imageUri: string | null;
}

/** An empty form, for adding a new item. */
const EMPTY_FORM: FormValues = {
  name: '', price: '', description: '', url: '', substitutions: false, imageUri: null,
};

/** The form values that show an existing item. */
function itemToForm(item: GiftItem): FormValues {
  return {
    name: item.name,
    price: formatPriceForInput(item.price),
    description: item.description ?? '',
    url: item.url ?? '',
    substitutions: item.substitutions,
    imageUri: item.imageUri ?? null,
  };
}

/** Whether two sets of form values differ. */
function formsDiffer(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as (keyof FormValues)[]).some((key) => a[key] !== b[key]);
}

/** The one-time question after the first Refine: refine every time, then where to turn it on later. */
type RefineDialog = 'askAlways' | 'howToEnable';

/**
 * Refined text: offered in the card under the Refine link, or (once in the
 * form) kept so it can be undone. `before` is what the form held when it was
 * sent, so text typed meanwhile is never replaced or undone.
 */
interface RefineSuggestion {
  before: RefinedDetails;
  after: RefinedDetails;
  automatic: boolean;
}

/**
 * The form with refined text put in, in each field that still holds what was
 * sent to be refined; a field the user changed meanwhile is left alone.
 * @returns The new form, and the text as it went in (for Undo).
 */
function applyRefinement(current: FormValues, { before, after }: RefineSuggestion): {
  form: FormValues;
  applied: RefinedDetails;
} {
  const applied = {
    name: after.name.slice(0, MAX_NAME_LENGTH),
    description: after.description.slice(0, MAX_DESCRIPTION_LENGTH),
  };
  return {
    applied,
    form: {
      ...current,
      name: current.name.trim() === before.name ? applied.name : current.name,
      description: current.description.trim() === before.description ? applied.description : current.description,
    },
  };
}

/** The product details a lookup found, for `mergeMissing`. */
type FoundDetails = { url?: string | null; price?: number | null; description?: string | null; name?: string | null };

/**
 * The form with the fields the user left empty filled from a found product.
 * Fields the user already typed are never overwritten.
 */
function mergeMissing(current: FormValues, found: FoundDetails): FormValues {
  const currentPrice = parsePriceInput(current.price);
  const priceIsEmpty = currentPrice.ok && !currentPrice.value;
  return {
    ...current,
    name: current.name.trim() || !found.name ? current.name : found.name.slice(0, MAX_NAME_LENGTH),
    url: current.url.trim() || !found.url ? current.url : found.url,
    price: priceIsEmpty && found.price ? found.price.toFixed(2) : current.price,
    description: current.description.trim() || !found.description
      ? current.description
      : found.description.slice(0, MAX_DESCRIPTION_LENGTH),
  };
}

/** Whether `uri` is a photo picked on this device that still needs uploading. */
function isLocalImage(uri: string | null): uri is string {
  return Boolean(uri) && !/^https?:\/\//i.test(uri as string);
}

/** Add or edit an item; see the file comment above. */
export const ItemFormScreen = ({ route, navigation }: Props) => {
  const { colors } = useAppTheme();
  const { user, updateAutoRefineDetails } = useAuth();
  const styles = createStyles(colors);

  const listId = route.params?.listId;
  const itemId = route.name === 'EditItem' ? (route.params as { itemId?: string }).itemId : undefined;
  const isEditing = Boolean(itemId);

  const [form, setForm] = useState<FormValues>(EMPTY_FORM);
  const [initialForm, setInitialForm] = useState<FormValues>(EMPTY_FORM);
  const [loadingItem, setLoadingItem] = useState(isEditing);

  const [submitting, setSubmitting] = useState(false);
  // The compress/moderate/upload step can take a few seconds, so the button
  // says so instead of showing a bare spinner.
  const [uploadingImage, setUploadingImage] = useState(false);
  const [autoFilling, setAutoFilling] = useState(false);
  const [refining, setRefining] = useState(false);
  const [suggestion, setSuggestion] = useState<RefineSuggestion | null>(null);
  // The last refinement that went into the form, for Undo.
  const [undoable, setUndoable] = useState<RefineSuggestion | null>(null);
  const [refineDialog, setRefineDialog] = useState<RefineDialog | null>(null);
  // This list's "refine every time" choice; null uses the account setting.
  const [listAutoRefine, setListAutoRefine] = useState<boolean | null>(null);
  // Ask "refine every time?" at most once per visit to the form.
  const askedAlwaysRef = useRef(false);

  const [findingOnline, setFindingOnline] = useState(false);
  const [matchModalVisible, setMatchModalVisible] = useState(false);
  const [matchCandidates, setMatchCandidates] = useState<ProductMatchCandidate[]>([]);
  const [lastSearchQuery, setLastSearchQuery] = useState('');
  const [effectiveRetailers, setEffectiveRetailers] = useState<string[] | undefined>(undefined);

  // Set once a save succeeds, so leaving afterwards doesn't ask about
  // unsaved changes.
  const savedRef = useRef(false);
  const isDirty = formsDiffer(form, initialForm);
  // The latest form, for code that runs after an await.
  const formRef = useRef(form);
  formRef.current = form;
  // A refine can finish after the form closed; its answer is then dropped.
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  // "Refine every time": this list's choice if it made one, else the account's.
  const accountAutoRefine = user?.autoRefineDetails ?? null;
  const autoRefine = listAutoRefine ?? accountAutoRefine ?? false;
  // Nobody has chosen yet, so the first approved Refine asks.
  const refineChoiceUndecided = listAutoRefine === null && accountAutoRefine === null;

  /** Changes one field of the form. */
  const setField = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  // This screen needs a list (and, when editing, an item). A malformed deep
  // link could arrive without them, so send the user back.
  useEffect(() => {
    if (!listId) {
      Alert.alert('Error', 'This list could not be found.', [
        { text: 'Go Back', onPress: () => navigation.goBack() },
      ]);
    }
  }, [listId, navigation]);

  // Editing: load the item and fill the form with it.
  useEffect(() => {
    if (!itemId) return;
    let cancelled = false;
    ListService.getItem(itemId)
      .then((item) => {
        if (cancelled) return;
        if (!item) {
          Alert.alert('Item Not Found', 'This item may have been deleted.', [
            { text: 'Go Back', onPress: () => navigation.goBack() },
          ]);
          return;
        }
        const values = itemToForm(item);
        setForm(values);
        setInitialForm(values);
      })
      .catch((err) => {
        if (cancelled) return;
        CrashLogger.error(err, 'ItemFormScreen.loadItem');
        Alert.alert('Error', 'Could not load this item. Please try again.', [
          { text: 'Go Back', onPress: () => navigation.goBack() },
        ]);
      })
      .finally(() => {
        if (!cancelled) setLoadingItem(false);
      });
    return () => { cancelled = true; };
  }, [itemId, navigation]);

  // The stores "Find Online" searches: the list's own choice if it has one,
  // otherwise the user's account preference.
  useEffect(() => {
    if (!listId) return;
    ListService.getList(listId).then((l) => {
      if (!l) return;
      setListAutoRefine(l.autoRefineDetails ?? null);
      if (!l.inheritStorePreferences && l.preferredRetailers && l.preferredRetailers.length > 0) {
        setEffectiveRetailers(l.preferredRetailers);
      } else if (user?.preferredRetailers && user.preferredRetailers.length > 0) {
        setEffectiveRetailers(user.preferredRetailers);
      }
    }).catch((err) => {
      CrashLogger.error(err, 'ItemFormScreen.loadListPreferences');
    });
  }, [listId, user?.preferredRetailers]);

  // Ask before throwing away unsaved changes (back button, swipe down, etc.).
  useEffect(() => {
    return navigation.addListener('beforeRemove', (event) => {
      if (!isDirty || savedRef.current || submitting) return;
      event.preventDefault();
      Alert.alert('Discard changes?', 'Your changes to this item have not been saved.', [
        { text: 'Keep Editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(event.data.action) },
      ]);
    });
  }, [navigation, isDirty, submitting]);

  /** Fills in the fields the user left empty from a found product (see `mergeMissing`). */
  const fillMissingFields = (found: FoundDetails) => {
    setForm((current) => mergeMissing(current, found));
  };

  /** Applies the product the user chose in the match picker. */
  const handleMatchSelected = (match: ProductMatchCandidate) => {
    fillMissingFields(match);
    setMatchModalVisible(false);
  };

  /** Searches stores for the item by name (and photo) and offers the matches. */
  const handleFindOnline = async () => {
    if (!form.name.trim()) {
      Alert.alert('Item Name Needed', 'Enter a product name first so we know what to search for.');
      return;
    }

    setFindingOnline(true);
    try {
      const result = await RetailerService.findProductListing(form.name, form.imageUri, effectiveRetailers);
      setLastSearchQuery(result.searchQuery);

      if (!result.candidates.length) {
        Alert.alert('No Listing Found', 'Could not find a matching online listing. Try a more specific name.');
        return;
      }

      if (result.candidates.length === 1) {
        fillMissingFields(result.candidates[0]);
      } else {
        setMatchCandidates(result.candidates);
        setMatchModalVisible(true);
      }
    } catch (err) {
      Alert.alert('Lookup Failed', err instanceof Error ? err.message : 'Could not search online.');
    } finally {
      setFindingOnline(false);
    }
  };

  /**
   * Reads the product page at the typed link and fills in the fields the user
   * left empty. Best effort: on failure the user just types the details.
   */
  const handleAutoFillFromLink = async () => {
    const parsed = parseUrlInput(form.url);
    if (!parsed.ok || !parsed.value) {
      Alert.alert('Link Needed', parsed.ok ? 'Paste a product link first.' : parsed.message);
      return;
    }

    setAutoFilling(true);
    setSuggestion(null);
    setUndoable(null);
    let filled: FormValues;
    let before: FormValues;
    try {
      // Never throws: resolves to {} when the page couldn't be read.
      const data = await RetailerService.fetchItemMetadata(parsed.value);
      if (!data.title && !data.price && !data.description) {
        Alert.alert('Could Not Read Link', 'We could not get the details from that page. Please type them in.');
        return;
      }
      before = formRef.current;
      filled = mergeMissing(before, { name: data.title, price: data.price, description: data.description });
      setForm(filled);
    } finally {
      setAutoFilling(false);
    }

    // "Refine every time": tidy what the page gave once it comes back, without
    // holding up the form (Undo puts the page text back). Text the user typed
    // themselves is left alone.
    const pageFilledText = filled.name !== before.name || filled.description !== before.description;
    if (autoRefine && pageFilledText) {
      refine({ name: filled.name.trim(), description: filled.description.trim() }, parsed.value, true);
    }
  };

  /**
   * Asks for a refined version of `before` and offers it in the card. A
   * refine the user asked for reports problems; an automatic one is silent,
   * since the page's own text is already in the form.
   */
  const refine = async (before: RefinedDetails, link: string | null, automatic: boolean) => {
    setSuggestion(null);
    setUndoable(null);
    setRefining(true);
    let after: RefinedDetails;
    try {
      after = await RetailerService.refineItemDetails(before, link);
    } catch (err) {
      if (!automatic && mountedRef.current) {
        Alert.alert('Refine Failed', err instanceof Error ? err.message : 'Please try again.');
      }
      return;
    } finally {
      if (mountedRef.current) setRefining(false);
    }
    if (!mountedRef.current || savedRef.current) return;

    if (after.name === before.name && after.description === before.description) {
      if (!automatic) Alert.alert('Already Looks Good', 'Refine didn’t find anything to change.');
      return;
    }
    if (automatic) {
      // Straight in, with Undo; nothing to approve.
      const { form: next, applied } = applyRefinement(formRef.current, { before, after, automatic });
      setForm(next);
      setUndoable({ before, after: applied, automatic });
      posthog?.capture('item_details_refined', { automatic, accepted: true });
    } else {
      setSuggestion({ before, after, automatic });
    }
  };

  /** The Refine link: refines the current name and description. */
  const handleRefine = () => {
    const before = { name: form.name.trim(), description: form.description.trim() };
    if (!before.name && !before.description) {
      Alert.alert('Nothing to Refine', 'Fill in the details from the link first.');
      return;
    }
    const link = parseUrlInput(form.url);
    refine(before, link.ok ? link.value : null, false);
  };

  /**
   * Puts the refined text in the form, except in a field the user changed
   * since it was sent; then, the first time, asks about "every time".
   */
  const acceptSuggestion = () => {
    if (!suggestion) return;
    const { form: next, applied } = applyRefinement(form, suggestion);
    setForm(next);
    setSuggestion(null);
    setUndoable({ ...suggestion, after: applied });
    posthog?.capture('item_details_refined', { automatic: suggestion.automatic, accepted: true });

    if (refineChoiceUndecided && !askedAlwaysRef.current) {
      askedAlwaysRef.current = true;
      setRefineDialog('askAlways');
    }
  };

  /**
   * Puts back the text from before the refinement, in each field that still
   * holds the refined text (a field edited since keeps the edit).
   */
  const undoRefine = () => {
    if (!undoable) return;
    const { before, after, automatic } = undoable;
    setForm((current) => ({
      ...current,
      name: current.name.trim() === after.name ? before.name : current.name,
      description: current.description.trim() === after.description ? before.description : current.description,
    }));
    setUndoable(null);
    posthog?.capture('item_refine_undone', { automatic });
  };

  /** Closes the card and keeps the form as it is. */
  const dismissSuggestion = () => {
    posthog?.capture('item_details_refined', { automatic: suggestion?.automatic ?? false, accepted: false });
    setSuggestion(null);
  };

  /**
   * Saves the answer to "refine every time?" as the account setting. A "no"
   * is saved too, so the question isn't asked again, and is followed by
   * where to turn it on later.
   */
  const answerAlways = async (always: boolean) => {
    setRefineDialog(always ? null : 'howToEnable');
    posthog?.capture('auto_refine_prompt_answered', { enabled: always });
    if (!user) return;
    try {
      await UserService.updateAutoRefineDetails(user.uid, always);
      updateAutoRefineDetails(always);
    } catch (err) {
      CrashLogger.error(err, 'ItemFormScreen.saveAutoRefine');
      if (always) {
        Alert.alert('Not Saved', 'Could not turn on Refine for every link. You can turn it on in Settings › List Preferences.');
      }
    }
  };

  /**
   * Opens the system photo picker so the user can attach a picture.
   *
   * No permission is requested first: the picker (Android's Photo Picker,
   * iOS's PHPicker) hands back only the photo the user chooses, so it needs
   * no storage or photo-library permission. Asking anyway broke uploads on
   * Android 12 and older, because the app blocks the storage permissions
   * that request depends on, so it always came back "denied".
   *
   * The photo stays on the device until the form is saved (see `handleSave`).
   */
  const handlePickImage = async () => {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
    } catch (err) {
      Alert.alert('Could not open photos', err instanceof Error ? err.message : 'Please try again.');
      return;
    }

    if (!result.canceled) {
      setField('imageUri', result.assets[0].uri);
    }
  };

  /**
   * Uploads a newly picked photo. Returns its public URL, the unchanged URL of
   * an existing photo, or `null` for none; returns `undefined` (after telling
   * the user) if the upload failed, so the save stops.
   */
  const uploadPhotoIfNeeded = async (uri: string | null): Promise<string | null | undefined> => {
    if (!isLocalImage(uri)) return uri;
    setUploadingImage(true);
    try {
      return await ImageUploadService.uploadItemImage(uri, route.name);
    } catch (uploadError) {
      const isUploadError = uploadError instanceof ImageUploadError;
      Alert.alert(
        isUploadError && uploadError.reason === 'nsfw' ? 'Photo Not Allowed' : 'Photo Upload Failed',
        isUploadError ? uploadError.message : 'Failed to upload the photo. Please try again.'
      );
      return undefined;
    } finally {
      setUploadingImage(false);
    }
  };

  /**
   * Validates the form, uploads a new photo if one was picked, then adds the
   * item or saves the changed fields, and goes back.
   */
  const handleSave = async () => {
    if (!listId || !user) return;

    const name = form.name.trim();
    if (!name) {
      Alert.alert('Required', 'Please enter an item name.');
      return;
    }
    const price = parsePriceInput(form.price);
    if (!price.ok) {
      Alert.alert('Check the Price', price.message);
      return;
    }
    const url = parseUrlInput(form.url);
    if (!url.ok) {
      Alert.alert('Check the Link', url.message);
      return;
    }
    if (isEditing && !isDirty) {
      navigation.goBack();
      return;
    }

    setSubmitting(true);
    try {
      const imageUri = await uploadPhotoIfNeeded(form.imageUri);
      if (imageUri === undefined) return;

      const values: Partial<GiftItem> = {
        name,
        price: price.value,
        description: form.description.trim(),
        url: url.value,
        substitutions: form.substitutions,
        imageUri,
      };

      if (itemId) {
        const changed = changedFields(values, initialForm);
        await ListService.updateItem(itemId, changed);
        posthog?.capture('item_updated', { changed_fields: Object.keys(changed) });
      } else {
        await ListService.addItem(listId, user.uid, values);
        posthog?.capture('item_created', {
          has_image: Boolean(imageUri),
          has_product_url: Boolean(url.value),
          has_price: price.value !== null,
          allows_substitutions: form.substitutions,
        });
      }
      savedRef.current = true;
      navigation.goBack();
    } catch (e) {
      CrashLogger.error(e, isEditing ? 'ItemFormScreen.updateItem' : 'ItemFormScreen.addItem');
      Alert.alert('Error', isEditing
        ? 'Failed to save your changes. Please try again.'
        : 'Failed to add item. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!listId) return <View style={styles.container} />;

  if (loadingItem) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  // One lookup or save at a time, so a late answer can't land after a save.
  // A refine doesn't block saving: its card is just dropped if the form closes.
  const busy = submitting || autoFilling || findingOnline;
  const showRefine = Boolean(form.url.trim() && (form.name.trim() || form.description.trim()));
  // Undo stays while a field still holds the refined text and differs from before.
  const canUndo = Boolean(undoable && (
    (form.name.trim() === undoable.after.name && undoable.after.name !== undoable.before.name) ||
    (form.description.trim() === undoable.after.description &&
      undoable.after.description !== undoable.before.description)
  ));
  const showFindOnline = Boolean(
    form.name.trim() && (!form.url.trim() || !form.price.trim() || !form.description.trim())
  );

  return (
    <KeyboardAwareScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      enableOnAndroid={true}
      extraScrollHeight={120}
      contentContainerStyle={styles.scrollContent}>

      <TouchableOpacity
        style={styles.imageBtn}
        onPress={handlePickImage}
        accessibilityRole="button"
        accessibilityLabel={form.imageUri ? 'Change photo' : 'Add photo'}
      >
        {form.imageUri ? (
          <Image source={{ uri: form.imageUri }} style={styles.image} />
        ) : (
          <>
            <FontAwesome5 name="camera" size={32} color={colors.textDim} style={{ marginBottom: 8 }} />
            <Text style={styles.imageBtnText}>Add Photo</Text>
          </>
        )}
      </TouchableOpacity>
      {form.imageUri && (
        <TouchableOpacity style={styles.removePhotoBtn} onPress={() => setField('imageUri', null)}>
          <FontAwesome5 name="trash-alt" size={12} color={colors.danger} style={{ marginRight: 6 }} />
          <Text style={[styles.removePhotoText, { color: colors.danger }]}>Remove photo</Text>
        </TouchableOpacity>
      )}

      <Text style={styles.label}>Link (Optional)</Text>
      <View style={styles.urlInputWrapper}>
        <FontAwesome5 name="link" size={16} color={colors.textDim} style={styles.inputIcon} />
        <TextInput
          style={[styles.input, styles.urlInput]}
          placeholder="https://..."
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          maxLength={MAX_URL_LENGTH}
          value={form.url}
          onChangeText={(text) => setField('url', text)}
        />
      </View>
      {form.url.trim() ? (
        <TouchableOpacity
          style={[
            styles.autoFillBtn,
            styles.linkFillBtn,
            showRefine && styles.linkFillBtnWithRefine,
            { borderColor: colors.primary, backgroundColor: colors.card },
          ]}
          onPress={handleAutoFillFromLink}
          disabled={busy || refining}
          accessibilityRole="button"
          accessibilityLabel="Fill in details from link"
          accessibilityState={{ busy: autoFilling, disabled: busy }}
        >
          {autoFilling ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <FontAwesome5 name="magic" size={14} color={colors.primary} />
          )}
          <Text style={[styles.autoFillText, { color: colors.primary }]}>
              {autoFilling ? 'Reading link...' : 'Fill In Details From Link'}
          </Text>
        </TouchableOpacity>
      ) : (
        <Text style={[styles.helperText, { color: colors.textDim }]}>
          Paste a store link to fill in the details for you.
        </Text>
      )}
      {/* One refine line at a time: Undo takes the Refine link's place. */}
      {showRefine && !canUndo && (
        <TouchableOpacity
          style={styles.refineLink}
          onPress={handleRefine}
          disabled={busy || refining}
          accessibilityRole="button"
          accessibilityLabel="Refine name and description"
          accessibilityHint="Tidies up details read from the store page. You can review the changes first."
          accessibilityState={{ busy: refining, disabled: busy || refining }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <FontAwesome5 name="pencil-alt" size={11} color={colors.primary} />
          <Text style={[styles.refineText, { color: colors.primary }]}>Refine</Text>
          {refining && <ActivityIndicator size="small" color={colors.primary} />}
        </TouchableOpacity>
      )}
      {canUndo && undoable && (
        <View style={styles.undoRow} accessibilityLiveRegion="polite">
          <FontAwesome5 name="check" size={11} color={colors.textDim} />
          <Text style={[styles.undoText, { color: colors.textDim }]}>
            {undoable.automatic ? 'Refined automatically' : 'Refined'}
          </Text>
          <TouchableOpacity
            style={styles.undoBtn}
            onPress={undoRefine}
            accessibilityRole="button"
            accessibilityLabel="Undo refine"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <FontAwesome5 name="undo" size={11} color={colors.primary} />
            <Text style={[styles.refineText, { color: colors.primary }]}>Undo</Text>
          </TouchableOpacity>
        </View>
      )}
      {suggestion && (
        <RefineSuggestionCard
          suggestion={suggestion}
          colors={colors}
          styles={styles}
          onUse={acceptSuggestion}
          onDismiss={dismissSuggestion}
        />
      )}

      <Text style={styles.label}>Item Name</Text>
      <TextInput
        style={styles.input}
        placeholder="e.g. Lego Star Wars Set"
        placeholderTextColor={colors.textDim}
        maxLength={MAX_NAME_LENGTH}
        value={form.name}
        onChangeText={(text) => setField('name', text)}
      />
      {showFindOnline && (
        <TouchableOpacity
          style={[styles.autoFillBtn, { borderColor: colors.primary, backgroundColor: colors.card }]}
          onPress={handleFindOnline}
          disabled={busy}
        >
          {findingOnline ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <FontAwesome5 name="magic" size={14} color={colors.primary} />
          )}
          <Text style={[styles.autoFillText, { color: colors.primary }]}>
            {findingOnline ? 'Searching online...' : 'Find Online & Auto-Fill Missing Details'}
          </Text>
        </TouchableOpacity>
      )}

      <Text style={styles.label}>Allow Substitutions?</Text>
      <Switch
        trackColor={{ false: colors.border, true: colors.primary }}
        thumbColor={colors.switchThumb}
        ios_backgroundColor={colors.border}
        onValueChange={(value) => setField('substitutions', value)}
        value={form.substitutions}
        style={styles.switch}
      />

      <Text style={styles.label}>Price (Optional)</Text>
      <TextInput
        style={styles.input}
        placeholder="0.00"
        placeholderTextColor={colors.textDim}
        keyboardType="decimal-pad"
        value={form.price}
        onChangeText={(text) => setField('price', text)}
      />

      <Text style={styles.label}>Description (Optional)</Text>
      <TextInput
        style={styles.input}
        placeholder="Size, color, or specific details"
        placeholderTextColor={colors.textDim}
        maxLength={MAX_DESCRIPTION_LENGTH}
        value={form.description}
        onChangeText={(text) => setField('description', text)}
        multiline
      />

      <TouchableOpacity style={styles.btn} onPress={handleSave} disabled={busy}>
        {submitting ? (
          <View style={styles.btnLoadingRow}>
            <ActivityIndicator color={colors.onPrimary} />
            {uploadingImage && <Text style={styles.btnLoadingText}>Uploading photo...</Text>}
          </View>
        ) : (
          <Text style={styles.btnText}>{isEditing ? 'Save Changes' : 'Save Item'}</Text>
        )}
      </TouchableOpacity>

      <ConfirmationModal
        visible={refineDialog !== null}
        type="info"
        onCancel={() => setRefineDialog(null)}
        {...refineDialogProps(refineDialog, {
          close: () => setRefineDialog(null),
          answerAlways,
        })}
      />

      <ProductMatchModal
        visible={matchModalVisible}
        searchQuery={lastSearchQuery}
        candidates={matchCandidates}
        onSelect={handleMatchSelected}
        onClose={() => setMatchModalVisible(false)}
      />
    </KeyboardAwareScrollView>
  );
};

/**
 * The refined name/description, offered under the Refine link. Shows only
 * the fields that changed, old text struck through above the new.
 */
function RefineSuggestionCard({
  suggestion,
  colors,
  styles,
  onUse,
  onDismiss,
}: {
  suggestion: RefineSuggestion;
  colors: ThemeColors;
  styles: ReturnType<typeof createStyles>;
  onUse: () => void;
  onDismiss: () => void;
}) {
  const { before, after } = suggestion;
  const rows = [
    { label: 'Name', before: before.name, after: after.name },
    { label: 'Description', before: before.description, after: after.description },
  ].filter((row) => row.before !== row.after);

  return (
    <View
      style={[styles.suggestionCard, { borderColor: colors.primary, backgroundColor: colors.card }]}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.suggestionHeader}>
        <FontAwesome5 name="pencil-alt" size={11} color={colors.primary} />
        <Text style={[styles.suggestionTitle, { color: colors.primary }]}>
          Refined suggestion
        </Text>
      </View>
      <ScrollView style={styles.suggestionScroll} contentContainerStyle={{ gap: 10 }} nestedScrollEnabled>
        {rows.map((row) => (
          <View key={row.label}>
            <Text style={[styles.reviewLabel, { color: colors.textDim }]}>{row.label}</Text>
            {!!row.before && (
              <Text style={[styles.reviewBefore, { color: colors.textDim }]} numberOfLines={3}>
                {row.before}
              </Text>
            )}
            <Text style={[styles.reviewAfter, { color: colors.text }]}>{row.after || '(no description)'}</Text>
          </View>
        ))}
      </ScrollView>
      <View style={styles.suggestionActions}>
        <TouchableOpacity
          style={[styles.suggestionUse, { backgroundColor: colors.primary }]}
          onPress={onUse}
          accessibilityRole="button"
        >
          <Text style={[styles.suggestionUseText, { color: colors.onPrimary }]}>Use Refined</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onDismiss} accessibilityRole="button" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={[styles.suggestionKeep, { color: colors.textDim }]}>Keep Original</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** Title, message and buttons of the one-time "refine every time?" dialog. */
function refineDialogProps(
  dialog: RefineDialog | null,
  ctx: { close: () => void; answerAlways: (always: boolean) => void }
): { title: string; message: string; buttons: ConfirmationButton[] } {
  if (dialog === 'askAlways') {
    return {
      title: 'Refine Every Time?',
      message:
        'Would you like Refine to tidy up the details every time you fill them in from a link? You can always undo it.',
      buttons: [
        { text: 'Yes, Every Time', variant: 'primary', onPress: () => ctx.answerAlways(true) },
        { text: 'No Thanks', variant: 'cancel', onPress: () => ctx.answerAlways(false) },
      ],
    };
  }
  return {
    title: 'No Problem',
    message:
      'You can turn it on for one list in that list’s settings, or for all your lists in Settings › List Preferences.',
    buttons: [{ text: 'OK', variant: 'primary', onPress: ctx.close }],
  };
}

/**
 * The fields of `values` that differ from the item as it was loaded, so an
 * edit only writes what the user changed.
 */
export function changedFields(values: Partial<GiftItem>, initial: FormValues): Partial<GiftItem> {
  const initialPrice = parsePriceInput(initial.price);
  const before = {
    name: initial.name.trim(),
    price: initialPrice.ok ? initialPrice.value : null,
    description: initial.description.trim(),
    url: initial.url.trim() || null,
    substitutions: initial.substitutions,
    imageUri: initial.imageUri,
  };
  const changed: Partial<GiftItem> = {};
  (Object.keys(before) as (keyof typeof before)[]).forEach((key) => {
    if (values[key] !== before[key]) {
      (changed as Record<string, unknown>)[key] = values[key];
    }
  });
  return changed;
}

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  center: { justifyContent: 'center', alignItems: 'center' },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 5, color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.card,
    marginBottom: 20,
  },
  urlInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    backgroundColor: colors.card,
  },
  urlInput: {
    borderWidth: 0,
    marginBottom: 0,
    flex: 1,
    paddingLeft: 40,
    backgroundColor: 'transparent',
    color: colors.text,
  },
  inputIcon: { position: 'absolute', left: 12, zIndex: 1 },
  helperText: { fontSize: 12, marginBottom: 20, color: colors.primary },
  switch: { alignSelf: 'flex-start', marginBottom: 16 },
  btn: {
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
    backgroundColor: colors.primary,
  },
  btnText: { fontSize: 16, fontWeight: 'bold', color: colors.onPrimary },
  btnLoadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btnLoadingText: { fontSize: 14, fontWeight: '600', color: colors.onPrimary },
  imageBtn: {
    height: 150,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  imageBtnText: { fontSize: 16, fontWeight: '600', color: colors.textDim },
  image: { width: '100%', height: '100%' },
  removePhotoBtn: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', marginBottom: 12 },
  removePhotoText: { fontSize: 13, fontWeight: '600' },
  scrollContent: { padding: 20, paddingBottom: 40 },
  autoFillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginTop: -8,
    marginBottom: 20,
  },
  autoFillText: { fontSize: 13, fontWeight: '600' },
  linkFillBtn: { marginTop: 0 },
  linkFillBtnWithRefine: { marginBottom: 10 },
  refineLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginBottom: 20,
  },
  refineText: { fontSize: 13, fontWeight: '600', textDecorationLine: 'underline' },
  undoRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginBottom: 20 },
  undoText: { fontSize: 13 },
  undoBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 6 },
  suggestionCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: -8,
    marginBottom: 20,
  },
  suggestionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  suggestionTitle: { fontSize: 13, fontWeight: '700' },
  suggestionScroll: { maxHeight: 200 },
  suggestionActions: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 12 },
  suggestionUse: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8 },
  suggestionUseText: { fontSize: 13, fontWeight: '700' },
  suggestionKeep: { fontSize: 13, fontWeight: '600' },
  reviewLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginBottom: 4 },
  reviewBefore: { fontSize: 14, textDecorationLine: 'line-through', marginBottom: 4 },
  reviewAfter: { fontSize: 14, fontWeight: '600' },
});
