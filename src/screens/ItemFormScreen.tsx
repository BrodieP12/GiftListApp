import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Switch, ScrollView,
} from 'react-native';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { ListService } from '../services/ListService';
import { useAuth } from '../hooks/useAuth';
import { usePhotoUploads } from '../hooks/usePhotoUploads';
import { SearchLimitError } from '../services/SearchAllowanceService';
import { SearchAllowanceNote } from '../components/common/SearchAllowanceNote';
import { RetailerService, ProductMatchCandidate, RefinedDetails } from '../services/RetailerService';
import { UserService } from '../services/UserService';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import * as ImagePicker from 'expo-image-picker';
import { FontAwesome5 } from '@expo/vector-icons';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { CrashLogger } from '../services/LoggingService';
import { ImageUploadService, ImageUploadError, isStoredItemImage } from '../services/ImageUploadService';
import { PhotoCarousel } from '../components/common/PhotoCarousel';
import { ProductMatchModal } from '../components/modals/ProductMatchModal';
import { ConfirmationModal, ConfirmationButton } from '../components/modals/Confirmation';
import { posthog } from '../config/posthog';
import { GiftItem, ItemPriority } from '../types/models';
import { ITEM_PRIORITIES, PRIORITY_ICONS, PRIORITY_LABELS } from '../constants/itemPriority';
import {
  MAX_ITEM_TAGS, MAX_TAG_LENGTH, addTag, removeTag, hasTag, isPresetTag, cleanTag, tagChoices,
} from '../constants/itemTags';
import { parsePriceInput, formatPriceForInput } from '../utils/price';
import { parseUrlInput, MAX_URL_LENGTH, linkDomain } from '../utils/url';
import { SharedItemDraft } from '../services/SharedContent';
import { Reveal } from '../components/common/Motion';

/**
 * ItemFormScreen
 * ---------------------------------------------------------------------------
 * The form for adding an item to a list (`AddItem` route) and for editing one
 * (`EditItem` route). Both are owner-only and presented as modal sheets from
 * `ListDetailScreen`.
 *
 * Navigation:
 * - `AddItem`: `{ listId, shared? }`. `EditItem`: `{ listId, itemId }`; the
 *   item is loaded fresh so the form never starts from stale data.
 * - `shared` is something another app shared to GiftList (#24, see
 *   `SharedContent`). Its photos go straight into the form and its link is
 *   read at once, as if the user had pasted it and tapped "Fill In Details
 *   From Link"; the page's photos are added after the shared ones. The
 *   shared text is the name only if the page doesn't give one.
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
 * - Text lengths match the database limits from migration 013, except the
 *   description: free accounts get 500 characters and premium accounts the
 *   database's full 5,000 (see `descriptionLimit`). A live counter under the
 *   field shows how much is used. An item saved with a longer description
 *   before this limit keeps it; it just can't grow.
 * - The name and description keyboards start each sentence with a capital
 *   letter. That is only the keyboard's suggestion: the user can switch to
 *   lower case, and the app never changes what they typed.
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
 * - Priority (#1) is optional: tapping the chosen one again clears it. Tags
 *   (#8) are optional too: tap one to add or remove it, or type your own.
 *   Tags the owner made on their other items are offered first, so a custom
 *   tag is one tap the next time. The limits match the database's (see
 *   `constants/itemTags`).
 *
 * Authorization is enforced by RLS: only the list's owner can add or change
 * its items.
 */
type Props = StackScreenProps<AppStackParamList, 'AddItem' | 'EditItem'>;

/** Database limits on item text (migration 013). */
const MAX_NAME_LENGTH = 500;
/** Longest description on a free account. */
export const FREE_DESCRIPTION_LENGTH = 500;
/** Longest description on a premium account: the database limit. */
export const PREMIUM_DESCRIPTION_LENGTH = 5000;

/**
 * How long an item's description may be. An item that already holds a
 * longer description (saved before the free limit) may keep it, but not
 * grow it.
 * @param isPremium Whether the account is premium.
 * @param savedLength Length of the description the item was loaded with (0 for a new item).
 */
export function descriptionLimit(isPremium: boolean, savedLength = 0): number {
  const planLimit = isPremium ? PREMIUM_DESCRIPTION_LENGTH : FREE_DESCRIPTION_LENGTH;
  return Math.min(PREMIUM_DESCRIPTION_LENGTH, Math.max(planLimit, savedLength));
}
/** Most photos an item can have (migration 017). */
export const MAX_ITEM_PHOTOS = 6;

/** The form's editable values. */
interface FormValues {
  name: string;
  price: string;
  description: string;
  url: string;
  substitutions: boolean;
  /**
   * The photos in order, the first being the cover. Each is a stored photo
   * (item-images), one picked on this device, or one from the store's page
   * at the link; the last two are uploaded through moderation on save.
   */
  imageUris: string[];
  /** How much the owner wants it; null when not set. */
  priority: ItemPriority | null;
  tags: string[];
}

/** An empty form, for adding a new item. */
const EMPTY_FORM: FormValues = {
  name: '', price: '', description: '', url: '', substitutions: false, imageUris: [], priority: null, tags: [],
};

/** The form values that show an existing item. */
function itemToForm(item: GiftItem): FormValues {
  return {
    name: item.name,
    price: formatPriceForInput(item.price),
    description: item.description ?? '',
    url: item.url ?? '',
    substitutions: item.substitutions,
    imageUris: item.imageUris ?? (item.imageUri ? [item.imageUri] : []),
    priority: item.priority ?? null,
    tags: item.tags ?? [],
  };
}

/** Whether two lists (photos, tags) hold the same entries in the same order. */
function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** Whether two sets of form values differ. */
function formsDiffer(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as (keyof FormValues)[]).some((key) => {
    const x = a[key];
    const y = b[key];
    return Array.isArray(x) && Array.isArray(y) ? !sameList(x, y) : x !== y;
  });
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
 * @param maxDescription The account's description limit (`descriptionLimit`).
 * @returns The new form, and the text as it went in (for Undo).
 */
function applyRefinement(current: FormValues, { before, after }: RefineSuggestion, maxDescription: number): {
  form: FormValues;
  applied: RefinedDetails;
} {
  const applied = {
    name: after.name.slice(0, MAX_NAME_LENGTH),
    description: after.description.slice(0, maxDescription),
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
type FoundDetails = {
  url?: string | null; price?: number | null; description?: string | null; name?: string | null;
  images?: string[] | null;
};

/** A store-search match as found details (its one photo, if any). */
function matchDetails(match: ProductMatchCandidate): FoundDetails {
  return { ...match, images: match.image ? [match.image] : null };
}

/**
 * The form with the fields the user left empty filled from a found product.
 * Fields the user already typed are never overwritten; photos are added only
 * when the item has none. A found description is cut to `maxDescription`.
 */
function mergeMissing(current: FormValues, found: FoundDetails, maxDescription: number): FormValues {
  const currentPrice = parsePriceInput(current.price);
  const priceIsEmpty = currentPrice.ok && !currentPrice.value;
  return {
    ...current,
    name: current.name.trim() || !found.name ? current.name : found.name.slice(0, MAX_NAME_LENGTH),
    url: current.url.trim() || !found.url ? current.url : found.url,
    price: priceIsEmpty && found.price ? found.price.toFixed(2) : current.price,
    description: current.description.trim() || !found.description
      ? current.description
      : found.description.slice(0, maxDescription),
    imageUris: current.imageUris.length > 0 || !found.images?.length
      ? current.imageUris
      : found.images.slice(0, MAX_ITEM_PHOTOS),
  };
}

/** `photos` followed by those of `more` it doesn't already have, up to the limit. */
export function withMorePhotos(photos: string[], more: string[]): string[] {
  return [...photos, ...more.filter((uri) => !photos.includes(uri))].slice(0, MAX_ITEM_PHOTOS);
}

/** Whether `uri` is a photo from a store's page (a web address we haven't stored). */
function isLinkImage(uri: string): boolean {
  return /^https?:\/\//i.test(uri) && !isStoredItemImage(uri);
}

/** Add or edit an item; see the file comment above. */
export const ItemFormScreen = ({ route, navigation }: Props) => {
  const { colors } = useAppTheme();
  const { user, updateAutoRefineDetails } = useAuth();
  // Under-13 accounts may add item photos only while a PostHog flag allows
  // it; without it they can still remove photos the item already has.
  const canAddPhotos = usePhotoUploads().itemPhotos;
  const styles = createStyles(colors);

  const listId = route.params?.listId;
  const shared = route.name === 'AddItem' ? (route.params as { shared?: SharedItemDraft }).shared : undefined;
  const itemId = route.name === 'EditItem' ? (route.params as { itemId?: string }).itemId : undefined;
  const isEditing = Boolean(itemId);

  const [form, setForm] = useState<FormValues>(EMPTY_FORM);
  const [initialForm, setInitialForm] = useState<FormValues>(EMPTY_FORM);
  const [loadingItem, setLoadingItem] = useState(isEditing);

  const [submitting, setSubmitting] = useState(false);
  // The compress/moderate/upload step can take a few seconds per photo, so
  // the button says which photo it is on instead of showing a bare spinner.
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  // The photo the carousel shows; set to scroll to a photo just added.
  const [photoFocus, setPhotoFocus] = useState<number | undefined>(undefined);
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
  /** Bumped after each search so the "searches left" line reloads. */
  const [searchesChanged, setSearchesChanged] = useState(0);
  const [matchModalVisible, setMatchModalVisible] = useState(false);
  const [matchCandidates, setMatchCandidates] = useState<ProductMatchCandidate[]>([]);
  const [lastSearchQuery, setLastSearchQuery] = useState('');
  const [effectiveRetailers, setEffectiveRetailers] = useState<string[] | undefined>(undefined);
  // The "add your own tag" box.
  const [customTag, setCustomTag] = useState('');
  // Tags the user made on their other items, offered as chips so they
  // needn't type them again.
  const [savedTags, setSavedTags] = useState<string[]>([]);

  // Set once a save succeeds, so leaving afterwards doesn't ask about
  // unsaved changes.
  const savedRef = useRef(false);
  const isDirty = formsDiffer(form, initialForm);
  const maxDescription = descriptionLimit(Boolean(user?.isPremium), initialForm.description.length);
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

  useEffect(() => {
    if (!user?.uid) return;
    let live = true;
    ListService.getMyTags(user.uid).then((tags) => live && setSavedTags(tags));
    return () => {
      live = false;
    };
  }, [user?.uid]);

  // This screen needs a list (and, when editing, an item). A malformed deep
  // link could arrive without them, so send the user back.
  useEffect(() => {
    if (!listId) {
      Alert.alert('Error', 'This list could not be found.', [
        { text: 'Go Back', onPress: () => navigation.goBack() },
      ]);
    }
  }, [listId, navigation]);

  // Shared from another app: put in its photos and link, then read the link
  // like a pasted one. The shared text is the name only as a fallback.
  const sharedHandledRef = useRef(false);
  useEffect(() => {
    if (!shared || sharedHandledRef.current) return;
    sharedHandledRef.current = true;
    const photos = canAddPhotos ? shared.imageUris : [];
    const seeded: FormValues = {
      ...formRef.current,
      url: shared.url ?? formRef.current.url,
      imageUris: withMorePhotos(formRef.current.imageUris, photos),
    };
    formRef.current = seeded; // read by the link fill below, before the next render
    setForm(seeded);
    posthog?.capture('item_shared_in', {
      has_link: Boolean(shared.url),
      photo_count: photos.length,
      domain: linkDomain(shared.url),
    });

    const nameFallback = () => {
      if (!shared.title || !mountedRef.current) return;
      setForm((current) => (current.name.trim()
        ? current
        : { ...current, name: shared.title!.slice(0, MAX_NAME_LENGTH) }));
    };
    if (shared.url) {
      handleAutoFillFromLink({ addPagePhotos: true }).finally(nameFallback);
    } else {
      nameFallback();
    }
    // Runs once per shared draft; the fill reads the latest form through formRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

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
    setForm((current) => mergeMissing(current, canAddPhotos ? found : { ...found, images: undefined }, maxDescription));
  };

  /** Applies the product the user chose in the match picker. */
  const handleMatchSelected = (match: ProductMatchCandidate) => {
    fillMissingFields(matchDetails(match));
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
      const result = await RetailerService.findProductListing(form.name, form.imageUris[0] ?? null, effectiveRetailers);
      setLastSearchQuery(result.searchQuery);

      if (!result.candidates.length) {
        Alert.alert('No Listing Found', 'Could not find a matching online listing. Try a more specific name.');
        return;
      }

      if (result.candidates.length === 1) {
        fillMissingFields(matchDetails(result.candidates[0]));
      } else {
        setMatchCandidates(result.candidates);
        setMatchModalVisible(true);
      }
    } catch (err) {
      if (err instanceof SearchLimitError) {
        Alert.alert('No Searches Left Today', `${err.message} You can still fill in the details yourself.`);
      } else {
        Alert.alert('Lookup Failed', err instanceof Error ? err.message : 'Could not search online.');
      }
    } finally {
      setFindingOnline(false);
      setSearchesChanged((n) => n + 1);
    }
  };

  /**
   * Reads the product page at the typed link and fills in the fields the user
   * left empty. Best effort: on failure the user just types the details.
   */
  const handleAutoFillFromLink = async (options: { addPagePhotos?: boolean } = {}) => {
    const parsed = parseUrlInput(formRef.current.url);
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
      if (!data.title && !data.price && !data.description && !data.images?.length) {
        Alert.alert('Could Not Read Link', 'We could not get the details from that page. Please type them in.');
        return;
      }
      before = formRef.current;
      filled = mergeMissing(before, {
        name: data.title, price: data.price, description: data.description,
        images: canAddPhotos ? data.images : undefined,
      }, maxDescription);
      // Shared photos came first; the page's fill the remaining slots.
      if (options.addPagePhotos && canAddPhotos && data.images?.length) {
        filled = { ...filled, imageUris: withMorePhotos(before.imageUris, data.images) };
      }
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
      const { form: next, applied } = applyRefinement(formRef.current, { before, after, automatic }, maxDescription);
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
    const { form: next, applied } = applyRefinement(form, suggestion, maxDescription);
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
   * Opens the system photo picker so the user can add a picture (up to
   * MAX_ITEM_PHOTOS).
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
    if (form.imageUris.length >= MAX_ITEM_PHOTOS) {
      Alert.alert('Photo Limit', `An item can have up to ${MAX_ITEM_PHOTOS} photos. Remove one to add another.`);
      return;
    }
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
      const uri = result.assets[0].uri;
      const next = [...formRef.current.imageUris, uri].slice(0, MAX_ITEM_PHOTOS);
      setField('imageUris', next);
      setPhotoFocus(next.length - 1);
    }
  };

  /** Removes the photo at `index`. */
  const removePhoto = (index: number) => {
    setField('imageUris', form.imageUris.filter((_, i) => i !== index));
  };

  /** Chooses a priority, or clears it when the chosen one is tapped again. */
  const togglePriority = (priority: ItemPriority) => {
    setField('priority', form.priority === priority ? null : priority);
  };

  /** Adds or removes a tag. */
  const toggleTag = (tag: string) => {
    setField('tags', hasTag(form.tags, tag) ? removeTag(form.tags, tag) : addTag(form.tags, tag));
  };

  /** Adds the tag typed in the "add your own" box. */
  const addCustomTag = () => {
    const tag = cleanTag(customTag);
    if (!tag) return;
    if (!hasTag(form.tags, tag) && form.tags.length >= MAX_ITEM_TAGS) {
      Alert.alert('Tag Limit', `An item can have up to ${MAX_ITEM_TAGS} tags. Remove one to add another.`);
      return;
    }
    setField('tags', addTag(form.tags, tag));
    setCustomTag('');
  };

  /** Moves the photo at `index` to the front, making it the cover. */
  const makeCover = (index: number) => {
    const uris = form.imageUris;
    setField('imageUris', [uris[index], ...uris.filter((_, i) => i !== index)]);
    setPhotoFocus(0);
  };

  /**
   * Uploads every photo not yet stored (picked on this device, or from the
   * store's page), in order, through moderation. Returns the stored photos'
   * URLs, or `undefined` (after telling the user) if one failed, so the save
   * stops. Photos uploaded before a failure stay uploaded, and a flagged
   * photo is taken out of the form, so saving again picks up where it was.
   */
  const uploadPhotosIfNeeded = async (uris: string[]): Promise<string[] | undefined> => {
    const pending = uris.filter((uri) => !isStoredItemImage(uri)).length;
    if (pending === 0) return uris;

    const stored: string[] = [];
    let current = 0;
    for (let i = 0; i < uris.length; i++) {
      const uri = uris[i];
      if (isStoredItemImage(uri)) {
        stored.push(uri);
        continue;
      }
      current += 1;
      setUploadProgress(pending > 1 ? `Uploading photo ${current} of ${pending}...` : 'Uploading photo...');
      try {
        stored.push(isLinkImage(uri)
          ? await ImageUploadService.uploadItemImageFromUrl(uri, `${route.name}:link`)
          : await ImageUploadService.uploadItemImage(uri, route.name));
      } catch (uploadError) {
        const flagged = uploadError instanceof ImageUploadError && uploadError.reason === 'nsfw';
        setField('imageUris', [...stored, ...(flagged ? [] : [uri]), ...uris.slice(i + 1)]);
        setUploadProgress(null);
        Alert.alert(
          flagged ? 'Photo Not Allowed' : 'Photo Upload Failed',
          flagged
            ? `${(uploadError as Error).message} It has been removed from this item.`
            : uploadError instanceof ImageUploadError
              ? uploadError.message
              : 'Failed to upload the photo. Please try again.',
        );
        return undefined;
      }
    }
    setUploadProgress(null);
    setField('imageUris', stored);
    return stored;
  };

  /**
   * Validates the form, uploads any new photos, then adds the item or saves
   * the changed fields, and goes back.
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
      const imageUris = await uploadPhotosIfNeeded(form.imageUris);
      if (imageUris === undefined) return;

      const values: Partial<GiftItem> = {
        name,
        price: price.value,
        description: form.description.trim(),
        url: url.value,
        substitutions: form.substitutions,
        imageUris,
        priority: form.priority,
        tags: form.tags,
      };

      if (itemId) {
        const changed = changedFields(values, initialForm);
        await ListService.updateItem(itemId, changed);
        posthog?.capture('item_updated', { changed_fields: Object.keys(changed) });
      } else {
        await ListService.addItem(listId, user.uid, values);
        posthog?.capture('item_created', {
          has_image: imageUris.length > 0,
          photo_count: imageUris.length,
          has_product_url: Boolean(url.value),
          has_price: price.value !== null,
          allows_substitutions: form.substitutions,
          priority: form.priority,
          tag_count: form.tags.length,
          // Only whether tags are presets: what people type stays private.
          custom_tag_count: form.tags.filter((tag) => !isPresetTag(tag)).length,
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

      {form.imageUris.length === 0 ? (!canAddPhotos ? null : (
        <TouchableOpacity
          style={styles.imageBtn}
          onPress={handlePickImage}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Add photo"
        >
          <FontAwesome5 name="camera" size={32} color={colors.textDim} style={{ marginBottom: 8 }} />
          <Text style={styles.imageBtnText}>Add Photo</Text>
        </TouchableOpacity>
      )) : (
        <>
          <PhotoCarousel
            uris={form.imageUris}
            height={200}
            focusIndex={photoFocus}
            style={styles.photoCarousel}
            accessibilityLabel="Item photo"
            renderOverlay={(index) => (
              <View style={styles.photoActions} pointerEvents="box-none">
                {index === 0 ? (
                  <View style={styles.photoChip}>
                    <Text style={styles.photoChipText}>Cover</Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.photoChip}
                    onPress={() => makeCover(index)}
                    disabled={busy}
                    accessibilityRole="button"
                  >
                    <Text style={styles.photoChipText}>Make cover</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.photoChip}
                  onPress={() => removePhoto(index)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo"
                >
                  <FontAwesome5 name="trash-alt" size={12} color={colors.onPrimary} />
                  <Text style={[styles.photoChipText, { marginLeft: 6 }]}>Remove</Text>
                </TouchableOpacity>
              </View>
            )}
          />
          <View style={styles.photoFooter}>
            <Text style={[styles.photoCount, { color: colors.textDim }]}>
              {form.imageUris.length} of {MAX_ITEM_PHOTOS} photos
            </Text>
            {canAddPhotos && form.imageUris.length < MAX_ITEM_PHOTOS && (
              <TouchableOpacity
                style={styles.addPhotoBtn}
                onPress={handlePickImage}
                disabled={busy}
                accessibilityRole="button"
              >
                <FontAwesome5 name="plus" size={12} color={colors.primary} style={{ marginRight: 6 }} />
                <Text style={[styles.addPhotoText, { color: colors.primary }]}>Add photo</Text>
              </TouchableOpacity>
            )}
          </View>
        </>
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
          onPress={() => handleAutoFillFromLink()}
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
        autoCapitalize="sentences"
        value={form.name}
        onChangeText={(text) => setField('name', text)}
      />
      <Reveal visible={showFindOnline} style={styles.findOnlineBlock}>
        <TouchableOpacity
          style={[styles.autoFillBtn, styles.findOnlineBtn, { borderColor: colors.primary, backgroundColor: colors.card }]}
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
        <SearchAllowanceNote refreshKey={searchesChanged} style={styles.findOnlineNote} />
      </Reveal>

      <Text style={styles.label}>Allow Substitutions?</Text>
      <Switch
        trackColor={{ false: colors.border, true: colors.primary }}
        thumbColor={colors.switchThumb}
        ios_backgroundColor={colors.border}
        onValueChange={(value) => setField('substitutions', value)}
        value={form.substitutions}
        style={styles.switch}
        accessibilityLabel="Allow substitutions"
        testID="substitutions-switch"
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
        style={[styles.input, styles.inputWithCounter]}
        placeholder="Size, color, or specific details"
        placeholderTextColor={colors.textDim}
        maxLength={maxDescription}
        autoCapitalize="sentences"
        value={form.description}
        onChangeText={(text) => setField('description', text)}
        multiline
      />
      <Text
        style={[
          styles.charCount,
          { color: form.description.length >= maxDescription ? colors.danger : colors.textDim },
        ]}
        accessibilityLabel={`${form.description.length} of ${maxDescription} characters used`}
      >
        {form.description.length.toLocaleString()} / {maxDescription.toLocaleString()}
      </Text>

      <Text style={styles.label}>Priority (Optional)</Text>
      <Text style={[styles.sectionHint, { color: colors.textDim }]}>
        Let people know how much you want this.
      </Text>
      <View style={styles.chipRow} accessibilityRole="radiogroup">
        {ITEM_PRIORITIES.map((priority) => {
          const selected = form.priority === priority;
          return (
            <TouchableOpacity
              key={priority}
              style={[
                styles.chip,
                { borderColor: colors.primary },
                selected && { backgroundColor: colors.primary },
              ]}
              onPress={() => togglePriority(priority)}
              disabled={busy}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, disabled: busy }}
              accessibilityHint={selected ? 'Tap again to clear' : undefined}
              testID={`priority-${priority}`}
            >
              <FontAwesome5
                name={PRIORITY_ICONS[priority]}
                solid
                size={11}
                color={selected ? colors.onPrimary : colors.primary}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.chipText, { color: selected ? colors.onPrimary : colors.primary }]}>
                {PRIORITY_LABELS[priority]}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={styles.label}>Tags (Optional)</Text>
      <Text style={[styles.sectionHint, { color: colors.textDim }]}>
        {form.tags.length >= MAX_ITEM_TAGS
          ? `That's the most tags an item can have (${MAX_ITEM_TAGS}).`
          : 'People can filter your list by these.'}
      </Text>
      <View style={styles.chipRow}>
        {tagChoices(savedTags, form.tags).map((tag) => {
          const selected = hasTag(form.tags, tag);
          const full = !selected && form.tags.length >= MAX_ITEM_TAGS;
          return (
            <TouchableOpacity
              key={tag}
              style={[
                styles.chip,
                { borderColor: selected ? colors.primary : colors.border },
                selected && { backgroundColor: colors.primary },
                full && styles.chipDisabled,
              ]}
              onPress={() => toggleTag(tag)}
              disabled={busy || full}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, disabled: busy || full }}
              testID={`tag-${tag}`}
            >
              {selected && (
                <FontAwesome5 name="check" size={10} color={colors.onPrimary} style={{ marginRight: 5 }} />
              )}
              <Text style={[styles.chipText, { color: selected ? colors.onPrimary : colors.text }]}>{tag}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <View style={styles.customTagRow}>
        <TextInput
          style={[styles.input, styles.customTagInput]}
          placeholder="Add your own tag"
          placeholderTextColor={colors.textDim}
          maxLength={MAX_TAG_LENGTH}
          autoCapitalize="words"
          returnKeyType="done"
          value={customTag}
          onChangeText={setCustomTag}
          onSubmitEditing={addCustomTag}
          editable={!busy}
          testID="custom-tag-input"
        />
        <TouchableOpacity
          style={[styles.customTagBtn, { borderColor: colors.primary }, !cleanTag(customTag) && styles.chipDisabled]}
          onPress={addCustomTag}
          disabled={busy || !cleanTag(customTag)}
          accessibilityRole="button"
          accessibilityLabel="Add tag"
          testID="custom-tag-add"
        >
          <FontAwesome5 name="plus" size={12} color={colors.primary} />
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.btn} onPress={handleSave} disabled={busy}>
        {submitting ? (
          <View style={styles.btnLoadingRow}>
            <ActivityIndicator color={colors.onPrimary} />
            {uploadProgress && <Text style={styles.btnLoadingText}>{uploadProgress}</Text>}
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
    priority: initial.priority,
  };
  const changed: Partial<GiftItem> = {};
  (Object.keys(before) as (keyof typeof before)[]).forEach((key) => {
    if (values[key] !== before[key]) {
      (changed as Record<string, unknown>)[key] = values[key];
    }
  });
  if (values.imageUris !== undefined && !sameList(values.imageUris, initial.imageUris)) {
    changed.imageUris = values.imageUris;
  }
  if (values.tags !== undefined && !sameList(values.tags, initial.tags)) {
    changed.tags = values.tags;
  }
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
  inputWithCounter: { marginBottom: 4 },
  charCount: { fontSize: 12, textAlign: 'right', marginBottom: 20 },
  sectionHint: { fontSize: 12, marginBottom: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 7,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
  },
  chipText: { fontSize: 13, fontWeight: '600' },
  chipDisabled: { opacity: 0.4 },
  customTagRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 20 },
  customTagInput: { flex: 1, marginBottom: 0, paddingVertical: 10 },
  customTagBtn: {
    width: 44, height: 44, borderRadius: 8, borderWidth: 1,
    justifyContent: 'center', alignItems: 'center', backgroundColor: colors.card,
  },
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
  photoCarousel: { borderRadius: 8, overflow: 'hidden', marginBottom: 4 },
  photoActions: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', padding: 8,
  },
  photoChip: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 6,
    // A dark scrim, not the faint white one, so the white text stays readable
    // on light photos.
    borderRadius: 14, backgroundColor: colors.overlay,
  },
  photoChipText: { color: colors.onPrimary, fontSize: 12, fontWeight: '700' },
  photoFooter: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12,
  },
  photoCount: { fontSize: 13 },
  addPhotoBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  addPhotoText: { fontSize: 13, fontWeight: '600' },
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
  // Reveal clips its content, so the button can't use autoFillBtn's negative
  // top margin (its top edge was cut off); the space below goes after the
  // searches-left line instead of between it and the button.
  findOnlineBlock: { paddingBottom: 20 },
  findOnlineBtn: { marginTop: 0, marginBottom: 0 },
  findOnlineNote: { textAlign: 'center' },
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
