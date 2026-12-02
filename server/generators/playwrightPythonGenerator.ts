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

function buildPlaywrightPyMethods(el: AnalyzedElement): string {
  const snake = toSnakeCase(el.name);
  const xpathAttr = `self.${snake}_xpath`;

  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `    def enter_${snake}(self, value: str) -> None:
        field = self.page.locator(f"xpath={${xpathAttr}}")
        field.wait_for(state="visible", timeout=10000)
        field.fill(value)

    def clear_${snake}(self) -> None:
        self.page.locator(f"xpath={${xpathAttr}}").clear()`;
    case 'button':
    case 'link':
      return `    def click_${snake}(self) -> None:
        target = self.page.locator(f"xpath={${xpathAttr}}")
        target.wait_for(state="visible", timeout=10000)
        target.click()`;
    case 'select':
      return `    def select_${snake}(self, option: str) -> None:
        dropdown = self.page.locator(f"xpath={${xpathAttr}}")
        dropdown.wait_for(state="visible", timeout=10000)
        dropdown.select_option(option)`;
    case 'checkbox':
    case 'radio':
      return `    def set_${snake}(self, checked: bool) -> None:
        box = self.page.locator(f"xpath={${xpathAttr}}")
        box.wait_for(state="visible", timeout=10000)
        if checked:
            box.check()
        else:
            box.uncheck()`;
    default:
      return `    def is_${snake}_visible(self) -> bool:
        return self.page.locator(f"xpath={${xpathAttr}}").is_visible()

    def get_${snake}_text(self) -> str:
        el = self.page.locator(f"xpath={${xpathAttr}}")
        el.wait_for(state="visible", timeout=10000)
        return el.inner_text().strip()`;
  }
}

function buildPlaywrightPyPage(page: AnalyzedPage): GeneratedFile {
  const fileSlug = toSnakeCase(page.pageName);
  const xpaths = page.elements
    .map(
      (el) =>
        `        # Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n        self.${toSnakeCase(el.name)}_xpath = "${escapeStringDouble(el.primaryXpath)}"`
    )
    .join('\n');

  const methods = page.elements.map((el) => buildPlaywrightPyMethods(el)).join('\n\n');

  return {
    path: `pages/${fileSlug}.py`,
    content: `from playwright.sync_api import Page


class ${page.pageName}:
    def __init__(self, page: Page):
        self.page = page
        self.url = "${escapeStringDouble(page.url)}"
${xpaths || '        pass'}

    def open(self) -> None:
        self.page.goto(self.url, wait_until="domcontentloaded")

${methods}
`,
    language: 'python',
    category: 'page-object',
  };
}

export function generatePlaywrightPython(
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

  effectivePages.forEach((p) => files.push(buildPlaywrightPyPage(p)));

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
      const pageInit = `${pageVar} = ${pageClass}(context.page)`;
      const el = st.matchedElement;
      const param0 = argNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `    ${pageInit}\n    ${pageVar}.open()`;
      } else if (st.action === 'assertUrl') {
        body = `    assert ${param0 || '""'}.strip('"') in context.page.url`;
      } else if (st.action === 'assertTitle') {
        body = `    assert ${param0 || '""'}.strip('"') in context.page.title()`;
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
from playwright.sync_api import sync_playwright


def before_all(context):
    context.playwright = sync_playwright().start()
    headless = os.environ.get("HEADLESS", "true").lower() != "false"
    context.browser = context.playwright.chromium.launch(headless=headless)


def before_scenario(context, scenario):
    context.scenario_name = scenario.name
    context.browser_context = context.browser.new_context(viewport={"width": 1366, "height": 768})
    context.page = context.browser_context.new_page()


def after_scenario(context, scenario):
    context.browser_context.close()


def after_all(context):
    context.browser.close()
    context.playwright.stop()
`,
    language: 'python',
    category: 'runner',
  });

  files.push(generatePythonSecureDataHelper(securityMode));

  files.push({
    path: 'requirements.txt',
    content: `behave>=1.2.6
playwright>=1.48.0
cryptography>=43.0.0
python-dotenv>=1.0.1
`,
    language: 'text',
    category: 'config',
  });

  files.push(generatePythonReadme('Playwright + Python', securityMode));
  return files;
}
