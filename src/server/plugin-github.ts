/**
 * Resolve extension packages from public GitHub Releases.
 *
 * A GitHub link points to a repository or release. The server reads the
 * latest (or tagged) release through the GitHub API, picks its ZIP asset and
 * downloads it with strict size and host limits. Extension source metadata is
 * stored separately by the plugin runtime so update checks can compare the
 * same release again without installing it.
 */

import { config } from "./config";

export type GithubPluginLink = {
  owner: string;
  repoName: string;
  repo: string;
  tag: string | null;
  asset: string | null;
  normalized: string;
};

export type GithubPluginRelease = {
  repo: string;
  tag: string;
  name: string;
  htmlUrl: string;
  assetName: string;
  /** SHA-256 digest published by the GitHub API for the selected asset, if present. */
  assetDigest: string | null;
  downloadUrl: string;
  versionHint: string | null;
  link: string;
};

/** Normalize a GitHub asset digest to the sha256:<hex> form, or ignore invalid values. */
export function normalizeGithubAssetDigest(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^sha256:[0-9a-f]{64}$/.test(raw) ? raw : null;
}

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const TAG_PATTERN = /^[A-Za-z0-9._+-]{1,100}$/;
const ASSET_PATTERN = /^[A-Za-z0-9._+-]{1,120}\.zip$/i;
const DOWNLOAD_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);
const VERSION_PATTERN = /^v?(\d+\.\d+\.\d+)$/;

type GithubFetchDeps = {
  fetchImpl?: typeof fetch;
  apiBase?: string;
};

function githubError(message: string): never {
  throw new Error(message);
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

function resolveApiBase(override?: string): { base: string; loopbackHttp: boolean } {
  const raw = String(override ?? process.env.TEC_PLUGIN_GITHUB_API ?? "https://api.github.com").trim().replace(/\/+$/, "");
  if (!raw) return { base: "https://api.github.com", loopbackHttp: false };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    githubError("Die GitHub-API-Adresse ist ungültig.");
  }
  if (url.username || url.password || url.search || url.hash)
    githubError("Die GitHub-API-Adresse darf keine Zugangsdaten oder Parameter enthalten.");
  const loopbackHttp = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (url.protocol !== "https:" && !loopbackHttp)
    githubError("Die GitHub-API-Adresse muss https:// verwenden.");
  return { base: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, loopbackHttp };
}

function assertDownloadUrl(value: string, loopbackHttp: boolean): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    githubError("Das GitHub-Release enthält eine ungültige Download-Adresse.");
  }
  if (url.username || url.password) githubError("Die Download-Adresse darf keine Zugangsdaten enthalten.");
  if (url.protocol === "https:" && DOWNLOAD_HOSTS.has(url.hostname.toLowerCase())) return url.toString();
  if (loopbackHttp && url.protocol === "http:" && isLoopbackHost(url.hostname)) return url.toString();
  githubError("Das GitHub-Release verweist auf eine nicht erlaubte Download-Adresse.");
}

function cleanZipName(value: string, label: string): string {
  const text = String(value ?? "").trim();
  if (!ASSET_PATTERN.test(text)) githubError(`${label} muss ein ZIP-Dateiname sein (maximal 120 Zeichen).`);
  return text;
}

/** Parse a GitHub repository or release URL into its owner, repository, optional tag and asset. */
export function parseGithubPluginLink(input: string): GithubPluginLink {
  const raw = String(input ?? "").trim();
  if (!raw) githubError("Bitte einen GitHub-Link angeben.");
  if (raw.length > 500) githubError("Der GitHub-Link ist zu lang (maximal 500 Zeichen).");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    githubError("Der GitHub-Link ist ungültig.");
  }
  if (url.protocol !== "https:") githubError("Der GitHub-Link muss mit https:// beginnen.");
  if (url.username || url.password) githubError("Der GitHub-Link darf keine Zugangsdaten enthalten.");
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") githubError("Der Link muss auf github.com zeigen.");
  if (url.port) githubError("Der GitHub-Link darf keinen Port enthalten.");
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        githubError("Der GitHub-Link enthält einen ungültigen Pfad.");
      }
    });
  if (segments.length < 2) githubError("Der GitHub-Link muss auf ein Repository zeigen (https://github.com/OWNER/REPO).");
  const owner = segments[0];
  const repoName = segments[1].replace(/\.git$/i, "");
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repoName) || repoName === "." || repoName === "..")
    githubError("Der GitHub-Link enthält keinen gültigen Repository-Namen.");
  const repo = `${owner}/${repoName}`;
  const rest = segments.slice(2);
  let tag: string | null = null;
  let asset: string | null = null;
  let suffix = "";
  if (rest.length === 0) {
    // repository root
  } else if (rest.length === 1 && rest[0] === "releases") {
    suffix = "/releases";
  } else if (rest.length === 2 && rest[0] === "releases" && rest[1] === "latest") {
    suffix = "/releases/latest";
  } else if (rest.length === 3 && rest[0] === "releases" && rest[1] === "tag") {
    tag = rest[2];
    if (!TAG_PATTERN.test(tag)) githubError("Der Release-Tag im GitHub-Link ist ungültig.");
    suffix = `/releases/tag/${encodeURIComponent(tag)}`;
  } else if (rest.length === 4 && rest[0] === "releases" && rest[1] === "download") {
    tag = rest[2];
    if (!TAG_PATTERN.test(tag)) githubError("Der Release-Tag im GitHub-Link ist ungültig.");
    asset = cleanZipName(rest[3], "Der Release-Download");
    suffix = `/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
  } else {
    githubError("Der GitHub-Link muss ein Repository oder ein Release zeigen.");
  }
  return {
    owner,
    repoName,
    repo,
    tag,
    asset,
    normalized: `https://github.com/${repo}${suffix}`,
  };
}

function versionHintFrom(tag: string, assetName: string): string | null {
  const fromTag = tag.match(VERSION_PATTERN);
  if (fromTag) return fromTag[1];
  const fromAsset = assetName.match(/[-_]v?(\d+\.\d+\.\d+)\.zip$/i);
  if (fromAsset) return fromAsset[1];
  return null;
}

function selectAsset(link: GithubPluginLink, repoName: string, assets: any[]): any {
  const candidates = assets
    .filter((asset) => asset && typeof asset.name === "string" && typeof asset.browser_download_url === "string")
    .filter((asset) => /\.zip$/i.test(asset.name));
  if (link.asset) {
    const exact = candidates.find((asset) => asset.name === link.asset);
    if (!exact) githubError(`Das Release enthält die Datei "${link.asset}" nicht.`);
    return exact;
  }
  const zips = candidates.filter((asset) => !/(?:sha256|checksums?|\.sig|\.asc)/i.test(asset.name));
  if (!zips.length) githubError("Das GitHub-Release enthält keine ZIP-Datei.");
  if (zips.length === 1) return zips[0];
  const prefix = repoName.startsWith("tecstation-plugin-") ? repoName.slice("tecstation-plugin-".length) : repoName;
  const preferred = zips.filter((asset) => asset.name === `${prefix}.zip` || asset.name.startsWith(`${prefix}-`));
  if (preferred.length === 1) return preferred[0];
  githubError(
    `Das GitHub-Release enthält mehrere ZIP-Dateien (${zips.map((asset) => asset.name).join(", ")}). Bitte den direkten Release-Download-Link angeben.`,
  );
}

/** Look up the release and choose the ZIP asset without downloading it yet. */
export async function resolveGithubRelease(input: string, deps: GithubFetchDeps = {}): Promise<GithubPluginRelease> {
  const link = parseGithubPluginLink(input);
  const { base: apiBase, loopbackHttp } = resolveApiBase(deps.apiBase);
  const fetchImpl = deps.fetchImpl || fetch;
  const apiUrl = link.tag
    ? `${apiBase}/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repoName)}/releases/tags/${encodeURIComponent(link.tag)}`
    : `${apiBase}/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.repoName)}/releases/latest`;
  const headers = new Headers({
    accept: "application/vnd.github+json",
    "user-agent": "TEC-Station",
    "x-github-api-version": "2022-11-28",
  });
  const token = config.githubToken;
  if (token) headers.set("authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetchImpl(apiUrl, {
      headers,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error: any) {
    githubError(`GitHub ist nicht erreichbar: ${String(error?.message || error)}`);
  }
  if (response.status === 404) {
    githubError(
      link.tag
        ? `GitHub-Release ${link.tag} wurde in ${link.repo} nicht gefunden.`
        : `GitHub-Repository ${link.repo} oder ein veröffentlichtes Release wurde nicht gefunden.`,
    );
  }
  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining === "0" || response.status === 429)
      githubError("GitHub begrenzt die Abfragen (Rate-Limit). Bitte später erneut versuchen.");
    githubError(`GitHub hat den Zugriff auf ${link.repo} verweigert (HTTP ${response.status}).`);
  }
  if (!response.ok) githubError(`GitHub-Release konnte nicht geladen werden (HTTP ${response.status}).`);
  let payload: any;
  try {
    payload = await response.json();
  } catch {
    githubError("GitHub hat keine gültige Release-Antwort geliefert.");
  }
  if (!payload || typeof payload !== "object" || typeof payload.tag_name !== "string" || !payload.tag_name.trim())
    githubError("GitHub hat kein gültiges Release geliefert.");
  if (payload.draft || payload.prerelease) githubError("Das GitHub-Release ist ein Entwurf oder eine Vorabversion.");
  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  const asset = selectAsset(link, link.repoName, assets);
  const downloadUrl = assertDownloadUrl(String(asset.browser_download_url), loopbackHttp);
  const tag = payload.tag_name.trim().slice(0, 100);
  return {
    repo: link.repo,
    tag,
    name: String(payload.name || tag).slice(0, 200),
    htmlUrl: `https://github.com/${link.repo}/releases/tag/${encodeURIComponent(tag)}`,
    assetName: asset.name,
    assetDigest: normalizeGithubAssetDigest(asset.digest),
    downloadUrl,
    versionHint: versionHintFrom(tag, asset.name),
    link: link.normalized,
  };
}

/** Download the selected release asset into memory with a hard size limit. */
export async function downloadGithubReleaseAsset(
  release: GithubPluginRelease,
  deps: GithubFetchDeps = {},
): Promise<{ bytes: Uint8Array; sha256: string; release: GithubPluginRelease }> {
  const { base: apiBase, loopbackHttp } = resolveApiBase(deps.apiBase);
  const fetchImpl = deps.fetchImpl || fetch;
  const headers = new Headers({ accept: "application/octet-stream", "user-agent": "TEC-Station" });
  const token = config.githubToken;
  if (token) headers.set("authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetchImpl(assertDownloadUrl(release.downloadUrl, loopbackHttp), {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error: any) {
    githubError(`GitHub-Download fehlgeschlagen: ${String(error?.message || error)}`);
  }
  if (!response.ok) githubError(`GitHub-Download fehlgeschlagen (HTTP ${response.status}).`);
  if (response.url) assertDownloadUrl(response.url, loopbackHttp);
  else if (release.downloadUrl.startsWith(apiBase)) assertDownloadUrl(release.downloadUrl, loopbackHttp);
  const declared = Number(response.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > config.pluginMaxBytes)
    githubError(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      total += value.length;
      if (total > config.pluginMaxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* stream already closed */
        }
        githubError(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
      }
      chunks.push(value);
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer());
    total = buffer.length;
    if (total > config.pluginMaxBytes)
      githubError(`Die Datei ist zu groß (maximal ${Math.round(config.pluginMaxBytes / 1024 / 1024)} MB).`);
    chunks.push(buffer);
  }
  if (total <= 0) githubError("Die heruntergeladene Datei ist leer.");
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
  const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (release.assetDigest && release.assetDigest !== `sha256:${digest}`)
    githubError("Die SHA-256-Prüfsumme des Release-Pakets stimmt nicht mit der Angabe von GitHub überein.");
  return { bytes, sha256: digest, release };
}
