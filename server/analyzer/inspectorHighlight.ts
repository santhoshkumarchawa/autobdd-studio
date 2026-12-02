import { Browser, BrowserContext, chromium, Page } from 'playwright-core';
import { AuthConfig } from '../../shared/types.js';
import { validateTargetUrl } from '../security/urlGuard.js';
import { getActiveRecordingPage } from '../recorder/liveRecorder.js';
import {
  buildAuthHeaders,
  findLocalBrowserExecutable,
  getCapturedSsoState,
  performFormLogin,
} from './domFetcher.js';

export interface HighlightRequest {
  url: string;
  xpath: string;
  elementName?: string;
  htmlSnapshot?: string;
  auth?: AuthConfig;
  recordingId?: string;
}

export interface HighlightResult {
  found: boolean;
  matches: number;
  tagName?: string;
  message: string;
  inspectorOpen: boolean;
}

interface InspectorSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  loadedUrl?: string;
  loadedHtmlHash?: string;
  authKey?: string;
}

let activeInspector: InspectorSession | null = null;

function hashStr(str: string): string {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return String(h);
}

async function ensureInspectorPage(req: HighlightRequest): Promise<{ page: Page; isRecordingPage: boolean }> {
  const recPage = getActiveRecordingPage(req.recordingId);
  if (recPage) {
    return { page: recPage, isRecordingPage: true };
  }

  const authKey = JSON.stringify({
    type: req.auth?.type || 'none',
    sessionId: req.auth?.sessionId || '',
  });

  if (
    activeInspector &&
    (!activeInspector.browser.isConnected() ||
      activeInspector.page.isClosed() ||
      activeInspector.authKey !== authKey)
  ) {
    await closeInspectorBrowser();
  }

  if (!activeInspector) {
    const executablePath = findLocalBrowserExecutable();
    const browser = await chromium.launch({
      headless: false,
      ...(executablePath ? { executablePath } : { channel: 'msedge' }),
      args: ['--no-sandbox'],
    });

    const ssoState =
      req.auth?.type === 'interactive-sso'
        ? getCapturedSsoState(req.auth.sessionId)
        : undefined;

    const context = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      extraHTTPHeaders: buildAuthHeaders(req.auth),
      ...(ssoState ? { storageState: ssoState.storageState } : {}),
    });

    const page = await context.newPage();
    if (req.auth?.type === 'form-login') {
      await performFormLogin(page, req.auth);
    }

    browser.on('disconnected', () => {
      activeInspector = null;
    });

    activeInspector = {
      browser,
      context,
      page,
      authKey,
    };
  }

  const { page } = activeInspector;

  if (req.htmlSnapshot) {
    const h = hashStr(req.htmlSnapshot);
    if (activeInspector.loadedHtmlHash !== h) {
      await page.setContent(req.htmlSnapshot, { waitUntil: 'domcontentloaded' });
      activeInspector.loadedHtmlHash = h;
      activeInspector.loadedUrl = undefined;
    }
  } else {
    const validated = validateTargetUrl(req.url);
    const targetStr = validated.toString();
    if (activeInspector.loadedUrl !== targetStr) {
      await page.goto(targetStr, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
      activeInspector.loadedUrl = targetStr;
      activeInspector.loadedHtmlHash = undefined;
    }
  }

  return { page, isRecordingPage: false };
}

export async function highlightElementInBrowser(req: HighlightRequest): Promise<HighlightResult> {
  if (!req.xpath || !req.xpath.trim()) {
    throw new Error('XPath expression is required to highlight an object.');
  }
  if (!req.htmlSnapshot) {
    validateTargetUrl(req.url);
  }

  const { page } = await ensureInspectorPage(req);
  await page.bringToFront().catch(() => undefined);

  const evalResult = await page.evaluate(
    ({ xpathExpr, label }) => {
      // Remove any previous highlight overlay
      document.getElementById('__autobdd-spy-box')?.remove();
      document.getElementById('__autobdd-spy-badge')?.remove();
      document.getElementById('__autobdd-spy-style')?.remove();

      let snap: XPathResult;
      try {
        snap = document.evaluate(
          xpathExpr,
          document,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null
        );
      } catch (err) {
        return {
          found: false,
          matches: 0,
          error: err instanceof Error ? err.message : 'Invalid XPath expression',
        };
      }

      const matches = snap.snapshotLength;
      if (matches === 0) {
        return { found: false, matches: 0 };
      }

      const firstNode = snap.snapshotItem(0);
      if (!firstNode || firstNode.nodeType !== Node.ELEMENT_NODE) {
        return { found: false, matches };
      }

      const el = firstNode as HTMLElement;
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });

      const rect = el.getBoundingClientRect();

      const style = document.createElement('style');
      style.id = '__autobdd-spy-style';
      style.textContent = `
        @keyframes __autobddPulse {
          0% { box-shadow: 0 0 0 0 rgba(236, 72, 153, 0.7), inset 0 0 0 2px #ec4899; }
          70% { box-shadow: 0 0 0 10px rgba(236, 72, 153, 0), inset 0 0 0 2px #ec4899; }
          100% { box-shadow: 0 0 0 0 rgba(236, 72, 153, 0), inset 0 0 0 2px #ec4899; }
        }
      `;
      document.head.appendChild(style);

      const box = document.createElement('div');
      box.id = '__autobdd-spy-box';
      box.style.cssText = [
        'position:fixed',
        'pointer-events:none',
        'z-index:2147483646',
        `left:${Math.max(0, rect.left - 4)}px`,
        `top:${Math.max(0, rect.top - 4)}px`,
        `width:${Math.max(12, rect.width + 8)}px`,
        `height:${Math.max(12, rect.height + 8)}px`,
        'border:3px solid #ec4899',
        'background:rgba(236, 72, 153, 0.14)',
        'border-radius:6px',
        'animation:__autobddPulse 1.2s ease-out 3',
      ].join(';');

      const badge = document.createElement('div');
      badge.id = '__autobdd-spy-badge';
      badge.textContent = `🎯 ${label || el.tagName.toLowerCase()} (${matches} match${matches === 1 ? '' : 'es'})`;
      badge.style.cssText = [
        'position:fixed',
        'pointer-events:none',
        'z-index:2147483647',
        `left:${Math.max(8, Math.min(window.innerWidth - 280, rect.left - 4))}px`,
        `top:${Math.max(8, rect.top - 32)}px`,
        'background:#0f172a',
        'color:#f8fafc',
        'border:1px solid #ec4899',
        'padding:4px 10px',
        'border-radius:8px',
        'font:600 12px/1.3 system-ui,sans-serif',
        'box-shadow:0 8px 20px rgba(0,0,0,0.45)',
      ].join(';');

      document.body.appendChild(box);
      document.body.appendChild(badge);

      // Keep box aligned after smooth scroll settles
      setTimeout(() => {
        const updated = el.getBoundingClientRect();
        box.style.left = `${Math.max(0, updated.left - 4)}px`;
        box.style.top = `${Math.max(0, updated.top - 4)}px`;
        badge.style.left = `${Math.max(8, Math.min(window.innerWidth - 280, updated.left - 4))}px`;
        badge.style.top = `${Math.max(8, updated.top - 32)}px`;
      }, 350);

      return {
        found: true,
        matches,
        tagName: el.tagName.toLowerCase(),
      };
    },
    { xpathExpr: req.xpath.trim(), label: req.elementName || '' }
  );

  if ('error' in evalResult && evalResult.error) {
    return {
      found: false,
      matches: 0,
      message: `Invalid XPath: ${evalResult.error}`,
      inspectorOpen: Boolean(activeInspector),
    };
  }

  return {
    found: evalResult.found,
    matches: evalResult.matches,
    tagName: evalResult.tagName,
    message: evalResult.found
      ? `Highlighted <${evalResult.tagName}> in application (${evalResult.matches} match${evalResult.matches === 1 ? '' : 'es'})`
      : `0 elements matched this XPath on the page.`,
    inspectorOpen: Boolean(activeInspector),
  };
}

export async function closeInspectorBrowser(): Promise<void> {
  if (activeInspector) {
    const browser = activeInspector.browser;
    activeInspector = null;
    await browser.close().catch(() => undefined);
  }
}
