import {
  AnalyzedElement,
  AnalyzedPage,
  GeneratedFile,
  ParsedFeature,
  SecurityMode,
} from '../../shared/types.js';
import {
  buildFeatureSlug,
  collectUniqueStepPatterns,
  escapeStringDouble,
  formatBehavePattern,
} from './commonHelpers.js';
import {
  generatePythonReadme,
  generatePythonSecureDataHelper,
  toSnakeCase,
} from './pythonCommon.js';

function buildSeleniumPyMethods(el: AnalyzedElement): string {
  const snake = toSnakeCase(el.name);
  const locAttr = `self.${snake}_locator`;

  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `    def enter_${snake}(self, value: str) -> None:
        field = self.wait.until(EC.visibility_of_element_located(${locAttr}))
        field.clear()
        field.send_keys(value)

    def clear_${snake}(self) -> None:
        self.wait.until(EC.visibility_of_element_located(${locAttr})).clear()`;
    case 'button':
    case 'link':
      return `    def click_${snake}(self) -> None:
        self.wait.until(EC.element_to_be_clickable(${locAttr})).click()`;
    case 'select':
      return `    def select_${snake}(self, option: str) -> None:
        dropdown = self.wait.until(EC.visibility_of_element_located(${locAttr}))
        Select(dropdown).select_by_visible_text(option)`;
    case 'checkbox':
    case 'radio':
      return `    def set_${snake}(self, checked: bool) -> None:
        box = self.wait.until(EC.visibility_of_element_located(${locAttr}))
        if box.is_selected() != checked:
            box.click()`;
    default:
      return `    def is_${snake}_visible(self) -> bool:
        return self.wait.until(EC.visibility_of_element_located(${locAttr})).is_displayed()

    def get_${snake}_text(self) -> str:
        return self.wait.until(EC.visibility_of_element_located(${locAttr})).text.strip()`;
  }
}

function buildSeleniumPyPage(page: AnalyzedPage): GeneratedFile {
  const fileSlug = toSnakeCase(page.pageName);
  const locators = page.elements
    .map(
      (el) =>
        `        # Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n        self.${toSnakeCase(el.name)}_locator = (By.XPATH, "${escapeStringDouble(el.primaryXpath)}")`
    )
    .join('\n');

  const methods = page.elements.map((el) => buildSeleniumPyMethods(el)).join('\n\n');

  return {
    path: `pages/${fileSlug}.py`,
    content: `from selenium.webdriver.common.by import By
from selenium.webdriver.remote.webdriver import WebDriver
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait


class ${page.pageName}:
    def __init__(self, driver: WebDriver):
        self.driver = driver
        self.wait = WebDriverWait(driver, 10)
        self.url = "${escapeStringDouble(page.url)}"
${locators || '        pass'}

    def open(self) -> None:
        self.driver.get(self.url)

${methods}
`,
    language: 'python',
    category: 'page-object',
  };
}

export function generateSeleniumPython(
  feature: ParsedFeature,
  featureText: string,
  pages: AnalyzedPage[],
  securityMode: SecurityMode,
  appUrl: string
): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const slug = toSnakeCase(buildFeatureSlug(feature.name));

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

  files.push({ path: 'pages/__init__.py', content: '', language: 'python', category: 'page-object' });
  files.push({ path: 'utils/__init__.py', content: '', language: 'python', category: 'utility' });

  effectivePages.forEach((p) => files.push(buildSeleniumPyPage(p)));

  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageImports = effectivePages
    .map((p) => `from pages.${toSnakeCase(p.pageName)} import ${p.pageName}`)
    .join('\n');

  const stepBlocks = uniqueSteps
    .map((st, idx) => {
      const behavePattern = formatBehavePattern(st.pattern);
      const argNames = st.paramNames.map((_, i) => `arg${i + 1}`);
      const fnArgs = ['context', ...argNames].join(', ');
      const pageClass = st.matchedPageName || 'HomePage';
      const pageVar = toSnakeCase(pageClass);
      const pageInit = `${pageVar} = ${pageClass}(context.driver)`;
      const el = st.matchedElement;
      const param0 = argNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `    ${pageInit}\n    ${pageVar}.open()`;
      } else if (st.action === 'assertUrl') {
        body = `    assert ${param0 || '""'}.strip('"') in context.driver.current_url`;
      } else if (st.action === 'assertTitle') {
        body = `    assert ${param0 || '""'}.strip('"') in context.driver.title`;
      } else if (el) {
        const snake = toSnakeCase(el.name);
        const resolved = param0
          ? `SecureDataHelper.resolve_scenario_key(context.scenario_name, "${el.name}", ${param0}.strip('"'))`
          : `""`;
        if (st.action === 'type') {
          body = `    ${pageInit}\n    val = ${resolved}\n    ${pageVar}.enter_${snake}(val)`;
        } else if (st.action === 'click') {
          body = `    ${pageInit}\n    ${pageVar}.click_${snake}()`;
        } else if (st.action === 'select') {
          body = `    ${pageInit}\n    ${pageVar}.select_${snake}(${resolved})`;
        } else if (st.action === 'check' || st.action === 'uncheck') {
          body = `    ${pageInit}\n    ${pageVar}.set_${snake}(${st.action === 'check' ? 'True' : 'False'})`;
        } else if (st.action === 'clear') {
          body = `    ${pageInit}\n    ${pageVar}.clear_${snake}()`;
        } else if (st.action === 'assertText' && param0) {
          body = `    ${pageInit}\n    expected = SecureDataHelper.resolve_scenario_key(context.scenario_name, "${el.name}", ${param0}.strip('"'))\n    actual = ${pageVar}.get_${snake}_text()\n    assert expected in actual, f"Expected '{expected}' in '{actual}'"`;
        } else {
          body = `    ${pageInit}\n    assert ${pageVar}.is_${snake}_visible(), "Element should be visible"`;
        }
      } else {
        body = `    # TODO: Map unmatched step -> "${escapeStringDouble(st.pattern)}"\n    ${pageInit}`;
      }

      return `@${st.keyword.toLowerCase()}('${behavePattern.replace(/'/g, "\\'")}')
def step_impl_${idx + 1}(${fnArgs}):
${body}`;
    })
    .join('\n\n\n');

  files.push({
    path: `features/steps/${slug}_steps.py`,
    content: `from behave import given, when, then
from utils.secure_data_helper import SecureDataHelper
${pageImports}


${stepBlocks}
`,
    language: 'python',
    category: 'step-definition',
  });

  files.push({
    path: 'features/environment.py',
    content: `import os
from selenium import webdriver
from selenium.webdriver.chrome.options import Options


def before_scenario(context, scenario):
    context.scenario_name = scenario.name
    options = Options()
    if os.environ.get("HEADLESS", "true").lower() != "false":
        options.add_argument("--headless=new")
    context.driver = webdriver.Chrome(options=options)
    context.driver.maximize_window()


def after_scenario(context, scenario):
    if hasattr(context, "driver") and context.driver:
        context.driver.quit()
`,
    language: 'python',
    category: 'runner',
  });

  files.push(generatePythonSecureDataHelper(securityMode));

  files.push({
    path: 'requirements.txt',
    content: `behave>=1.2.6
selenium>=4.25.0
cryptography>=43.0.0
python-dotenv>=1.0.1
`,
    language: 'text',
    category: 'config',
  });

  files.push(generatePythonReadme('Selenium + Python', securityMode));
  return files;
}
