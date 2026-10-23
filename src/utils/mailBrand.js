// One place for what the outgoing mail calls us and who it appears to come from.
//
// RESEND_FROM should be an address on a domain verified in Resend (for example
// `noreply@pingo.app`). Resend's shared `onboarding@resend.dev` sender only delivers
// to the account owner, so it is a last-resort default, not something to ship on.
// Either way the inbox shows the display name below rather than the bare address.

const BRAND = 'Pingo';
const FALLBACK_SENDER = 'onboarding@resend.dev';

// `Pingo <address>`. A RESEND_FROM that already carries a display name is left alone.
const fromAddress = () => {
  const configured = String(process.env.RESEND_FROM || '').trim() || FALLBACK_SENDER;
  return /<[^>]+>/.test(configured) ? configured : `${BRAND} <${configured}>`;
};

module.exports = { BRAND, fromAddress };
