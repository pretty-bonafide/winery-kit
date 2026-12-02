// A 0.7.x site that holds its own session keeps its cart requests cookieless
// by passing `customerContextApi` to `CartRuntime` (the runtime cannot see a
// panel's props). A page whose panel gets a site `session` while the cart sends
// the store's cookies is missing that prop: say so, once per page load.
let cartSendsCookies = false;
let panelHasSiteSession = false;
let warned = false;

function warnIfMixed() {
  if (warned || !cartSendsCookies || !panelHasSiteSession) return;
  warned = true;
  console.warn(
    '[storefront] A purchase panel was given a site `session`, but CartRuntime has no `customerContextApi`, so cart requests carry the store’s sign-in cookies. A 0.7.x site that holds its own session must pass `customerContextApi` to CartRuntime to keep 0.7.2’s cookieless cart.',
  );
}

export function noteCartSendsCookies(): void {
  cartSendsCookies = true;
  warnIfMixed();
}

export function notePanelHasSiteSession(): void {
  panelHasSiteSession = true;
  warnIfMixed();
}

/** Tests only: a fresh page. */
export function resetLegacySessionWarningForTests(): void {
  cartSendsCookies = false;
  panelHasSiteSession = false;
  warned = false;
}
