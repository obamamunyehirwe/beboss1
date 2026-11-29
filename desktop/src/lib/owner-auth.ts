export type DesktopOwnerCredentials = { username: string; phone: string };

export function normalizeOwnerPhoneE164(value: string): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  const local = digits.length === 9 ? digits
    : digits.startsWith("250") && digits.length === 12 ? digits.slice(3)
    : digits.startsWith("0") && digits.length === 10 ? digits.slice(1)
    : "";
  if (!/^7\d{8}$/.test(local)) {
    throw new Error("Enter the Rwanda mobile number registered to the BeBoss shop.");
  }
  return "+250" + local;
}

export function normalizeDesktopOwnerCredentials(username: string, phone: string): DesktopOwnerCredentials {
  const normalizedUsername = String(username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,80}$/.test(normalizedUsername)) {
    throw new Error("Enter the registered shop-owner username (2–80 letters, numbers, dots, underscores or hyphens).");
  }
  return { username: normalizedUsername, phone: normalizeOwnerPhoneE164(phone) };
}

export function normalizeDesktopOwnerPassword(value: string): string {
  const password = String(value ?? "").trim();
  if (password.length < 6 || password.length > 128) {
    throw new Error("Use the shop-owner password with at least 6 characters.");
  }
  return password;
}
