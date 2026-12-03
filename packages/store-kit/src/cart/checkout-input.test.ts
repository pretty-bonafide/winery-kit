import { describe, expect, it } from 'vitest';
import { checkoutInputOf, checkoutSessionBodyOf } from './checkout-input';

describe('checkoutInputOf', () => {
  it('hands the whole touch, and its UTMs for older adapters', () => {
    const acquisition = {
      utm: { source: 'ig' },
      referrerDomain: 'instagram.com',
      landingPath: '/wines',
    };
    expect(checkoutInputOf(acquisition)).toEqual({ utm: { source: 'ig' }, acquisition });
  });

  it('hands a touch without UTMs with no utm key', () => {
    const acquisition = { utm: null, referrerDomain: null, landingPath: '/' };
    expect(checkoutInputOf(acquisition)).toEqual({ acquisition });
  });

  it('is undefined with nothing stored, as before', () => {
    expect(checkoutInputOf({ utm: null, referrerDomain: null })).toBeUndefined();
  });
});

describe('checkoutSessionBodyOf', () => {
  it("is the store's attribution, never a utm key", () => {
    const body = checkoutSessionBodyOf({
      utm: { source: 'ig' },
      acquisition: { utm: { source: 'ig' }, referrerDomain: 'instagram.com', landingPath: '/' },
    });
    expect(body).toEqual({
      attribution: { utmSource: 'ig', referrerDomain: 'instagram.com', landingPage: '/' },
    });
  });

  it('records UTMs handed alone, and is empty with nothing', () => {
    expect(checkoutSessionBodyOf({ utm: { medium: 'email' } })).toEqual({
      attribution: { utmMedium: 'email' },
    });
    expect(checkoutSessionBodyOf()).toEqual({});
    expect(checkoutSessionBodyOf({ utm: {} })).toEqual({});
  });
});
