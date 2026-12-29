/** GitHub Releases update check. Uses plain fetch; no extra dependencies. */

export const GITHUB_REPO = "SmiLeXio/pantala";
export const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  /** GitHub's asset digest, e.g. "sha256:abc...". May be empty on older uploads. */
  digest: string | null;
}

export interface ReleaseInfo {
  /** Version without a leading "v", e.g. "0.1.3". */
  version: string;
  tag: string;
  name: string;
  url: string;
  publishedAt: string | null;
  notes: string;
  assets: ReleaseAsset[];
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export interface UpdateCheckResult {
  current: string;
  latest: ReleaseInfo;
  hasUpdate: boolean;
}

function parseVersion(raw: string): { core: number[]; pre: string } {
  const cleaned = raw.trim().replace(/^v/i, "");
  const dash = cleaned.indexOf("-");
  const coreText = dash >= 0 ? cleaned.slice(0, dash) : cleaned;
  const pre = dash >= 0 ? cleaned.slice(dash + 1) : "";
  const core = coreText.split(".").map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  while (core.length < 3) core.push(0);
  return { core: core.slice(0, 3), pre };
}

/** Returns > 0 if a is newer than b, < 0 if older, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] - pb.core[i];
  }
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  return pa.pre.localeCompare(pb.pre);
}

export async function checkForUpdates(
  currentVersion: string,
  signal?: AbortSignal,
): Promise<UpdateCheckResult> {
  let response: Response;
  try {
    response = await fetch(LATEST_RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("无法连接 GitHub，请检查网络后重试");
  }
  if (response.status === 404) {
    throw new Error("仓库还没有发布正式版本");
  }
  if (!response.ok) {
    const limited =
      response.status === 403 || response.headers.get("x-ratelimit-remaining") === "0";
    throw new Error(
      limited ? "GitHub API 访问受限，请稍后重试" : `GitHub 返回错误（HTTP ${response.status}）`,
    );
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error("GitHub 返回了无法解析的数据");
  }
  const data = (raw ?? {}) as Record<string, unknown>;
  const tag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
  if (!tag) throw new Error("发布信息中缺少版本号");
  const assets: ReleaseAsset[] = Array.isArray(data.assets)
    ? data.assets.flatMap((item): ReleaseAsset[] => {
        if (!item || typeof item !== "object") return [];
        const asset = item as Record<string, unknown>;
        const name = typeof asset.name === "string" ? asset.name : "";
        const url = typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
        if (!name || !url) return [];
        const size = typeof asset.size === "number" && Number.isFinite(asset.size) ? asset.size : 0;
        const digest = typeof asset.digest === "string" && asset.digest ? asset.digest : null;
        return [{ name, url, size, digest }];
      })
    : [];
  const latest: ReleaseInfo = {
    version: tag.replace(/^v/i, ""),
    tag,
    name: typeof data.name === "string" ? data.name : "",
    url:
      typeof data.html_url === "string" && data.html_url
        ? data.html_url
        : `${RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`,
    publishedAt: typeof data.published_at === "string" ? data.published_at : null,
    notes: typeof data.body === "string" ? data.body : "",
    assets,
  };
  return {
    current: currentVersion,
    latest,
    hasUpdate: compareVersions(latest.version, currentVersion) > 0,
  };
}

/** Find the Windows NSIS x64 installer attached to a release. */
export function findWindowsInstaller(release: ReleaseInfo): ReleaseAsset | null {
  return (
    release.assets.find((asset) => /^Pantala_.+_x64-setup\.exe$/i.test(asset.name)) ?? null
  );
}

/** Extract a lowercase 64-char SHA-256 hex digest from GitHub's "sha256:<hex>" value. */
export function parseSha256(digest: string | null | undefined): string | null {
  if (!digest) return null;
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim());
  return match ? match[1].toLowerCase() : null;
}
