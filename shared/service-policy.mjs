// Public service information shared by the browser and the OAuth handler.
export const POLICY_VERSION = "2026-12-18.2";
// Update when a recipient, transfer country, data item, purpose or retention term changes.
export const AI_TRANSFER_VERSION = "2026-12-18.2";
// Public contact supplied by the operator; keep policy and support in sync.
export const SERVICE_CONTACT = {
  operator: "운영자",
  email: "sukkiha14@gmail.com",
};
export function assertServiceContact(contact = SERVICE_CONTACT) {
  if (!contact.operator?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email || ""))
    throw new Error("Set the actual public operator and support email in shared/service-policy.mjs before the production release.");
}
export const SERVICE_PATHS = new Set(["/start", "/terms", "/privacy", "/support", "/auth/error", "/account/deleted"]);
