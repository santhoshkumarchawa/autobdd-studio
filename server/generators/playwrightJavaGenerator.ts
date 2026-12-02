import {
  AnalyzedElement,
  AnalyzedPage,
  GeneratedFile,
  ParsedFeature,
  SecurityMode,
} from '../../shared/types.js';
import { toPascalCase } from '../analyzer/xpathEngine.js';
import {
  buildFeaturePascal,
  buildFeatureSlug,
  collectUniqueStepPatterns,
  escapeStringDouble,
} from './commonHelpers.js';
import {
  generateJavaReadme,
  generateJavaSecureDataHelper,
  generateJavaTestRunner,
} from './javaCommon.js';

function buildPlaywrightJavaMethods(el: AnalyzedElement): string {
  const pascal = toPascalCase(el.name);
  const xpathField = `${el.name}Xpath`;

  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `    public void enter${pascal}(String value) {
        Locator field = page.locator("xpath=" + ${xpathField});
        field.waitFor();
        field.fill(value);
    }

    public void clear${pascal}() {
        page.locator("xpath=" + ${xpathField}).clear();
    }`;
    case 'button':
    case 'link':
      return `    public void click${pascal}() {
        Locator btn = page.locator("xpath=" + ${xpathField});
        btn.waitFor();
        btn.click();
    }`;
    case 'select':
      return `    public void select${pascal}(String option) {
        Locator dropdown = page.locator("xpath=" + ${xpathField});
        dropdown.waitFor();
        dropdown.selectOption(option);
    }`;
    case 'checkbox':
    case 'radio':
      return `    public void set${pascal}(boolean checked) {
        Locator box = page.locator("xpath=" + ${xpathField});
        box.waitFor();
        if (checked) box.check();
        else box.uncheck();
    }`;
    default:
      return `    public boolean is${pascal}Visible() {
        return page.locator("xpath=" + ${xpathField}).isVisible();
    }

    public String get${pascal}Text() {
        Locator el = page.locator("xpath=" + ${xpathField});
        el.waitFor();
        return el.innerText().trim();
    }`;
  }
}

function buildPlaywrightJavaPage(page: AnalyzedPage): GeneratedFile {
  const fields = page.elements
    .map(
      (el) =>
        `    // Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n    private final String ${el.name}Xpath = "${escapeStringDouble(el.primaryXpath)}";`
    )
    .join('\n\n');

  const methods = page.elements.map((el) => buildPlaywrightJavaMethods(el)).join('\n\n');

  return {
    path: `src/main/java/pages/${page.pageName}.java`,
    content: `package pages;

import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Page;

public class ${page.pageName} {
    private final Page page;
    private final String url = "${escapeStringDouble(page.url)}";

${fields}

    public ${page.pageName}(Page page) {
        this.page = page;
    }

    public void open() {
        page.navigate(url);
    }

${methods}
}
`,
    language: 'java',
    category: 'page-object',
  };
}

export function generatePlaywrightJava(
  feature: ParsedFeature,
  featureText: string,
  pages: AnalyzedPage[],
  securityMode: SecurityMode,
  appUrl: string
): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const slug = buildFeatureSlug(feature.name);
  const stepsClass = `${buildFeaturePascal(feature.name)}Steps`;

  files.push({
    path: `src/test/resources/features/${slug}.feature`,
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

  effectivePages.forEach((p) => files.push(buildPlaywrightJavaPage(p)));

  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageImports = effectivePages.map((p) => `import pages.${p.pageName};`).join('\n');

  const stepMethods = uniqueSteps
    .map((st, idx) => {
      const methodName = `step_${idx + 1}_${st.action}`;
      const argsSig = st.paramNames.map((n) => `String ${n}`).join(', ');
      const pageClass = st.matchedPageName || 'HomePage';
      const pageVar = pageClass.charAt(0).toLowerCase() + pageClass.slice(1);
      const pageInit = `${pageClass} ${pageVar} = new ${pageClass}(Hooks.page);`;
      const el = st.matchedElement;
      const param0 = st.paramNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `        ${pageInit}\n        ${pageVar}.open();`;
      } else if (st.action === 'assertUrl') {
        body = `        Assert.assertTrue(Hooks.page.url().contains(${param0 || '""'}));`;
      } else if (st.action === 'assertTitle') {
        body = `        Assert.assertTrue(Hooks.page.title().contains(${param0 || '""'}));`;
      } else if (el) {
        const pascal = toPascalCase(el.name);
        const resolved = param0
          ? `SecureDataHelper.resolveScenarioKey(Hooks.scenarioName, "${el.name}", ${param0})`
          : '""';
        if (st.action === 'type') {
          body = `        ${pageInit}\n        String val = ${resolved};\n        ${pageVar}.enter${pascal}(val);`;
        } else if (st.action === 'click') {
          body = `        ${pageInit}\n        ${pageVar}.click${pascal}();`;
        } else if (st.action === 'select') {
          body = `        ${pageInit}\n        ${pageVar}.select${pascal}(${resolved});`;
        } else if (st.action === 'check' || st.action === 'uncheck') {
          body = `        ${pageInit}\n        ${pageVar}.set${pascal}(${st.action === 'check'});`;
        } else if (st.action === 'clear') {
          body = `        ${pageInit}\n        ${pageVar}.clear${pascal}();`;
        } else if (st.action === 'assertText' && param0) {
          body = `        ${pageInit}\n        String expected = SecureDataHelper.resolveScenarioKey(Hooks.scenarioName, "${el.name}", ${param0});\n        Assert.assertTrue(${pageVar}.get${pascal}Text().contains(expected));`;
        } else {
          body = `        ${pageInit}\n        Assert.assertTrue(${pageVar}.is${pascal}Visible());`;
        }
      } else {
        body = `        // TODO: Map unmatched step -> "${escapeStringDouble(st.pattern)}"\n        ${pageInit}`;
      }

      return `    @${st.keyword}("${escapeStringDouble(st.pattern)}")
    public void ${methodName}(${argsSig}) {
${body}
    }`;
    })
    .join('\n\n');

  files.push({
    path: `src/test/java/steps/${stepsClass}.java`,
    content: `package steps;

import hooks.Hooks;
import io.cucumber.java.en.*;
import org.junit.Assert;
import utils.SecureDataHelper;
${pageImports}

public class ${stepsClass} {

${stepMethods}
}
`,
    language: 'java',
    category: 'step-definition',
  });

  files.push({
    path: 'src/test/java/hooks/Hooks.java',
    content: `package hooks;

import com.microsoft.playwright.*;
import io.cucumber.java.After;
import io.cucumber.java.Before;
import io.cucumber.java.Scenario;

public class Hooks {
    public static Playwright playwright;
    public static Browser browser;
    public static BrowserContext context;
    public static Page page;
    public static String scenarioName = "";

    @Before
    public void setUp(Scenario scenario) {
        scenarioName = scenario.getName();
        playwright = Playwright.create();
        boolean headless = !"false".equalsIgnoreCase(System.getenv("HEADLESS"));
        browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(headless));
        context = browser.newContext();
        page = context.newPage();
    }

    @After
    public void tearDown() {
        if (context != null) context.close();
        if (browser != null) browser.close();
        if (playwright != null) playwright.close();
    }
}
`,
    language: 'java',
    category: 'runner',
  });

  files.push(generateJavaSecureDataHelper(securityMode));
  files.push(generateJavaTestRunner(slug));

  files.push({
    path: 'pom.xml',
    content: `<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
    <modelVersion>4.0.0</modelVersion>
    <groupId>com.automation</groupId>
    <artifactId>${slug}-playwright-bdd</artifactId>
    <version>1.0.0</version>

    <properties>
        <maven.compiler.source>17</maven.compiler.source>
        <maven.compiler.target>17</maven.compiler.target>
        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    </properties>

    <dependencies>
        <dependency>
            <groupId>com.microsoft.playwright</groupId>
            <artifactId>playwright</artifactId>
            <version>1.48.0</version>
        </dependency>
        <dependency>
            <groupId>io.cucumber</groupId>
            <artifactId>cucumber-java</artifactId>
            <version>7.18.1</version>
            <scope>test</scope>
        </dependency>
        <dependency>
            <groupId>io.cucumber</groupId>
            <artifactId>cucumber-junit</artifactId>
            <version>7.18.1</version>
            <scope>test</scope>
        </dependency>
        <dependency>
            <groupId>junit</groupId>
            <artifactId>junit</artifactId>
            <version>4.13.2</version>
            <scope>test</scope>
        </dependency>
        <dependency>
            <groupId>com.fasterxml.jackson.core</groupId>
            <artifactId>jackson-databind</artifactId>
            <version>2.17.2</version>
        </dependency>
    </dependencies>
</project>
`,
    language: 'xml',
    category: 'config',
  });

  files.push(generateJavaReadme('Playwright + Java', securityMode));
  return files;
}
