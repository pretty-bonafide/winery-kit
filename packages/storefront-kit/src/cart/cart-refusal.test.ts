import { describe, expect, it } from 'vitest';
import { cartRefusalOf } from './cart-refusal';

// Bodies as the platform sends them: those marked live were answered by the
// live API (paco, 2026-12-01); the rest follow `POST /carts/current/items`'s 400
// schema in the public v1 OpenAPI spec.
function badRequest(message: string, data: unknown) {
  return { defined: true, code: 'BAD_REQUEST', status: 400, message, data };
}

describe('cartRefusalOf', () => {
  it('reads configuration_refused with its group refusal (live body)', () => {
    const body = badRequest('Finish choosing for Group 1.', {
      reason: 'configuration_refused',
      refusal: { reason: 'group_unsatisfied', groupId: 'g1', groupName: 'Group 1' },
    });
    expect(cartRefusalOf(400, body)).toEqual({
      reason: 'configuration_refused',
      refusal: { reason: 'group_unsatisfied', groupId: 'g1', groupName: 'Group 1' },
    });
  });

  it.each([
    [
      'gift_card_amount_not_offered',
      "That amount is not one of this gift card's available values.",
    ],
    [
      'gift_card_requires_gift_line',
      'A gift card is sold through the gift-card flow, which records who each card is for.',
    ],
    [
      'idempotency_key_reused',
      'That gift card could not be added. Refresh the page and try again.',
    ],
  ])('reads %s (live body)', (reason, message) => {
    expect(cartRefusalOf(400, badRequest(message, { reason }))).toEqual({ reason });
  });

  it('reads quantity_fixed on a gift card PATCH (live body)', () => {
    const body = badRequest(
      'Gift cards are added one at a time — add another card for a second recipient.',
      {
        reason: 'quantity_fixed',
        lineKind: 'gift_card',
      },
    );
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'quantity_fixed' });
  });

  it('reads configuration_required (live body)', () => {
    const body = badRequest("Choose this item's options before adding it to your cart.", {
      reason: 'configuration_required',
    });
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'configuration_required' });
  });

  it('reads gift_card_not_found (live body)', () => {
    const body = badRequest('That gift card is no longer available.', {
      reason: 'gift_card_not_found',
    });
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'gift_card_not_found' });
  });

  it('reads price_changed with the price the line would be charged (live body)', () => {
    const body = badRequest('The price of this item has changed.', {
      reason: 'price_changed',
      unitPriceCents: 13500,
    });
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'price_changed', unitPriceCents: 13500 });
  });

  it('reads invalid_input with each issue (live body)', () => {
    const body = badRequest('Input validation failed', {
      reason: 'invalid_input',
      issues: [
        { message: 'Invalid email address', path: ['recipientEmail'], code: 'invalid_format' },
        { message: 'Too small', path: ['idempotencyKey'] },
        { path: ['nope'] },
      ],
    });
    expect(cartRefusalOf(400, body)).toEqual({
      reason: 'invalid_input',
      issues: [
        { message: 'Invalid email address', path: ['recipientEmail'] },
        { message: 'Too small', path: ['idempotencyKey'] },
      ],
    });
  });

  it.each([
    [
      {
        reason: 'candidate_withdrawn',
        groupId: 'g',
        groupName: 'G',
        candidateVariationId: 'c',
        candidateName: 'C',
      },
    ],
    [
      {
        reason: 'candidate_out_of_stock',
        groupId: 'g',
        groupName: 'G',
        candidateVariationId: 'c',
        candidateName: 'C',
      },
    ],
    [{ reason: 'modifier_group_unsatisfied', groupId: 'g', groupName: 'G' }],
    [{ reason: 'stale_configuration', groupId: null, groupName: null }],
    [{ reason: 'modifier_not_offered', modifierId: 'm' }],
  ])('reads the configuration refusal %o', (refusal) => {
    const body = badRequest('Refused', { reason: 'configuration_refused', refusal });
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'configuration_refused', refusal });
  });

  it('keeps configuration_refused when its refusal detail cannot be read', () => {
    const body = badRequest('Refused', {
      reason: 'configuration_refused',
      refusal: { reason: 'new' },
    });
    expect(cartRefusalOf(400, body)).toEqual({ reason: 'configuration_refused', refusal: null });
  });

  it.each([
    'gift_card_amount_not_offered',
    'gift_card_requires_gift_line',
    'idempotency_key_reused',
    'quantity_fixed',
    'component_line_fixed',
    'invalid_request',
  ])('reads %s', (reason) => {
    expect(cartRefusalOf(400, badRequest('No', { reason, lineKind: 'gift_card' }))).toEqual({
      reason,
    });
  });

  it.each([
    'not_offered',
    'on_premise_only',
    'reservation',
    'ticket',
  ])('reads not_offered with cause %s', (cause) => {
    expect(cartRefusalOf(400, badRequest('No', { reason: 'not_offered', cause }))).toEqual({
      reason: 'not_offered',
      cause,
    });
  });

  it('reads out_of_stock and insufficient_stock with what is available', () => {
    expect(
      cartRefusalOf(
        400,
        badRequest('No', { reason: 'insufficient_stock', stock: { available: 2 } }),
      ),
    ).toEqual({ reason: 'insufficient_stock', available: 2 });
    expect(cartRefusalOf(400, badRequest('No', { reason: 'out_of_stock' }))).toEqual({
      reason: 'out_of_stock',
      available: null,
    });
  });

  it('reads exceeds_limit with its quantity limit', () => {
    const body = badRequest('No', {
      reason: 'exceeds_limit',
      quantityLimit: { limit: 6, redeemed: 6, available: 0, basis: 'per_customer' },
    });
    expect(cartRefusalOf(400, body)).toEqual({
      reason: 'exceeds_limit',
      quantityLimit: { limit: 6, redeemed: 6, available: 0 },
    });
  });

  it('names a reason it does not know unrecognized, never a known one', () => {
    expect(cartRefusalOf(400, badRequest('Something new', { reason: 'brand_new' }))).toEqual({
      reason: 'unrecognized',
      platformReason: 'brand_new',
    });
    expect(cartRefusalOf(400, { message: 'No data' })).toEqual({
      reason: 'unrecognized',
      platformReason: null,
    });
  });

  it('reads a 403 as restricted and a 409 as cart_locked', () => {
    const forbidden = {
      defined: true,
      code: 'FORBIDDEN',
      status: 403,
      message: 'No',
      data: { reason: 'restricted' },
    };
    expect(cartRefusalOf(403, forbidden)).toEqual({ reason: 'restricted' });
    expect(cartRefusalOf(409, { code: 'CONFLICT' })).toEqual({ reason: 'cart_locked' });
  });

  it('is no refusal for a 401 or a 404', () => {
    expect(cartRefusalOf(401, { message: 'Invalid cart token' })).toBeUndefined();
    expect(cartRefusalOf(404, null)).toBeUndefined();
  });
});
