export type VaultUrlError = "INVALID_URL" | "URL_CREDENTIALS";

export type VaultUrlValidation = {
  url: string | null;
  error?: VaultUrlError;
};

function parseHttpUrl(value: unknown): URL | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function withoutCredentials(url: URL): string {
  url.username = "";
  url.password = "";
  return url.toString();
}

export function validateVaultUrl(value: unknown): VaultUrlValidation {
  const raw = String(value ?? "").trim();
  if (!raw) return { url: null };
  const url = parseHttpUrl(raw);
  if (!url) return { url: null, error: "INVALID_URL" };
  if (url.username || url.password) return { url: null, error: "URL_CREDENTIALS" };
  return { url: url.toString() };
}

export function sanitizeVaultUrl(value: unknown): string | null {
  const url = parseHttpUrl(value);
  return url ? withoutCredentials(url) : null;
}

export function stripUrlCredentials(value: unknown): string | null {
  const url = parseHttpUrl(value);
  if (!url || (!url.username && !url.password)) return null;
  return withoutCredentials(url);
}
