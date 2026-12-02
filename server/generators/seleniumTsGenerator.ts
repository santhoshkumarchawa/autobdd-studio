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

function buildSeleniumTsMethods(el: AnalyzedElement): string {
  const pascal = toPascalCase(el.name);
  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `  async enter${pascal}(value: string): Promise<void> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    await el.clear();
    await el.sendKeys(value);
  }

  async clear${pascal}(): Promise<void> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    await el.clear();
  }`;
    case 'button':
    case 'link':
      return `  async click${pascal}(): Promise<void> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    await el.click();
  }`;
    case 'select':
      return `  async select${pascal}(optionText: string): Promise<void> {
    const selectEl = await this.waitForVisible(this.${el.name}Xpath);
    const option = await selectEl.findElement(By.xpath(\`.//option[normalize-space(.)="\${optionText}"]\`));
    await option.click();
  }`;
    case 'checkbox':
    case 'radio':
      return `  async set${pascal}(checked: boolean): Promise<void> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    const isSelected = await el.isSelected();
    if (isSelected !== checked) {
      await el.click();
    }
  }`;
    default:
      return `  async is${pascal}Visible(): Promise<boolean> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    return el.isDisplayed();
  }

  async get${pascal}Text(): Promise<string> {
    const el = await this.waitForVisible(this.${el.name}Xpath);
    return (await el.getText()).trim();
  }`;
  }
}

function buildSeleniumTsPageObject(page: AnalyzedPage): GeneratedFile {
  const className = page.pageName;
  const locators = page.elements
    .map(
      (el) =>
        `  // Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n  readonly ${el.name}Xpath = '${escapeStringSingle(el.primaryXpath)}';`
    )
    .join('\n\n');

  const methods = page.elements.map((el) => buildSeleniumTsMethods(el)).join('\n\n');

  return {
    path: `pages/${className}.ts`,
    content: `import { By, until, WebDriver, WebElement } from 'selenium-webdriver';

export class ${className} {
  readonly driver: WebDriver;
  readonly url = '${escapeStringSingle(page.url)}';

${locators}

  constructor(driver: WebDriver) {
    this.driver = driver;
  }

  async open(): Promise<void> {
    await this.driver.get(this.url);
  }

  async waitForVisible(xpathExpr: string, timeoutMs = 10000): Promise<WebElement> {
    const locator = By.xpath(xpathExpr);
    const el = await this.driver.wait(until.elementLocated(locator), timeoutMs);
    await this.driver.wait(until.elementIsVisible(el), timeoutMs);
    return el;
  }

${methods}
}
`,
    language: 'typescript',
    category: 'page-object',
  };
}

export function generateSeleniumTs(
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

  effectivePages.forEach((p) => files.push(buildSeleniumTsPageObject(p)));

  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageImports = effectivePages
    .map((p) => `import { ${p.pageName} } from '../pages/${p.pageName}';`)
    .join('\n');

  const stepBlocks = uniqueSteps
    .map((st) => {
      const argsSig = st.paramNames.map((n) => `${n}: string`).join(', ');
      const fnArgs = argsSig ? `this: CustomWorld, ${argsSig}` : 'this: CustomWorld';
      const pageVar = `${st.matchedPageName ? st.matchedPageName.charAt(0).toLowerCase() + st.matchedPageName.slice(1) : 'homePage'}`;
      const pageInit = `const ${pageVar} = new ${st.matchedPageName || 'HomePage'}(this.driver);`;
      const el = st.matchedElement;
      const param0 = st.paramNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `${pageInit}\n  await ${pageVar}.open();`;
      } else if (st.action === 'assertUrl') {
        body = `const current = await this.driver.getCurrentUrl();\n  assert.ok(current.includes(${param0 || "''"}));`;
      } else if (st.action === 'assertTitle') {
        body = `const title = await this.driver.getTitle();\n  assert.ok(title.includes(${param0 || "''"}));`;
      } else if (el) {
        const pascal = toPascalCase(el.name);
        const resolvedExpr = param0
          ? `SecureDataHelper.resolveScenarioKey(this.scenarioName, '${el.name}', ${param0})`
          : `''`;

        if (st.action === 'type') {
          body = `${pageInit}\n  const val = ${resolvedExpr};\n  await ${pageVar}.enter${pascal}(val);`;
        } else if (st.action === 'click') {
          body = `${pageInit}\n  await ${pageVar}.click${pascal}();`;
        } else if (st.action === 'select') {
          body = `${pageInit}\n  await ${pageVar}.select${pascal}(${resolvedExpr});`;
        } else if (st.action === 'check' || st.action === 'uncheck') {
          body = `${pageInit}\n  await ${pageVar}.set${pascal}(${st.action === 'check'});`;
        } else if (st.action === 'clear') {
          body = `${pageInit}\n  await ${pageVar}.clear${pascal}();`;
        } else if (st.action === 'assertText' && param0) {
          body = `${pageInit}\n  const expected = SecureDataHelper.resolveScenarioKey(this.scenarioName, '${el.name}', ${param0});\n  const actual = await ${pageVar}.get${pascal}Text();\n  assert.ok(actual.includes(expected), \`Expected "\${actual}" to include "\${expected}"\`);`;
        } else {
          body = `${pageInit}\n  const visible = await ${pageVar}.is${pascal}Visible();\n  assert.strictEqual(visible, true);`;
        }
      } else {
        body = `// TODO: Map unmatched step -> "${escapeStringDouble(st.pattern)}"\n  ${pageInit}`;
      }

      return `${st.keyword}('${escapeStringSingle(st.pattern)}', async function (${fnArgs}) {\n  ${body}\n});`;
    })
    .join('\n\n');

  files.push({
    path: `steps/${slug}.steps.ts`,
    content: `import assert from 'node:assert/strict';
import { Given, When, Then } from '@cucumber/cucumber';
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
import { WebDriver } from 'selenium-webdriver';

export class CustomWorld extends World {
  driver!: WebDriver;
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
import { Builder } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome';
import { CustomWorld } from './world';

setDefaultTimeout(30000);

Before(async function (this: CustomWorld, scenario) {
  this.scenarioName = scenario.pickle.name;
  const options = new chrome.Options();
  if (process.env.HEADLESS !== 'false') {
    options.addArguments('--headless=new');
  }
  this.driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build();
});

After(async function (this: CustomWorld) {
  await this.driver?.quit();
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
        name: `${slug}-selenium-bdd`,
        version: '1.0.0',
        scripts: {
          test: 'cucumber-js',
        },
        devDependencies: {
          '@cucumber/cucumber': '^10.9.0',
          '@types/node': '^20.14.0',
          '@types/selenium-webdriver': '^4.1.24',
          dotenv: '^16.4.5',
          'selenium-webdriver': '^4.25.0',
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

  files.push(generateTsReadme('Selenium + TypeScript', securityMode));
  return files;
}
