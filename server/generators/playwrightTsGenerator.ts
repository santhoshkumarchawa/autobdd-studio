import {
  AnalyzedElement,
  AnalyzedPage,
  GeneratedFile,
  ParsedFeature,
  SecurityMode,
} from '../../shared/types.js';
import { toPascalCase } from '../analyzer/xpathEngine.js';
import {
  buildFeatureSlug,
  collectUniqueStepPatterns,
  escapeStringDouble,
  escapeStringSingle,
} from './commonHelpers.js';
import { generateTsReadme, generateTsSecureDataHelper } from './tsCommon.js';

function buildPlaywrightTsPageObject(page: AnalyzedPage): GeneratedFile {
  const className = page.pageName;
  const locators = page.elements
    .map(
      (el) =>
        `  // Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n  readonly ${el.name}Xpath = '${escapeStringSingle(el.primaryXpath)}';`
    )
    .join('\n\n');

  const methods = page.elements
    .map((el) => buildElementMethods(el))
    .join('\n\n');

  const content = `import { Page, Locator, expect } from '@playwright/test';

export class ${className} {
  readonly page: Page;
  readonly url = '${escapeStringSingle(page.url)}';

${locators || '  // No elements discovered on this page'}

  constructor(page: Page) {
    this.page = page;
  }

  async open(): Promise<void> {
    await this.page.goto(this.url, { waitUntil: 'domcontentloaded' });
  }

  locator(xpath: string): Locator {
    return this.page.locator(\`xpath=\${xpath}\`);
  }

${methods}
}
`;

  return {
    path: `pages/${className}.ts`,
    content,
    language: 'typescript',
    category: 'page-object',
  };
}

function buildElementMethods(el: AnalyzedElement): string {
  const pascal = toPascalCase(el.name);
  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `  async enter${pascal}(value: string): Promise<void> {
    const field = this.locator(this.${el.name}Xpath);
    await field.waitFor({ state: 'visible', timeout: 10000 });
    await field.fill(value);
  }

  async clear${pascal}(): Promise<void> {
    await this.locator(this.${el.name}Xpath).clear();
  }`;
    case 'button':
    case 'link':
      return `  async click${pascal}(): Promise<void> {
    const target = this.locator(this.${el.name}Xpath);
    await target.waitFor({ state: 'visible', timeout: 10000 });
    await target.click();
  }`;
    case 'select':
      return `  async select${pascal}(option: string): Promise<void> {
    const dropdown = this.locator(this.${el.name}Xpath);
    await dropdown.waitFor({ state: 'visible', timeout: 10000 });
    await dropdown.selectOption({ label: option }).catch(async () => {
      await dropdown.selectOption(option);
    });
  }`;
    case 'checkbox':
    case 'radio':
      return `  async set${pascal}(checked: boolean): Promise<void> {
    const box = this.locator(this.${el.name}Xpath);
    await box.waitFor({ state: 'visible', timeout: 10000 });
    if (checked) await box.check();
    else await box.uncheck();
  }`;
    default:
      return `  async is${pascal}Visible(): Promise<boolean> {
    return await this.locator(this.${el.name}Xpath).isVisible();
  }

  async get${pascal}Text(): Promise<string> {
    const el = this.locator(this.${el.name}Xpath);
    await el.waitFor({ state: 'visible', timeout: 10000 });
    return (await el.innerText()).trim();
  }

  async assert${pascal}Contains(expectedText: string): Promise<void> {
    await expect(this.locator(this.${el.name}Xpath)).toContainText(expectedText);
  }`;
  }
}

export function generatePlaywrightTs(
  feature: ParsedFeature,
  featureText: string,
  pages: AnalyzedPage[],
  securityMode: SecurityMode,
  appUrl: string
): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const slug = buildFeatureSlug(feature.name);

  files.push({
    path: `features/${slug}.feature`,
    content: featureText.trim() + '\n',
    language: 'gherkin',
    category: 'feature',
  });

  const effectivePages =
    pages.length > 0
      ? pages
      : [
          {
            url: appUrl || 'https://example.com',
            title: 'Application Page',
            pageName: 'HomePage',
            fetchMethod: 'html-snapshot' as const,
            elements: [],
            formsCount: 0,
            linksCount: 0,
            discoveredLinks: [],
            analyzedAt: new Date().toISOString(),
            warnings: [],
          },
        ];

  effectivePages.forEach((p) => files.push(buildPlaywrightTsPageObject(p)));

  // Step definitions
  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageImports = effectivePages
    .map((p) => `import { ${p.pageName} } from '../pages/${p.pageName}';`)
    .join('\n');

  const stepBlocks = uniqueSteps
    .map((st) => {
      const argsSig = st.paramNames.map((n) => `${n}: string`).join(', ');
      const fnArgs = argsSig ? `this: CustomWorld, ${argsSig}` : 'this: CustomWorld';
      const pageVar = `${st.matchedPageName ? st.matchedPageName.charAt(0).toLowerCase() + st.matchedPageName.slice(1) : 'homePage'}`;
      const pageInit = `const ${pageVar} = new ${st.matchedPageName || 'HomePage'}(this.page);`;
      const el = st.matchedElement;
      const param0 = st.paramNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `${pageInit}\n  await ${pageVar}.open();`;
      } else if (st.action === 'assertUrl') {
        body = `await expect(this.page).toHaveURL(new RegExp(${param0 || "''"}));`;
      } else if (st.action === 'assertTitle') {
        body = `await expect(this.page).toHaveTitle(new RegExp(${param0 || "''"}));`;
      } else if (el) {
        const pascal = toPascalCase(el.name);
        const resolvedExpr = param0
          ? `SecureDataHelper.resolveScenarioKey(this.scenarioName, '${el.name}', ${param0})`
          : `''`;

        if (st.action === 'type') {
          body = `${pageInit}\n  const resolvedVal = ${resolvedExpr};\n  await ${pageVar}.enter${pascal}(resolvedVal);`;
        } else if (st.action === 'click') {
          body = `${pageInit}\n  await ${pageVar}.click${pascal}();`;
        } else if (st.action === 'select') {
          body = `${pageInit}\n  const optionVal = ${resolvedExpr};\n  await ${pageVar}.select${pascal}(optionVal);`;
        } else if (st.action === 'check' || st.action === 'uncheck') {
          body = `${pageInit}\n  await ${pageVar}.set${pascal}(${st.action === 'check'});`;
        } else if (st.action === 'clear') {
          body = `${pageInit}\n  await ${pageVar}.clear${pascal}();`;
        } else if (st.action === 'assertText' && param0) {
          body = `${pageInit}\n  const expected = SecureDataHelper.resolveScenarioKey(this.scenarioName, '${el.name}', ${param0});\n  await expect(${pageVar}.locator(${pageVar}.${el.name}Xpath)).toContainText(expected);`;
        } else {
          body = `${pageInit}\n  await expect(${pageVar}.locator(${pageVar}.${el.name}Xpath)).toBeVisible();`;
        }
      } else {
        body = `// TODO: Map unmatched step -> "${escapeStringDouble(st.pattern)}"\n  ${pageInit}`;
      }

      return `${st.keyword}('${escapeStringSingle(st.pattern)}', async function (${fnArgs}) {\n  ${body}\n});`;
    })
    .join('\n\n');

  files.push({
    path: `steps/${slug}.steps.ts`,
    content: `import { Given, When, Then } from '@cucumber/cucumber';
import { expect } from '@playwright/test';
import { CustomWorld } from '../support/world';
import { SecureDataHelper } from '../utils/SecureDataHelper';
${pageImports}

${stepBlocks}
`,
    language: 'typescript',
    category: 'step-definition',
  });

  files.push(generateTsSecureDataHelper(securityMode));

  files.push({
    path: 'support/world.ts',
    content: `import { setWorldConstructor, World, IWorldOptions } from '@cucumber/cucumber';
import { Browser, BrowserContext, Page } from '@playwright/test';

export class CustomWorld extends World {
  browser!: Browser;
  context!: BrowserContext;
  page!: Page;
  scenarioName = '';

  constructor(options: IWorldOptions) {
    super(options);
  }
}

setWorldConstructor(CustomWorld);
`,
    language: 'typescript',
    category: 'runner',
  });

  files.push({
    path: 'support/hooks.ts',
    content: `import { Before, After, setDefaultTimeout } from '@cucumber/cucumber';
import { chromium } from '@playwright/test';
import { CustomWorld } from './world';

setDefaultTimeout(30000);

Before(async function (this: CustomWorld, scenario) {
  this.scenarioName = scenario.pickle.name;
  this.browser = await chromium.launch({ headless: process.env.HEADLESS !== 'false' });
  this.context = await this.browser.newContext({ viewport: { width: 1366, height: 768 } });
  this.page = await this.context.newPage();
});

After(async function (this: CustomWorld) {
  await this.context?.close();
  await this.browser?.close();
});
`,
    language: 'typescript',
    category: 'runner',
  });

  files.push({
    path: 'cucumber.js',
    content: `module.exports = {
  default: {
    requireModule: ['ts-node/register'],
    require: ['support/**/*.ts', 'steps/**/*.ts'],
    paths: ['features/**/*.feature'],
    format: ['progress-bar', 'html:reports/cucumber-report.html'],
  },
};
`,
    language: 'typescript',
    category: 'config',
  });

  files.push({
    path: 'package.json',
    content: JSON.stringify(
      {
        name: `${slug}-playwright-bdd`,
        version: '1.0.0',
        scripts: {
          test: 'cucumber-js',
        },
        devDependencies: {
          '@cucumber/cucumber': '^10.9.0',
          '@playwright/test': '^1.48.0',
          '@types/node': '^20.14.0',
          dotenv: '^16.4.5',
          'ts-node': '^10.9.2',
          typescript: '^5.5.0',
        },
      },
      null,
      2
    ),
    language: 'json',
    category: 'config',
  });

  files.push(generateTsReadme('Playwright + TypeScript', securityMode));
  return files;
}
