import http from 'node:http';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server/index';

interface MockResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
  json: () => any;
}

async function callApp(
  method: string,
  url: string,
  payload?: unknown
): Promise<MockResponse> {
  const app = createApp();
  const rawBody = payload !== undefined ? Buffer.from(JSON.stringify(payload), 'utf8') : undefined;

  return await new Promise<MockResponse>((resolve, reject) => {
    const stream = new PassThrough();
    const req = new http.IncomingMessage(stream as any);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost',
      ...(rawBody !== undefined
        ? {
            'content-type': 'application/json',
            'content-length': String(rawBody.byteLength),
          }
        : {}),
    };

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: any, ...args: any[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return origWrite(chunk, ...args);
    }) as typeof res.write;

    res.end = ((chunk?: any, ...args: any[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      const headers: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(res.getHeaders())) {
        if (v !== undefined) headers[k.toLowerCase()] = v as string | string[];
      }
      resolve({
        status: res.statusCode,
        headers,
        body,
        json: () => JSON.parse(body.toString('utf8')),
      });
      return origEnd(chunk, ...args);
    }) as typeof res.end;

    app(req, res);

    if (rawBody !== undefined) {
      req.push(rawBody);
    }
    req.push(null);
    stream.on('error', reject);
  });
}

describe('Express API Endpoints', () => {
  it('GET /api/health returns ok', async () => {
    const res = await callApp('GET', '/api/health');
    expect(res.status).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('POST /api/analyze -> POST /api/generate -> POST /api/download-zip works end-to-end', async () => {
    const html = `
      <html><head><title>Portal</title></head><body>
        <form>
          <input id="user" name="username" type="text" placeholder="Username" />
          <input id="pass" name="password" type="password" placeholder="Password" />
          <button type="submit">Login</button>
        </form>
      </body></html>`;

    const analyzeRes = await callApp('POST', '/api/analyze', {
      url: 'https://portal.local/login',
      mode: 'html',
      htmlSnapshot: html,
    });
    expect(analyzeRes.status).toBe(200);
    const { pages } = analyzeRes.json();
    expect(pages.length).toBe(1);
    expect(pages[0].elements.length).toBe(3);

    const featureText = `Feature: Login
  Scenario: User logs in
    Given user opens login page
    When user enters "admin" in username
    And user enters "Pass@123" in password
    And user clicks Login button`;

    const genRes = await callApp('POST', '/api/generate', {
      pages,
      featureText,
      target: 'uft-vbscript',
      securityMode: 'aes-encrypted',
      appUrl: 'https://portal.local/login',
    });
    expect(genRes.status).toBe(200);
    const genData = genRes.json();
    expect(genData.files.length).toBeGreaterThan(5);
    expect(genData.summary.sensitiveFieldsCount).toBe(1);

    const zipRes = await callApp('POST', '/api/download-zip', {
      files: genData.files,
      archiveName: 'uft-suite',
    });
    expect(zipRes.status).toBe(200);
    expect(String(zipRes.headers['content-type'])).toContain('application/zip');
    expect(zipRes.body.byteLength).toBeGreaterThan(500);
  });

  it('POST /api/convert converts Playwright TS snippet into Selenium Java', async () => {
    const res = await callApp('POST', '/api/convert', {
      sourceCode: `
        import { Page } from '@playwright/test';
        export class SearchPage {
          readonly searchInputXpath = "//input[@data-testid='search-box']";
          readonly searchBtnXpath = "//button[normalize-space(.)='Search']";
        }
      `,
      sourceTool: 'auto',
      targetTool: 'selenium-java',
      securityMode: 'env-vars',
    });
    expect(res.status).toBe(200);
    const data = res.json();
    expect(data.detectedSource).toBe('playwright-ts');
    expect(data.result.files.some((f: { path: string }) => f.path === 'src/main/java/pages/SearchPage.java')).toBe(true);
  });

  it('GET /api/excel-template & POST /api/excel-to-feature convert Excel to feature', async () => {
    const tplRes = await callApp('GET', '/api/excel-template');
    expect(tplRes.status).toBe(200);
    expect(tplRes.body.byteLength).toBeGreaterThan(1000);

    const convRes = await callApp('POST', '/api/excel-to-feature', {
      fileBase64: tplRes.body.toString('base64'),
      fileName: 'template.xlsx',
      pages: [],
    });
    expect(convRes.status).toBe(200);
    const convData = convRes.json();
    expect(convData.featureText).toContain('Scenario Outline:');
    expect(convData.summary.testDataRowsCount).toBe(2);
  });

  it('POST /api/recorder/build builds pages and feature from recorded steps', async () => {
    const res = await callApp('POST', '/api/recorder/build', {
      featureTitle: 'Recorded Checkout',
      steps: [
        {
          id: '1',
          timestamp: new Date().toISOString(),
          action: 'navigate',
          pageUrl: 'https://shop.local/cart',
          pageTitle: 'Cart',
          pageName: 'CartPage',
          isSensitive: false,
          gherkinLine: 'Given user navigates to "https://shop.local/cart"',
        },
        {
          id: '2',
          timestamp: new Date().toISOString(),
          action: 'click',
          pageUrl: 'https://shop.local/cart',
          pageTitle: 'Cart',
          pageName: 'CartPage',
          isSensitive: false,
          gherkinLine: 'When user clicks on Checkout',
          element: {
            id: 'CartPage_checkoutButton',
            name: 'checkoutButton',
            displayName: 'Checkout',
            tagName: 'button',
            category: 'button',
            primaryXpath: "//button[normalize-space(.)='Checkout']",
            xpathScore: 88,
            isUnique: true,
            isSensitive: false,
            alternatives: [],
            pageName: 'CartPage',
            pageUrl: 'https://shop.local/cart',
          },
        },
      ],
    });
    expect(res.status).toBe(200);
    const data = res.json();
    expect(data.pages.length).toBe(1);
    expect(data.generatedFeatureText).toContain('Feature: Recorded Checkout');
  });

  it('POST /api/highlight validates inputs & blocks unsafe URLs and POST /api/highlight/close succeeds', async () => {
    const missingRes = await callApp('POST', '/api/highlight', { url: 'https://example.com' });
    expect(missingRes.status).toBe(400);

    const ssrfRes = await callApp('POST', '/api/highlight', {
      url: 'file:///C:/Windows/win.ini',
      xpath: '//body',
    });
    expect(ssrfRes.status).toBe(400);

    const closeRes = await callApp('POST', '/api/highlight/close', {});
    expect(closeRes.status).toBe(200);
    expect(closeRes.json().closed).toBe(true);
  });
});
