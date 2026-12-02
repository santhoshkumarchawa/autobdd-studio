import path from 'node:path';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
]);

/**
 * Validates target URLs to allow only HTTP/HTTPS and prevent local file/metadata SSRF.
 */
export function validateTargetUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked protocol "${parsed.protocol}". Only http:// and https:// URLs are allowed.`);
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    throw new Error(`Access to cloud metadata host "${host}" is blocked for security.`);
  }

  return parsed;
}

/**
 * Prevents ZIP Slip / path traversal when creating downloadable archives.
 */
export function sanitizeArchivePath(rawPath: string): string {
  const normalized = path.posix.normalize(rawPath.replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../')) {
    throw new Error(`Unsafe file path rejected: "${rawPath}"`);
  }
  return normalized;
}
