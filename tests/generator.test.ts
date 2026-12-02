import crypto from 'node:crypto';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { analyzeHtmlDom, isDynamicValue } from '../server/analyzer/xpathEngine';
import { parseFeatureFile } from '../server/parser/gherkinParser';
import { extractModelFromCode } from '../server/parser/codeConverterParser';
import { createZipBuffer, generateAutomationSuite } from '../server/generators';
import { convertExcelToFeature, createSampleExcelBuffer } from '../server/parser/excelToFeature';
import {
  appendRecordedBrowserEvent,
  buildPagesAndFeatureFromRecordedSteps,
} from '../server/recorder/liveRecorder';
import { sanitizeArchivePath, validateTargetUrl } from '../server/security/urlGuard';
import { AnalyzedPage, TargetTool } from '../shared/types';

const TEST_HTML = `<!doctype html>
<html>
  <head><title>Bank Portal - Login</title></head>
  <body>
    <form id="loginForm">
      <label for="mui-983412">Username</label>
      <input id="mui-983412" name="username" type="text" data-testid="user-input" placeholder="Username" />
      <label for="pwdField">Password</label>
      <input id="pwdField" name="password" type="password" placeholder="Password" />
      <button type="submit">Sign In</button>
      <div role="alert" class="error-banner">Invalid login</div>
    </form>
  </body>
</html>`;

const TEST_FEATURE = `Feature: Portal Login
  Background:
    Given user navigates to login page

  Scenario: Valid Login
    When user enters "john.doe" into username field
    And user enters "MySecret!99" into password field
    And user clicks on Sign In button
    Then error banner should contain "Invalid login"

  Scenario Outline: Multi-User Login
    When user enters "<user>" into username field
    And user enters "<pass>" into password field
    And user clicks on Sign In button

    Examples:
      | user | pass |
      | u1   | p1   |
`;

function decryptTestEnc(encString: string, secret: string): string {
  const payload = encString.slice(4, -1);
  const [ivB64, tagB64, cipherB64] = payload.split(':');
  const key = crypto.createHash('sha256').update(secret).digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(cipherB64, 'base64')), decipher.final()]).toString('utf8');
}

describe('XPath Engine & DOM Analyzer', () => {
  it('flags dynamic IDs and prioritizes resilient unique XPaths', () => {
    expect(isDynamicValue('mui-983412')).toBe(true);
    expect(isDynamicValue(':r1a:')).toBe(true);
    expect(isDynamicValue('loginForm')).toBe(false);

    const parsed = analyzeHtmlDom(TEST_HTML, 'https://app.test.local/login');
    expect(parsed.pageName).toBe('LoginPage');
    expect(parsed.elements.length).toBeGreaterThanOrEqual(4);

    const userEl = parsed.elements.find((e) => e.name.toLowerCase().includes('username'));
    expect(userEl).toBeDefined();
    expect(userEl!.primaryXpath).toBe("//input[@data-testid='user-input']");
    expect(userEl!.isUnique).toBe(true);
    expect(userEl!.xpathScore).toBe(100);

    const pwdEl = parsed.elements.find((e) => e.category === 'password');
    expect(pwdEl).toBeDefined();
    expect(pwdEl!.isSensitive).toBe(true);
  });
});

describe('Gherkin Parser & Multi-Tool Generators', () => {
  const analyzed = analyzeHtmlDom(TEST_HTML, 'https://app.test.local/login');
  const page: AnalyzedPage = {
    url: 'https://app.test.local/login',
    title: analyzed.title,
    pageName: analyzed.pageName,
    fetchMethod: 'html-snapshot',
    elements: analyzed.elements,
    formsCount: analyzed.formsCount,
    linksCount: analyzed.linksCount,
    discoveredLinks: analyzed.discoveredLinks,
    analyzedAt: new Date().toISOString(),
    warnings: [],
  };

  it('parses feature steps and matches them to DOM elements', () => {
    const feature = parseFeatureFile(TEST_FEATURE, [page]);
    expect(feature.scenarios.length).toBe(2);
    const validScenario = feature.scenarios[0];
    expect(validScenario.steps[0].matchedElementName).toContain('username');
    expect(validScenario.steps[1].matchedElementName).toContain('password');
    expect(validScenario.steps[1].params[0].isSensitive).toBe(true);
    expect(validScenario.steps[2].action).toBe('click');
  });

  const targets: TargetTool[] = [
    'playwright-ts',
    'playwright-java',
    'playwright-python',
    'selenium-java',
    'selenium-python',
    'selenium-ts',
    'uft-vbscript',
  ];

  it.each(targets)('generates complete BDD POM + Secured TestData suite for %s', async (target) => {
    const secret = 'UnitTestSecret#123';
    const result = generateAutomationSuite({
      pages: [page],
      featureText: TEST_FEATURE,
      target,
      securityMode: 'aes-encrypted',
      appUrl: page.url,
      encryptionSecret: secret,
    });

    expect(result.files.length).toBeGreaterThanOrEqual(5);
    expect(result.summary.sensitiveFieldsCount).toBeGreaterThan(0);

    const pwdEntry = result.testDataEntries.find((e) => e.isSensitive && e.plainPreview.includes('*'));
    expect(pwdEntry).toBeDefined();
    expect(pwdEntry!.storedValue.startsWith('ENC(')).toBe(true);
    expect(decryptTestEnc(pwdEntry!.storedValue, secret)).toBe('MySecret!99');

    if (target === 'uft-vbscript') {
      expect(result.files.some((f) => f.path === 'DriverScript.vbs')).toBe(true);
      expect(result.files.some((f) => f.path.startsWith('PageObjects/') && f.path.endsWith('.vbs'))).toBe(true);
      expect(result.files.some((f) => f.path === 'FunctionLibraries/SecureDataHelper.vbs')).toBe(true);
    }

    const zipBuf = await createZipBuffer(result.files);
    const loadedZip = await JSZip.loadAsync(zipBuf);
    const zipFilesOnly = Object.values(loadedZip.files).filter((f) => !f.dir);
    expect(zipFilesOnly.length).toBe(result.files.length);
  });
});

describe('Flexible Code Converter', () => {
  it('detects Selenium Java source and converts to Playwright Python & UFT VBScript', () => {
    const seleniumJava = `
      public class OrderPage {
        private final By emailLocator = By.xpath("//input[@data-testid='email']");
        private final By pinLocator = By.xpath("//input[@name='pin' and @type='password']");
        private final By submitBtn = By.xpath("//button[normalize-space(.)='Pay Now']");
      }
    `;

    const extracted = extractModelFromCode({
      sourceCode: seleniumJava,
      sourceTool: 'auto',
      targetTool: 'uft-vbscript',
      securityMode: 'env-vars',
    });

    expect(extracted.detectedSource).toBe('selenium-java');
    expect(extracted.page.elements.length).toBe(3);

    const convertedUft = generateAutomationSuite({
      pages: [extracted.page],
      featureText: extracted.syntheticFeatureText,
      target: 'uft-vbscript',
      securityMode: 'env-vars',
    });
    expect(convertedUft.files.some((f) => f.path === 'PageObjects/OrderPage.vbs')).toBe(true);
  });
});

describe('Enterprise Security Hardening', () => {
  it('blocks file:// and cloud metadata SSRF URLs and ZIP path traversal', () => {
    expect(() => validateTargetUrl('file:///C:/Windows/win.ini')).toThrow();
    expect(() => validateTargetUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(validateTargetUrl('https://portal.company.com/dashboard').hostname).toBe('portal.company.com');

    expect(() => sanitizeArchivePath('../../evil.txt')).toThrow();
    expect(sanitizeArchivePath('pages/LoginPage.ts')).toBe('pages/LoginPage.ts');
  });

  it('generates unique random 256-bit AES key when omitted and includes .gitignore', () => {
    const res1 = generateAutomationSuite({
      pages: [],
      featureText: TEST_FEATURE,
      target: 'playwright-ts',
      securityMode: 'aes-encrypted',
    });
    const res2 = generateAutomationSuite({
      pages: [],
      featureText: TEST_FEATURE,
      target: 'playwright-ts',
      securityMode: 'aes-encrypted',
    });
    expect(res1.encryptionKeyHint).not.toBe(res2.encryptionKeyHint);
    expect(res1.files.some((f) => f.path === '.gitignore')).toBe(true);
    const helper = res1.files.find((f) => f.path === 'utils/SecureDataHelper.ts');
    expect(helper?.content).not.toContain('AutoGenBDD_SecureKey_2026!');
  });
});

describe('Excel & CSV to Efficient Feature Converter', () => {
  it('converts sample 2-sheet Excel workbook into Scenario Outline + Examples and feeds generator', async () => {
    const buf = await createSampleExcelBuffer();
    const converted = await convertExcelToFeature({ buffer: buf, fileName: 'LoginSuite.xlsx' }, []);
    expect(converted.featureText).toContain('Feature: User Portal Login');
    expect(converted.featureText).toContain('Scenario Outline: Valid Customer Login');
    expect(converted.featureText).toContain('Examples:');
    expect(converted.summary.outlinesCount).toBe(1);
    expect(converted.summary.testDataRowsCount).toBe(2);

    const suite = generateAutomationSuite({
      pages: [],
      featureText: converted.featureText,
      target: 'playwright-ts',
      securityMode: 'aes-encrypted',
    });
    expect(suite.files.some((f) => f.path.endsWith('.feature'))).toBe(true);
    expect(suite.testDataEntries.some((e) => e.isSensitive && e.storedValue.startsWith('ENC('))).toBe(true);
  });

  it('consolidates repeated CSV scenarios into a single efficient Scenario Outline and hoists Background for distinct flows', async () => {
    const csv = [
      'Feature,Scenario,Action,Target,Test Data,Expected Result',
      'Checkout,Valid Order 1,Open page,Login,https://shop.local,',
      'Checkout,Valid Order 1,Enter email,Email,alice@shop.local,',
      'Checkout,Valid Order 1,Click button,Submit,,Order confirmed',
      'Checkout,Valid Order 2,Open page,Login,https://shop.local,',
      'Checkout,Valid Order 2,Enter email,Email,bob@shop.local,',
      'Checkout,Valid Order 2,Click button,Submit,,Order confirmed',
      'Checkout,Cancel Order,Open page,Login,https://shop.local,',
      'Checkout,Cancel Order,Click button,Cancel,,Order cancelled',
    ].join('\n');

    const converted = await convertExcelToFeature({ csvText: csv, fileName: 'orders.csv' }, []);
    expect(converted.featureText).toContain('Background:');
    expect(converted.featureText).toContain('Scenario Outline:');
    expect(converted.featureText).toContain('Examples:');
    expect(converted.featureText).toContain('| param1 |');
    expect(converted.featureText).not.toContain('| param2 |');
    expect(converted.summary.scenariosCount).toBe(2);
    expect(converted.summary.testDataRowsCount).toBe(2);
  });
});

describe('Katalon-Style Live Web Recorder Pipeline', () => {
  it('deduplicates typing, masks sensitive fields, scores XPaths, and builds POM + Feature + Code', () => {
    const steps: any[] = [];
    appendRecordedBrowserEvent(steps, {
      action: 'type',
      pageUrl: 'https://portal.company.com/login',
      pageTitle: 'Company Login',
      value: 'alice',
      tagName: 'input',
      inputType: 'text',
      label: 'Username',
      dataTestId: 'login-user',
      candidates: [
        { xpath: "//input[@data-testid='login-user']", strategy: 'Test Attribute', score: 100, matches: 1, isUnique: true },
      ],
    });
    // Sequential typing update on same element should replace previous step
    appendRecordedBrowserEvent(steps, {
      action: 'type',
      pageUrl: 'https://portal.company.com/login',
      pageTitle: 'Company Login',
      value: 'alice@company.com',
      tagName: 'input',
      inputType: 'text',
      label: 'Username',
      dataTestId: 'login-user',
      candidates: [
        { xpath: "//input[@data-testid='login-user']", strategy: 'Test Attribute', score: 100, matches: 1, isUnique: true },
      ],
    });
    appendRecordedBrowserEvent(steps, {
      action: 'type',
      pageUrl: 'https://portal.company.com/login',
      pageTitle: 'Company Login',
      value: 'TopSecret!99',
      tagName: 'input',
      inputType: 'password',
      label: 'Password',
      candidates: [
        { xpath: "//input[@type='password']", strategy: 'Type', score: 85, matches: 1, isUnique: true },
      ],
    });
    appendRecordedBrowserEvent(steps, {
      action: 'click',
      pageUrl: 'https://portal.company.com/login',
      pageTitle: 'Company Login',
      tagName: 'button',
      textContent: 'Sign In',
      candidates: [
        { xpath: "//button[normalize-space(.)='Sign In']", strategy: 'Exact Text', score: 88, matches: 1, isUnique: true },
      ],
    });
    appendRecordedBrowserEvent(steps, {
      action: 'assertVisible',
      pageUrl: 'https://portal.company.com/dashboard',
      pageTitle: 'Dashboard',
      tagName: 'h1',
      textContent: 'Welcome Alice',
      candidates: [
        { xpath: "//h1[normalize-space(.)='Welcome Alice']", strategy: 'Exact Text', score: 88, matches: 1, isUnique: true },
      ],
    });

    expect(steps.length).toBe(4);
    expect(steps[0].value).toBe('alice@company.com');
    expect(steps[1].isSensitive).toBe(true);
    expect(steps[1].maskedValue).not.toBe('TopSecret!99');

    const { pages, generatedFeatureText } = buildPagesAndFeatureFromRecordedSteps(steps);
    expect(pages.length).toBe(2); // LoginPage + DashboardPage
    expect(generatedFeatureText).toContain('Scenario: Recorded End-to-End Flow');

    const suite = generateAutomationSuite({
      pages,
      featureText: generatedFeatureText,
      target: 'selenium-java',
      securityMode: 'aes-encrypted',
    });
    expect(suite.files.some((f) => f.path.includes('LoginPage.java'))).toBe(true);
    expect(suite.files.some((f) => f.path.includes('DashboardPage.java'))).toBe(true);
    expect(suite.summary.sensitiveFieldsCount).toBe(1);
  });
});
