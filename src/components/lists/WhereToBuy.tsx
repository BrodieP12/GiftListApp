/**
 * "See where it's sold" in the item sheet (behind `compare-prices`): a row
 * that opens a sheet listing every shop selling the item, the one on the
 * list first, then other shops cheapest first, each with its icon so people
 * can see where a link goes before they tap it.
 *
 * Searching other shops costs credit, so it only runs when someone opens the
 * sheet and the item hasn't been searched today; results are shared by
 * everyone on the list for a day (see OffersService).
 */
import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeContext';
import { cheaperOffer, ItemOffers, OffersService } from '../../services/OffersService';
import { getRetailerDisplayName } from '../../constants/retailers';
import { formatMoney } from '../../utils/price';
import { linkDomain, openItemLink } from '../../utils/url';
import { posthog } from '../../config/posthog';
import { RetailerIcon } from '../common/RetailerIcon';
import { SearchAllowanceNote } from '../common/SearchAllowanceNote';

interface Props {
  itemId: string;
  itemName: string;
  /** The item's own link, shown first. */
  url: string;
  /** The price now (tracked, else the owner's), to compare with. */
  price: number | null;
  saved: ItemOffers | null;
  isOwner: boolean;
  shopIcons: boolean;
  onFound: (itemId: string, offers: ItemOffers) => void;
}

/** "3 shops · from $169.99" once searched, else a prompt. */
export function whereToBuySummary(saved: ItemOffers | null, price: number | null): string {
  if (!saved?.searchedAt) return 'Compare prices at other shops';
  const priced = saved.offers.map((o) => o.price).filter((p): p is number => p !== null);
  const shops = saved.offers.length + 1;
  const lowest = Math.min(...priced, ...(price ? [price] : []));
  const count = shops === 1 ? '1 shop' : `${shops} shops`;
  return Number.isFinite(lowest) ? `${count} · from ${formatMoney(lowest)}` : count;
}

export function WhereToBuyRow(props: Props) {
  const { itemId, saved, price, isOwner, onFound } = props;
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);

  const search = async () => {
    setLoading(true);
    setError(null);
    try {
      const found = await OffersService.findOffers(itemId);
      setLimited(Boolean(found.limited));
      onFound(itemId, found);
      posthog?.capture('item_offers_searched', { is_owner: isOwner, found: found.offers.length, limited: Boolean(found.limited) });
    } catch {
      setError('Could not look at other shops. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const openSheet = () => {
    setOpen(true);
    posthog?.capture('where_to_buy_opened', { is_owner: isOwner, searched: Boolean(saved?.searchedAt) });
    if (!saved?.searchedAt && !loading) search();
  };

  return (
    <>
      <TouchableOpacity
        style={[styles.row, { borderColor: colors.border }]}
        onPress={openSheet}
        accessibilityRole="button"
        testID="where-to-buy"
      >
        <FontAwesome5 name="store" size={14} color={colors.primary} style={styles.rowIcon} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>See where it's sold</Text>
          <Text style={[styles.rowSub, { color: colors.textDim }]}>{whereToBuySummary(saved, price)}</Text>
        </View>
        <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
      </TouchableOpacity>
      <WhereToBuySheet
        {...props}
        visible={open}
        loading={loading}
        error={error}
        limited={limited}
        onRetry={search}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

interface SheetProps extends Props {
  visible: boolean;
  loading: boolean;
  error: string | null;
  limited: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export function WhereToBuySheet({
  itemName, url, price, saved, isOwner, shopIcons, visible, loading, error, limited, onRetry, onClose,
}: SheetProps) {
  const { colors } = useAppTheme();
  const ownDomain = linkDomain(url);
  const offers = saved?.offers ?? [];
  const cheapest = cheaperOffer(offers, price);

  const open = (link: string, domain: string | null, own: boolean) => {
    posthog?.capture(own ? 'item_link_opened' : 'item_offer_opened', {
      source: 'where_to_buy', is_owner: isOwner, domain, ...(own ? {} : { cheaper: cheapest?.url === link }),
    });
    openItemLink(link, { toolbarColor: colors.card });
  };

  const shopRow = (key: string, domain: string | null, link: string, rowPrice: string, note: string | null, saving: number | null, own: boolean) => (
    <TouchableOpacity
      key={key}
      style={[styles.shop, { borderColor: colors.border }]}
      onPress={() => open(link, domain, own)}
      accessibilityRole="link"
      accessibilityLabel={`Open on ${domain ? getRetailerDisplayName(domain) : 'the shop'}, ${rowPrice}`}
      testID={own ? 'shop-own' : `shop-${domain}`}
    >
      <RetailerIcon domain={domain} size={24} fallbackColor={colors.textDim} enabled={shopIcons} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.shopName, { color: colors.text }]} numberOfLines={1}>
          {domain ? getRetailerDisplayName(domain) : 'Shop'}
        </Text>
        {note && <Text style={[styles.shopNote, { color: colors.textDim }]}>{note}</Text>}
      </View>
      {saving ? (
        <Text style={[styles.saving, { color: colors.successText, backgroundColor: colors.successBg }]}>Save {formatMoney(saving)}</Text>
      ) : null}
      <Text style={[styles.shopPrice, { color: rowPrice === 'Check price' ? colors.textDim : colors.text }]}>{rowPrice}</Text>
      <FontAwesome5 name="external-link-alt" size={11} color={colors.textDim} style={{ marginLeft: 8 }} />
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.card }]} testID="where-to-buy-sheet">
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.text }]}>Where it's sold</Text>
            <Text style={[styles.itemName, { color: colors.textDim }]} numberOfLines={1}>{itemName}</Text>
          </View>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
            <FontAwesome5 name="times" size={18} color={colors.textDim} />
          </TouchableOpacity>
        </View>
        <ScrollView>
          {shopRow('own', ownDomain, url, price ? formatMoney(price) : 'Check price', 'The link on the list', null, true)}
          {offers.map((offer) =>
            shopRow(
              offer.url,
              offer.domain,
              offer.url,
              offer.price !== null ? formatMoney(offer.price, offer.currency) : 'Check price',
              null,
              offer === cheapest && price && offer.price !== null ? price - offer.price : null,
              false
            )
          )}
          {loading && (
            <View style={styles.status}>
              <ActivityIndicator color={colors.primary} />
              <Text style={[styles.muted, { color: colors.textDim, marginTop: 8 }]}>Looking at other shops…</Text>
            </View>
          )}
          {!loading && saved?.searchedAt && offers.length === 0 && (
            <Text style={[styles.muted, { color: colors.textDim }]}>We didn't find this item at other shops.</Text>
          )}
          {!loading && (
            <SearchAllowanceNote
              refreshKey={`${limited}${saved?.searchedAt ?? ''}`}
              style={styles.muted}
              fallback={limited ? "You've used today's online searches." : undefined}
            />
          )}
          {!loading && error && (
            <TouchableOpacity onPress={onRetry} accessibilityRole="button" testID="where-to-buy-retry">
              <Text style={[styles.muted, { color: colors.dangerText }]}>{error} Tap to retry.</Text>
            </TouchableOpacity>
          )}
          {offers.length > 0 && (
            <Text style={[styles.muted, { color: colors.textDim }]}>Prices can change. Check it's the same item before buying.</Text>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  rowIcon: { marginRight: 12, width: 18, textAlign: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowSub: { fontSize: 12, marginTop: 2 },
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32, maxHeight: '75%' },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 },
  title: { fontSize: 18, fontWeight: '700' },
  itemName: { fontSize: 13, marginTop: 2 },
  shop: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  shopName: { fontSize: 16, fontWeight: '600' },
  shopNote: { fontSize: 12, marginTop: 1 },
  shopPrice: { fontSize: 16, fontWeight: '600' },
  saving: { fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  status: { alignItems: 'center', paddingVertical: 20 },
  muted: { fontSize: 12, marginTop: 10 },
});
