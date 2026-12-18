import { supabase } from '../api/supabase';

/**
 * OrderTrackingService (#204, #221, #46)
 * --------------------------------------
 * Order tracking from email (migration 030, behind `email-tracking`). Each
 * person can turn on a private forwarding address; order and shipping emails
 * sent there are read on the server (the inbound-email function), which keeps
 * only the order details and marks clearly matching gifts Bought, then
 * Delivered. Anything unsure waits here for the person to confirm. The list
 * owner never sees any of it. Not available to under-13 accounts.
 */

/** Where forwarding addresses live; matches ORDER_EMAIL_DOMAIN on the server. */
export const ORDER_EMAIL_DOMAIN = 'gifttrack.app';

/**
 * Pasted into Gmail's search box to make a filter that forwards order and
 * shipping emails, as the setup screen suggests.
 */
export const GMAIL_ORDER_FILTER =
  'subject:("order confirmation" OR "your order" OR "order #" OR shipped OR "has shipped" OR "out for delivery" OR delivered OR "on its way")';

export type OrderStatus = 'ordered' | 'shipped' | 'out_for_delivery' | 'delivered' | 'cancelled';
export type ItemMatch = 'linked' | 'suggested' | 'none' | 'dismissed';

export interface TrackingStatus {
  token: string;
  address: string;
  /** Gmail's code to confirm the forwarding address, for 3 days after it came. */
  gmailCode: string | null;
  /** Gmail's link to confirm the forwarding address (newer emails may have only this), for 3 days. */
  gmailLink: string | null;
  lastEmailAt: string | null;
  ordersLast30Days: number;
}

/** A gift an ordered item is (or may be) for. Always one of the caller's own claims. */
export interface OrderGift {
  itemId: string;
  name: string;
  listId: string;
  listTitle: string;
  ownerId: string;
  /** The list owner's first name, "Sam". */
  forName: string;
  stage: 'reserved' | 'bought' | 'delivered';
}

export interface OrderItem {
  id: string;
  name: string;
  price: number | null;
  quantity: number;
  match: ItemMatch;
  gift: OrderGift | null;
}

export interface TrackedOrder {
  id: string;
  retailer: string;
  orderNumber: string | null;
  status: OrderStatus;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** "YYYY-MM-DD" */
  orderedOn: string | null;
  expectedOn: string | null;
  deliveredAt: string | null;
  updatedAt: string;
  items: OrderItem[];
}

/** A gift the caller could link an ordered item to. */
export interface PickableGift {
  itemId: string;
  name: string;
  price: number | null;
  listTitle: string;
  forName: string;
}

export interface Deliveries {
  orders: TrackedOrder[];
  gifts: PickableGift[];
}

/** The order behind one of the caller's gifts, for the item sheet. */
export interface GiftOrder {
  retailer: string;
  orderNumber: string | null;
  status: OrderStatus;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  expectedOn: string | null;
  deliveredAt: string | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

export function forwardingAddress(token: string): string {
  return `orders-${token}@${ORDER_EMAIL_DOMAIN}`;
}

export function mapStatus(row: any): TrackingStatus | null {
  if (!row?.token) return null;
  return {
    token: row.token,
    address: forwardingAddress(row.token),
    gmailCode: row.gmail_code ?? null,
    gmailLink: row.gmail_link ?? null,
    lastEmailAt: row.last_email_at ?? null,
    ordersLast30Days: Number(row.orders_30_days ?? 0),
  };
}

function mapGift(g: any): OrderGift | null {
  if (!g) return null;
  return {
    itemId: g.item_id,
    name: g.name ?? '',
    listId: g.list_id,
    listTitle: g.list_title ?? '',
    ownerId: g.owner_id,
    forName: g.for_name ?? '',
    stage: g.stage ?? 'reserved',
  };
}

export function mapDeliveries(row: any): Deliveries {
  return {
    orders: (row?.orders ?? []).map((o: any): TrackedOrder => ({
      id: o.id,
      retailer: o.retailer,
      orderNumber: o.order_number ?? null,
      status: o.status,
      carrier: o.carrier ?? null,
      trackingNumber: o.tracking_number ?? null,
      trackingUrl: o.tracking_url ?? null,
      orderedOn: o.ordered_on ?? null,
      expectedOn: o.expected_on ?? null,
      deliveredAt: o.delivered_at ?? null,
      updatedAt: o.updated_at,
      items: (o.items ?? []).map((i: any): OrderItem => ({
        id: i.id,
        name: i.name,
        price: num(i.price),
        quantity: Number(i.quantity ?? 1),
        match: i.match,
        gift: mapGift(i.gift),
      })),
    })),
    gifts: (row?.gifts ?? []).map((g: any): PickableGift => ({
      itemId: g.item_id,
      name: g.name ?? '',
      price: num(g.price),
      listTitle: g.list_title ?? '',
      forName: g.for_name ?? '',
    })),
  };
}

export function mapGiftOrder(row: any): GiftOrder | null {
  if (!row?.retailer) return null;
  return {
    retailer: row.retailer,
    orderNumber: row.order_number ?? null,
    status: row.status,
    carrier: row.carrier ?? null,
    trackingNumber: row.tracking_number ?? null,
    trackingUrl: row.tracking_url ?? null,
    expectedOn: row.expected_on ?? null,
    deliveredAt: row.delivered_at ?? null,
  };
}

// Presenting ---------------------------------------------------------------------

/** True while an order still has somewhere to go. */
export const isOnTheWay = (o: Pick<TrackedOrder, 'status'>) =>
  o.status === 'ordered' || o.status === 'shipped' || o.status === 'out_for_delivery';

/** An order with an item waiting for the person to say whether it's a gift. */
export const needsALook = (o: TrackedOrder) => o.items.some(i => i.match === 'suggested');

/** The gifts on an order: items linked to one of the person's gifts. */
export const giftItems = (o: TrackedOrder) => o.items.filter(i => i.match === 'linked' && i.gift);

const STATUS_LABEL: Record<OrderStatus, string> = {
  ordered: 'Ordered',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
export const statusLabel = (s: OrderStatus) => STATUS_LABEL[s] ?? 'Ordered';

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** "Today", "Tomorrow", or "Thu, Dec 19". */
export function dayLabel(day: string, today = new Date()): string {
  const date = parseDay(day);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.round((date.getTime() - start.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** The line about when it arrives: "Arrives Thu, Dec 19", "Delivered Dec 15". */
export function arrivalLine(o: Pick<TrackedOrder, 'status' | 'expectedOn' | 'deliveredAt'>, today = new Date()): string | null {
  if (o.status === 'delivered') {
    if (!o.deliveredAt) return 'Delivered';
    const d = new Date(o.deliveredAt);
    return `Delivered ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }
  if (o.status === 'cancelled') return 'Cancelled';
  if (!o.expectedOn) return null;
  const label = dayLabel(o.expectedOn, today);
  return label === 'Today' || label === 'Tomorrow' ? `Arrives ${label.toLowerCase()}` : `Arrives ${label}`;
}

/** Which of the three steps (Ordered/Shipped, Out for delivery, Delivered) it's on, 0-2. */
export function trackingStep(status: OrderStatus): number {
  if (status === 'delivered') return 2;
  if (status === 'out_for_delivery') return 1;
  return 0;
}

// Calls -----------------------------------------------------------------------------

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const OrderTrackingService = {
  async status(): Promise<TrackingStatus | null> {
    return mapStatus(await rpc('order_tracking_status'));
  },

  /** Turns it on (or keeps it on) and returns the address. */
  async enable(): Promise<string> {
    return forwardingAddress(await rpc<string>('enable_order_tracking'));
  },

  /** Turns it off and deletes the address and every order found through it. */
  async disable(): Promise<void> {
    await rpc('disable_order_tracking');
  },

  async deliveries(): Promise<Deliveries> {
    return mapDeliveries(await rpc('my_deliveries'));
  },

  /** "Yes, mark bought" / "Pick a gift": links the item and moves the gift along. */
  async link(orderItemId: string, itemId: string): Promise<void> {
    await rpc('link_order_item', { p_order_item_id: orderItemId, p_item_id: itemId });
  },

  /** "Not a gift". */
  async dismiss(orderItemId: string): Promise<void> {
    await rpc('dismiss_order_item', { p_order_item_id: orderItemId });
  },

  async removeOrder(orderId: string): Promise<void> {
    await rpc('delete_tracked_order', { p_order_id: orderId });
  },

  async forGift(itemId: string): Promise<GiftOrder | null> {
    return mapGiftOrder(await rpc('order_for_gift', { p_item_id: itemId }));
  },
};
