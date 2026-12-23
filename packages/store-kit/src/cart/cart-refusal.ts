// Functional core: reads a refused cart write's body into a typed refusal.
// The platform answers a refused cart write with
// `{ defined, code, status, message, data: { reason, ... } }` (400), a
// `data.reason: "restricted"` 403, or a 409 while a checkout holds the cart.
// The message is for the shopper and travels beside the refusal untouched; this
// module only types `data`. A reason it does not know is `unrecognized`, never
// guessed into a known one.
import type {
  CartConfigurationRefusal,
  CartInputIssue,
  CartNotOfferedCause,
  CartQuantityLimit,
  CartRefusal,
  CartTicketRefusalReason,
} from './cart-types.js';

const GIFT_CARD_REASONS = new Set([
  'gift_card_not_found',
  'gift_card_amount_not_offered',
  'gift_card_requires_gift_line',
  'idempotency_key_reused',
]);

const TICKET_REASONS = new Set<string>([
  'ticket_sales_not_open',
  'ticket_sales_closed',
  'ticket_sold_out',
  'ticket_not_listed',
  'ticket_not_enough_seats',
] satisfies CartTicketRefusalReason[]);

const NOT_OFFERED_CAUSES = new Set<string>([
  'not_offered',
  'on_premise_only',
  'reservation',
  'ticket',
]);

/** The typed refusal a refused cart write (400/403/409) carries, or undefined
 * for any other status (a 401 or 404 is not a refusal of the write itself). */
export function cartRefusalOf(status: number, body: unknown): CartRefusal | undefined {
  if (status === 409) return { reason: 'cart_locked' };
  if (status !== 400 && status !== 403) return undefined;

  const data = dataOf(body);
  const reason = stringOf(data, 'reason');
  if (status === 403)
    return reason === 'restricted' || reason === null
      ? { reason: 'restricted' }
      : { reason: 'unrecognized', platformReason: reason };

  switch (reason) {
    case 'configuration_required':
    case 'quantity_fixed':
    case 'component_line_fixed':
    case 'invalid_request':
      return { reason };
    case 'configuration_refused':
      return { reason, refusal: configurationRefusalOf(data?.refusal) };
    case 'price_changed':
      return { reason, unitPriceCents: integerOf(data, 'unitPriceCents') };
    case 'not_offered': {
      const cause = stringOf(data, 'cause');
      return {
        reason,
        cause:
          cause !== null && NOT_OFFERED_CAUSES.has(cause) ? (cause as CartNotOfferedCause) : null,
      };
    }
    case 'out_of_stock':
    case 'insufficient_stock':
      return { reason, available: integerOf(recordOf(data?.stock), 'available') };
    case 'exceeds_limit':
      return { reason, quantityLimit: quantityLimitOf(data?.quantityLimit) };
    case 'invalid_input':
      return { reason, issues: issuesOf(data?.issues) };
    default:
      if (reason !== null && GIFT_CARD_REASONS.has(reason)) {
        return {
          reason: reason as
            | 'gift_card_not_found'
            | 'gift_card_amount_not_offered'
            | 'gift_card_requires_gift_line'
            | 'idempotency_key_reused',
        };
      }
      if (reason !== null && TICKET_REASONS.has(reason)) {
        return {
          reason: reason as CartTicketRefusalReason,
          itemIds: Array.isArray(data?.itemIds)
            ? data.itemIds.filter((id): id is string => typeof id === 'string')
            : [],
        };
      }
      return { reason: 'unrecognized', platformReason: reason };
  }
}

function configurationRefusalOf(value: unknown): CartConfigurationRefusal | null {
  const refusal = recordOf(value);
  const reason = stringOf(refusal, 'reason');
  const groupId = stringOf(refusal, 'groupId');
  const groupName = stringOf(refusal, 'groupName');
  switch (reason) {
    case 'group_unsatisfied':
    case 'modifier_group_unsatisfied':
      return groupId !== null && groupName !== null ? { reason, groupId, groupName } : null;
    case 'candidate_withdrawn':
    case 'candidate_out_of_stock': {
      const candidateVariationId = stringOf(refusal, 'candidateVariationId');
      const candidateName = stringOf(refusal, 'candidateName');
      if (groupId === null || groupName === null) return null;
      if (candidateVariationId === null || candidateName === null) return null;
      return { reason, groupId, groupName, candidateVariationId, candidateName };
    }
    case 'stale_configuration':
      return { reason, groupId, groupName };
    case 'modifier_not_offered': {
      const modifierId = stringOf(refusal, 'modifierId');
      return modifierId === null ? null : { reason, modifierId };
    }
    default:
      return null;
  }
}

function quantityLimitOf(value: unknown): CartQuantityLimit | null {
  const record = recordOf(value);
  const limit = integerOf(record, 'limit');
  const redeemed = integerOf(record, 'redeemed');
  const available = integerOf(record, 'available');
  if (limit === null || redeemed === null || available === null) return null;
  return { limit, redeemed, available };
}

function issuesOf(value: unknown): CartInputIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const issue = recordOf(item);
    const message = stringOf(issue, 'message');
    if (message === null) return [];
    const path = Array.isArray(issue?.path)
      ? issue.path.filter(
          (part): part is string | number => typeof part === 'string' || typeof part === 'number',
        )
      : [];
    return [{ message, path }];
  });
}

/** `data` of the platform's error body, at the top level or under `error`. */
function dataOf(body: unknown): Record<string, unknown> | null {
  const record = recordOf(body);
  return recordOf(record?.data) ?? recordOf(recordOf(record?.error)?.data);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringOf(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' ? value : null;
}

function integerOf(record: Record<string, unknown> | null, key: string): number | null {
  const value = record?.[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}
