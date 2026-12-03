import { describe, expect, it } from 'vitest';
import { checkoutAttributionOf } from './checkout-attribution';

describe('checkoutAttributionOf', () => {
  it("maps a stored touch to the checkout's attribution", () => {
    expect(
      checkoutAttributionOf({
        utm: {
          source: 'newsletter',
          medium: 'email',
          campaign: 'spring',
          term: 'rose',
          content: 'a',
        },
        referrerDomain: 'mail.google.com',
        clickId: 'google',
        landingPath: '/wines/rose',
      }),
    ).toEqual({
      utmSource: 'newsletter',
      utmMedium: 'email',
      utmCampaign: 'spring',
      utmTerm: 'rose',
      utmContent: 'a',
      referrerDomain: 'mail.google.com',
      landingPage: '/wines/rose',
    });
  });

  it('sends only what is known, and never a click ID it does not store', () => {
    const attribution = checkoutAttributionOf({
      utm: null,
      referrerDomain: 'google.com',
      clickId: 'google',
    });
    expect(attribution).toEqual({ referrerDomain: 'google.com' });
    for (const field of ['gclid', 'fbclid', 'msclkid', 'ttclid', 'referrerUrl', 'shortCodeId']) {
      expect(attribution).not.toHaveProperty(field);
    }
  });

  it("records a direct visitor's landing page", () => {
    expect(checkoutAttributionOf({ utm: null, referrerDomain: null, landingPath: '/' })).toEqual({
      landingPage: '/',
    });
  });

  it('is null with no touch', () => {
    expect(checkoutAttributionOf({ utm: null, referrerDomain: null })).toBeNull();
    expect(checkoutAttributionOf({ utm: {}, referrerDomain: null })).toBeNull();
  });
});
