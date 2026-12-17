/**
 * "Other shops" in the item sheet (behind `compare-prices`): the same item
 * at other shops, cheapest first, each with the shop's icon so people can
 * see where a link goes before tapping it. Searching costs credit, so it
 * only runs when someone asks, and the results are shared for a day.
 */
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeContext';
import { cheaperOffer, ItemOffers, OffersService } from '../../services/OffersService';
import { getRetailerDisplayName } from '../../constants/retailers';
import { formatMoney } from '../../utils/price';
import { openItemLink } from '../../utils/url';
import { posthog } from '../../config/posthog';
import { RetailerIcon } from '../common/RetailerIcon';

interface Props {
  itemId: string;
  /** The price to compare with (tracked, else the owner's). */
  price: number | null;
  saved: ItemOffers | null;
  isOwner: boolean;
  shopIcons: boolean;
  onFound: (itemId: string, offers: ItemOffers) => void;
}

export function OtherShops({ itemId, price, saved, isOwner, shopIcons, onFound }: Props) {
  const { colors } = useAppTheme();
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
      setError('Could not search other shops. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const offers = saved?.offers ?? [];
  const cheapest = cheaperOffer(offers, price);

  return (
    <View style={styles.wrap} testID="other-shops">
      <Text style={[styles.heading, { color: colors.text }]}>Other shops</Text>
      {saved?.searchedAt && offers.length === 0 && !loading && (
        <Text style={[styles.muted, { color: colors.textDim }]}>We didn't find this item at other shops.</Text>
      )}
      {offers.map((offer) => {
        const saving = price && offer.price !== null && offer === cheapest ? price - offer.price : null;
        return (
          <TouchableOpacity
            key={offer.url}
            style={[styles.row, { borderColor: colors.border }]}
            onPress={() => {
              posthog?.capture('item_offer_opened', { is_owner: isOwner, domain: offer.domain, cheaper: offer === cheapest });
              openItemLink(offer.url, { toolbarColor: colors.card });
            }}
            accessibilityRole="link"
            accessibilityLabel={`Open on ${getRetailerDisplayName(offer.domain)}`}
            testID={`offer-${offer.domain}`}
          >
            <RetailerIcon domain={offer.domain} size={20} fallbackColor={colors.textDim} enabled={shopIcons} />
            <Text style={[styles.shop, { color: colors.text }]} numberOfLines={1}>{getRetailerDisplayName(offer.domain)}</Text>
            {saving ? (
              <Text style={[styles.saving, { color: colors.successText, backgroundColor: colors.successBg }]}>Save {formatMoney(saving)}</Text>
            ) : null}
            <Text style={[styles.price, { color: offer.price !== null ? colors.text : colors.textDim }]}>
              {offer.price !== null ? formatMoney(offer.price, offer.currency) : 'Check price'}
            </Text>
          </TouchableOpacity>
        );
      })}
      {offers.length > 0 && (
        <Text style={[styles.muted, { color: colors.textDim }]}>Prices can change. Check it's the same item before buying.</Text>
      )}
      {!saved?.searchedAt && (
        <TouchableOpacity
          style={[styles.search, { borderColor: colors.primary }]}
          onPress={search}
          disabled={loading}
          accessibilityRole="button"
          testID="find-offers"
        >
          {loading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <>
              <FontAwesome5 name="search-dollar" size={14} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={[styles.searchText, { color: colors.primary }]}>Compare prices</Text>
            </>
          )}
        </TouchableOpacity>
      )}
      {limited && <Text style={[styles.muted, { color: colors.textDim }]}>You've used today's searches. Try again tomorrow.</Text>}
      {error && <Text style={[styles.muted, { color: colors.dangerText }]}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', marginBottom: 12 },
  heading: { fontSize: 15, fontWeight: '700', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10, gap: 10 },
  shop: { flex: 1, fontSize: 15, fontWeight: '500' },
  saving: { fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  price: { fontSize: 15, fontWeight: '600' },
  muted: { fontSize: 12, marginTop: 8 },
  search: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderRadius: 10, paddingVertical: 10 },
  searchText: { fontWeight: '600', fontSize: 15 },
});
