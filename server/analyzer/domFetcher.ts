import crypto from 'node:crypto';
import fs from 'node:fs';
import { Browser, BrowserContext, chromium, Page } from 'playwright-core';
import { AnalyzeRequest, AnalyzedPage, AuthConfig } from '../../shared/types.js';
import { analyzeHtmlDom } from './xpathEngine.js';
import { validateTargetUrl } from '../security/urlGuard.js';

const WINDOWS_BROWSER_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

export function findLocalBrowserExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  for (const p of WINDOWS_BROWSER_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

export function getBrowserLaunchOptions(headless: boolean) {
  const executablePath = findLocalBrowserExecutable();
  return {
    headless,
    ...(executablePath
      ? { executablePath }
      : process.platform === 'win32'
        ? { channel: 'msedge' as const }
        : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  };
}

export function getCapturedSsoState(sessionId?: string) {
  pruneExpiredSessions();
  return sessionId ? capturedSsoStates.get(sessionId) : undefined;
}

// In-memory only SSO sessions (never persisted to disk; auto-purged after 15 mins)
interface ActiveSsoLogin {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  createdAt: number;
}

interface CapturedSsoState {
  storageState: Awaited<ReturnType<BrowserContext['storageState']>>;
  createdAt: number;
}

const pendingSsoLogins = new Map<string, ActiveSsoLogin>();
const capturedSsoStates = new Map<string, CapturedSsoState>();
const SESSION_TTL_MS = 15 * 60 * 1000;

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, entry] of capturedSsoStates.entries()) {
    if (now - entry.createdAt > SESSION_TTL_MS) {
      capturedSsoStates.delete(id);
    }
  }
  for (const [id, active] of pendingSsoLogins.entries()) {
    if (now - active.createdAt > SESSION_TTL_MS) {
      pendingSsoLogins.delete(id);
      void active.browser.close().catch(() => undefined);
    }
  }
}

export async function startInteractiveSsoSession(loginUrl: string): Promise<{ sessionId: string }> {
  pruneExpiredSessions();
  const validated = validateTargetUrl(loginUrl);
  const executablePath = findLocalBrowserExecutable();
  const browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    args: ['--no-sandbox'],
  });

  const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const page = await context.newPage();
  await page.goto(validated.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });

  const sessionId = crypto.randomUUID();
  pendingSsoLogins.set(sessionId, { browser, context, page, createdAt: Date.now() });
  return { sessionId };
}

export async function captureInteractiveSsoSession(
  sessionId: string
): Promise<{ sessionId: string; currentUrl: string; cookiesCount: number }> {
  pruneExpiredSessions();
  const active = pendingSsoLogins.get(sessionId);
  if (!active) {
    throw new Error('SSO browser session not found or expired. Please start login again.');
  }

  try {
    const currentUrl = active.page.url();
    const storageState = await active.context.storageState();
    capturedSsoStates.set(sessionId, { storageState, createdAt: Date.now() });
    pendingSsoLogins.delete(sessionId);
    return {
      sessionId,
      currentUrl,
      cookiesCount: storageState.cookies.length,
    };
  } finally {
    await active.browser.close().catch(() => undefined);
  }
}

export function clearInteractiveSsoSession(sessionId: string): void {
  capturedSsoStates.delete(sessionId);
  const active = pendingSsoLogins.get(sessionId);
  if (active) {
    pendingSsoLogins.delete(sessionId);
    void active.browser.close().catch(() => undefined);
  }
}

export function buildAuthHeaders(auth?: AuthConfig, customHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(customHeaders || {}) };
  if (!auth || auth.type === 'none') return headers;

  if (auth.type === 'bearer-token' && auth.bearerToken?.trim()) {
    const token = auth.bearerToken.trim().replace(/^Bearer\s+/i, '');
    headers['Authorization'] = `Bearer ${token}`;
  } else if (auth.type === 'cookie-header' && auth.cookieHeader?.trim()) {
    headers['Cookie'] = auth.cookieHeader.trim();
  } else if (auth.type === 'basic-auth' && auth.basicUsername !== undefined) {
    const encoded = Buffer.from(`${auth.basicUsername}:${auth.basicPassword || ''}`, 'utf8').toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  }

  return headers;
}

export async function performFormLogin(page: Page, auth: AuthConfig): Promise<void> {
  if (!auth.loginUrl || !auth.formUsername) return;
  const validatedLogin = validateTargetUrl(auth.loginUrl);
  await page.goto(validatedLogin.toString(), { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);

  const userSelectors = [
    'input[type="email"]',
    'input[name*="user" i]',
    'input[name*="email" i]',
    'input[id*="user" i]',
    'input[id*="email" i]',
    'input[type="text"]',
  ];
  for (const sel of userSelectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.fill(auth.formUsername);
      break;
    }
  }

  if (auth.formPassword) {
    const pwdLoc = page.locator('input[type="password"]').first();
    if ((await pwdLoc.count()) > 0) {
      await pwdLoc.fill(auth.formPassword);
    }
  }

  const submitLoc = page
    .locator('button[type="submit"], input[type="submit"], button:has-text("Sign in"), button:has-text("Log in"), button:has-text("Login")')
    .first();
  if ((await submitLoc.count()) > 0) {
    await Promise.all([
      page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined),
      submitLoc.click(),
    ]);
    await page.waitForTimeout(800);
  }
}

async function fetchPagesViaPlaywright(
  urls: string[],
  auth?: AuthConfig,
  customHeaders?: Record<string, string>,
  crawlLinkedPages = false,
  maxPages = 3
): Promise<Array<{ html: string; finalUrl: string }>> {
  const browser = await chromium.launch(getBrowserLaunchOptions(true));

  try {
    const ssoEntry =
      auth?.type === 'interactive-sso' && auth.sessionId
        ? capturedSsoStates.get(auth.sessionId)
        : undefined;

    if (auth?.type === 'interactive-sso' && auth.sessionId && !ssoEntry) {
      throw new Error('SSO session expired or missing. Please capture your SSO login session again.');
    }

    const headers = buildAuthHeaders(auth, customHeaders);
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      extraHTTPHeaders: headers,
      ...(ssoEntry ? { storageState: ssoEntry.storageState } : {}),
    });

    const page = await context.newPage();

    if (auth?.type === 'form-login') {
      await performFormLogin(page, auth);
    }

    const visited = new Set<string>();
    const results: Array<{ html: string; finalUrl: string }> = [];

    const visitOne = async (targetUrl: string): Promise<string[]> => {
      const validated = validateTargetUrl(targetUrl);
      const urlStr = validated.toString();
      if (visited.has(urlStr)) return [];
      visited.add(urlStr);

      await page.goto(urlStr, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => undefined);
      await page.waitForTimeout(450);

      const html = await page.content();
      const finalUrl = page.url();
      results.push({ html, finalUrl });

      const parsed = analyzeHtmlDom(html, finalUrl);
      return parsed.discoveredLinks;
    };

    let firstLinks: string[] = [];
    for (let i = 0; i < urls.length; i++) {
      const links = await visitOne(urls[i]);
      if (i === 0) firstLinks = links;
    }

    if (crawlLinkedPages && firstLinks.length > 0 && results.length < maxPages) {
      for (const nextLink of firstLinks) {
        if (results.length >= maxPages) break;
        try {
          await visitOne(nextLink);
        } catch {
          // Ignore inaccessible linked page
        }
      }
    }

    return results;
  } finally {
    await browser.close();
  }
}

async function fetchViaHttp(
  url: string,
  auth?: AuthConfig,
  customHeaders?: Record<string, string>
): Promise<{ html: string; finalUrl: string }> {
  const validated = validateTargetUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(validated.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...buildAuthHeaders(auth, customHeaders),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const html = await res.text();
    return { html, finalUrl: res.url || validated.toString() };
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzeApplicationUrl(req: AnalyzeRequest): Promise<AnalyzedPage[]> {
  const mode = req.mode || 'auto';
  const url = req.url?.trim() || 'https://example.com';

  if (mode === 'html' || (!req.url && req.htmlSnapshot)) {
    if (!req.htmlSnapshot) {
      throw new Error('HTML snapshot is required when mode is "html".');
    }
    const parsed = analyzeHtmlDom(req.htmlSnapshot, url);
    return [
      {
        url,
        title: parsed.title,
        pageName: parsed.pageName,
        fetchMethod: 'html-snapshot',
        elements: parsed.elements,
        formsCount: parsed.formsCount,
        linksCount: parsed.linksCount,
        discoveredLinks: parsed.discoveredLinks,
        analyzedAt: new Date().toISOString(),
        warnings: parsed.warnings,
      },
    ];
  }

  // Validate primary + additional URLs against SSRF/file protocol
  const targetUrls = [url, ...(req.additionalUrls || [])]
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, 8);
  targetUrls.forEach((u) => validateTargetUrl(u));

  const maxPages = Math.min(Math.max(req.maxPages ?? 3, targetUrls.length), 8);
  const requiresBrowserAuth =
    req.auth?.type === 'interactive-sso' || req.auth?.type === 'form-login';

  let rawPages: Array<{ html: string; finalUrl: string }> = [];
  let fetchMethod: AnalyzedPage['fetchMethod'] = 'playwright-live';
  const warnings: string[] = [];

  if (mode === 'playwright' || mode === 'auto' || requiresBrowserAuth) {
    try {
      rawPages = await fetchPagesViaPlaywright(
        targetUrls,
        req.auth,
        req.customHeaders,
        Boolean(req.crawlLinkedPages),
        maxPages
      );
      fetchMethod = 'playwright-live';
    } catch (pwErr) {
      if (mode === 'playwright' || requiresBrowserAuth) {
        throw new Error(
          `Playwright live DOM analysis failed: ${pwErr instanceof Error ? pwErr.message : String(pwErr)}`
        );
      }
      warnings.push(
        `Live headless browser fallback triggered (${pwErr instanceof Error ? pwErr.message : 'unavailable'}); used HTTP fetch.`
      );
      for (const targetUrl of targetUrls) {
        rawPages.push(await fetchViaHttp(targetUrl, req.auth, req.customHeaders));
      }
      fetchMethod = 'http-fetch';
    }
  } else {
    for (const targetUrl of targetUrls) {
      rawPages.push(await fetchViaHttp(targetUrl, req.auth, req.customHeaders));
    }
    fetchMethod = 'http-fetch';
  }

  const pages: AnalyzedPage[] = [];
  for (const item of rawPages) {
    const parsed = analyzeHtmlDom(item.html, item.finalUrl);
    let pageName = parsed.pageName;
    if (pages.some((p) => p.pageName === pageName)) {
      pageName = `${pageName}${pages.length + 1}`;
    }
    pages.push({
      url: item.finalUrl,
      title: parsed.title,
      pageName,
      fetchMethod,
      elements: parsed.elements.map((el) => ({ ...el, pageName })),
      formsCount: parsed.formsCount,
      linksCount: parsed.linksCount,
      discoveredLinks: parsed.discoveredLinks,
      analyzedAt: new Date().toISOString(),
      warnings: pages.length === 0 ? [...warnings, ...parsed.warnings] : parsed.warnings,
    });
  }

  return pages;
}
