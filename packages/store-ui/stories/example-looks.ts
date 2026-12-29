// Example styling for the stories: one `classes` map plus a stylesheet whose
// colors and type come from CSS variables, so the same classes render two
// looks. These are prototyping presets for the stories, not a theme the
// package ships: store-ui ships no CSS, and a site writes its own classes.
import type { PurchasePanelClasses } from '../src/index.js';

export const EXAMPLE_LOOKS = ['cellar', 'noir'] as const;
export type ExampleLook = (typeof EXAMPLE_LOOKS)[number];

export const exampleClasses: PurchasePanelClasses = {
  root: 'sx-panel',
  band: 'sx-band',
  priceBlock: 'sx-price-block',
  priceRow: 'sx-price-row',
  priceAmount: 'sx-price',
  priceUnit: 'sx-muted',
  priceCaption: 'sx-eyebrow',
  priceLabel: 'sx-eyebrow',
  retailPrice: 'sx-struck',
  savingsNote: 'sx-note',
  retailBeside: 'sx-muted',
  promotionLine: 'sx-promotion',
  priceFailed: 'sx-note',
  priceRetry: 'sx-retry',
  memberBadge: 'sx-eyebrow sx-accent',
  cartNote: 'sx-note sx-cart-note',
  cartNoteIcon: 'sx-icon',
  controls: 'sx-controls',
  stepper: 'sx-stepper',
  stepperButton: 'sx-stepper-button',
  stepperValue: 'sx-stepper-value',
  stepperDivider: 'sx-stepper-divider',
  buttonPrimary: 'sx-button',
  buttonOutline: 'sx-button sx-button--outline',
  formats: 'sx-formats',
  formatsLabel: 'sx-eyebrow',
  formatCard: 'sx-format',
  formatCardSelected: 'sx-format sx-format--selected',
  formatName: 'sx-format-name',
  formatVolume: 'sx-muted',
  formatPrice: 'sx-format-price',
  formatRetail: 'sx-struck',
  unavailablePrice: 'sx-price sx-muted',
  unavailableNote: 'sx-note',
  entitlementRow: 'sx-row',
  entitlementLabel: 'sx-eyebrow',
  entitlementValue: 'sx-eyebrow sx-accent',
  membersOnlyNote: 'sx-note',
  clubUpsellRow: 'sx-row',
  clubUpsellLabel: 'sx-eyebrow sx-accent',
  clubUpsellPrice: 'sx-accent',
  clubUpsellNote: 'sx-note',
  clubUpsellCta: 'sx-link',
  scarcityRow: 'sx-row',
  scarcityStatus: 'sx-eyebrow sx-accent',
  scarcityCap: 'sx-eyebrow',
  scarcityNote: 'sx-note',
  buttonRequest: 'sx-button',
};

export const EXAMPLE_STYLES = `
.sx-look-cellar {
  --sx-surface: #fbf8f3; --sx-band: #ffffff; --sx-ink: #2b2420; --sx-muted: #7a6e66;
  --sx-line: #e4dbd0; --sx-accent: #7b2d26; --sx-on-accent: #ffffff;
  --sx-display: Georgia, 'Times New Roman', serif; --sx-body: system-ui, sans-serif; --sx-radius: 6px;
}
.sx-look-noir {
  --sx-surface: #111111; --sx-band: #1b1b1b; --sx-ink: #f2f2f2; --sx-muted: #9a9a9a;
  --sx-line: #333333; --sx-accent: #d8b46a; --sx-on-accent: #111111;
  --sx-display: ui-monospace, Menlo, monospace; --sx-body: ui-monospace, Menlo, monospace; --sx-radius: 0;
}
.sx-stage { background: var(--sx-surface); color: var(--sx-ink); font-family: var(--sx-body); padding: 24px; max-width: 720px; }
.sx-panel { display: grid; gap: 12px; }
.sx-panel[data-hydrated='false'] { opacity: 0.7; }
.sx-band { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: center;
  background: var(--sx-band); border: 1px solid var(--sx-line); border-radius: var(--sx-radius); padding: 16px 20px; }
.sx-price-block { display: grid; gap: 4px; min-width: 200px; flex: 1; }
.sx-price-row, .sx-row { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.sx-price { font-family: var(--sx-display); font-size: 28px; }
.sx-struck { text-decoration: line-through; color: var(--sx-muted); }
.sx-muted { color: var(--sx-muted); }
.sx-accent { color: var(--sx-accent); }
.sx-eyebrow { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; margin: 0; }
.sx-note { font-size: 14px; color: var(--sx-muted); margin: 0; }
.sx-promotion { font-size: 14px; color: var(--sx-accent); margin: 0; }
.sx-retry { font: inherit; color: var(--sx-ink); background: none; border: 0; padding: 0; text-decoration: underline; cursor: pointer; }
.sx-cart-note { display: flex; gap: 6px; align-items: center; color: var(--sx-ink); }
.sx-icon { color: var(--sx-accent); }
.sx-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.sx-button { font: inherit; font-size: 13px; letter-spacing: 0.08em; padding: 12px 20px; cursor: pointer;
  border: 1px solid var(--sx-accent); background: var(--sx-accent); color: var(--sx-on-accent);
  border-radius: var(--sx-radius); text-decoration: none; display: inline-block; }
.sx-button:disabled { opacity: 0.45; cursor: not-allowed; }
.sx-button--outline { background: transparent; color: var(--sx-accent); }
.sx-link { color: var(--sx-accent); font-size: 13px; }
.sx-stepper { display: inline-flex; align-items: center; border: 1px solid var(--sx-line); border-radius: var(--sx-radius); }
.sx-stepper-button { font: inherit; background: none; border: 0; color: inherit; padding: 10px 14px; cursor: pointer; }
.sx-stepper-button:disabled { opacity: 0.35; cursor: not-allowed; }
.sx-stepper-value { min-width: 28px; text-align: center; }
.sx-stepper-divider { width: 1px; align-self: stretch; background: var(--sx-line); }
.sx-formats { display: flex; gap: 8px; flex-wrap: wrap; align-items: stretch; }
.sx-formats > .sx-eyebrow { flex-basis: 100%; }
.sx-format { font: inherit; display: grid; gap: 2px; text-align: left; padding: 10px 14px; cursor: pointer;
  background: var(--sx-band); color: inherit; border: 1px solid var(--sx-line); border-radius: var(--sx-radius); }
.sx-format--selected { border-color: var(--sx-accent); box-shadow: inset 0 0 0 1px var(--sx-accent); }
.sx-format-name { font-family: var(--sx-display); }
.sx-format-price { font-size: 13px; }
.sx-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 24px 16px; padding: 0; margin: 0; list-style: none; }
.sx-card { display: grid; gap: 8px; align-content: start; }
.sx-card-art { aspect-ratio: 1; background: var(--sx-line); border: 1px solid var(--sx-line); border-radius: var(--sx-radius); }
.sx-card-name { font-family: var(--sx-display); font-size: 16px; margin: 0; }
.sx-card-price { display: flex; flex-wrap: wrap; gap: 2px 8px; align-content: start; align-items: baseline; min-height: 64px; font-size: 14px; }
.sx-card-price .sx-eyebrow { flex-basis: 100%; }
.sx-card-amount { font-family: var(--sx-display); font-size: 18px; }
.sx-list-message { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 14px; margin: 0 0 20px; }
.sx-cart-status { margin-top: 20px; font-size: 12px; color: var(--sx-muted); display: flex; gap: 12px; align-items: center; }
.sx-cart-status button { font: inherit; font-size: 12px; cursor: pointer; }
`;
