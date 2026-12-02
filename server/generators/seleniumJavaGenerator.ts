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

function buildSeleniumJavaMethods(el: AnalyzedElement): string {
  const pascal = toPascalCase(el.name);
  const locatorName = `${el.name}Locator`;

  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return `    public void enter${pascal}(String value) {
        WebElement field = waitForVisible(${locatorName});
        field.clear();
        field.sendKeys(value);
    }

    public void clear${pascal}() {
        waitForVisible(${locatorName}).clear();
    }`;
    case 'button':
    case 'link':
      return `    public void click${pascal}() {
        waitForClickable(${locatorName}).click();
    }`;
    case 'select':
      return `    public void select${pascal}(String optionText) {
        WebElement dropdown = waitForVisible(${locatorName});
        new Select(dropdown).selectByVisibleText(optionText);
    }`;
    case 'checkbox':
    case 'radio':
      return `    public void set${pascal}(boolean checked) {
        WebElement box = waitForVisible(${locatorName});
        if (box.isSelected() != checked) {
            box.click();
        }
    }`;
    default:
      return `    public boolean is${pascal}Visible() {
        return waitForVisible(${locatorName}).isDisplayed();
    }

    public String get${pascal}Text() {
        return waitForVisible(${locatorName}).getText().trim();
    }`;
  }
}

function buildSeleniumJavaPage(page: AnalyzedPage): GeneratedFile {
  const fields = page.elements
    .map(
      (el) =>
        `    // Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n    private final By ${el.name}Locator = By.xpath("${escapeStringDouble(el.primaryXpath)}");`
    )
    .join('\n\n');

  const methods = page.elements.map((el) => buildSeleniumJavaMethods(el)).join('\n\n');

  return {
    path: `src/main/java/pages/${page.pageName}.java`,
    content: `package pages;

import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.Select;
import org.openqa.selenium.support.ui.WebDriverWait;

import java.time.Duration;

public class ${page.pageName} {
    private final WebDriver driver;
    private final WebDriverWait wait;
    private final String url = "${escapeStringDouble(page.url)}";

${fields}

    public ${page.pageName}(WebDriver driver) {
        this.driver = driver;
        this.wait = new WebDriverWait(driver, Duration.ofSeconds(10));
    }

    public void open() {
        driver.get(url);
    }

    private WebElement waitForVisible(By locator) {
        return wait.until(ExpectedConditions.visibilityOfElementLocated(locator));
    }

    private WebElement waitForClickable(By locator) {
        return wait.until(ExpectedConditions.elementToBeClickable(locator));
    }

${methods}
}
`,
    language: 'java',
    category: 'page-object',
  };
}

export function generateSeleniumJava(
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

  effectivePages.forEach((p) => files.push(buildSeleniumJavaPage(p)));

  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageImports = effectivePages.map((p) => `import pages.${p.pageName};`).join('\n');

  const stepMethods = uniqueSteps
    .map((st, idx) => {
      const methodName = `step_${idx + 1}_${st.action}`;
      const argsSig = st.paramNames.map((n) => `String ${n}`).join(', ');
      const pageClass = st.matchedPageName || 'HomePage';
      const pageVar = pageClass.charAt(0).toLowerCase() + pageClass.slice(1);
      const pageInit = `${pageClass} ${pageVar} = new ${pageClass}(Hooks.driver);`;
      const el = st.matchedElement;
      const param0 = st.paramNames[0];

      let body = '';
      if (st.action === 'navigate') {
        body = `        ${pageInit}\n        ${pageVar}.open();`;
      } else if (st.action === 'assertUrl') {
        body = `        Assert.assertTrue(Hooks.driver.getCurrentUrl().contains(${param0 || '""'}));`;
      } else if (st.action === 'assertTitle') {
        body = `        Assert.assertTrue(Hooks.driver.getTitle().contains(${param0 || '""'}));`;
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

import io.cucumber.java.After;
import io.cucumber.java.Before;
import io.cucumber.java.Scenario;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.chrome.ChromeDriver;
import org.openqa.selenium.chrome.ChromeOptions;

public class Hooks {
    public static WebDriver driver;
    public static String scenarioName = "";

    @Before
    public void setUp(Scenario scenario) {
        scenarioName = scenario.getName();
        ChromeOptions options = new ChromeOptions();
        if (!"false".equalsIgnoreCase(System.getenv("HEADLESS"))) {
            options.addArguments("--headless=new");
        }
        driver = new ChromeDriver(options);
        driver.manage().window().maximize();
    }

    @After
    public void tearDown() {
        if (driver != null) {
            driver.quit();
        }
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
    <artifactId>${slug}-selenium-bdd</artifactId>
    <version>1.0.0</version>

    <properties>
        <maven.compiler.source>17</maven.compiler.source>
        <maven.compiler.target>17</maven.compiler.target>
        <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    </properties>

    <dependencies>
        <dependency>
            <groupId>org.seleniumhq.selenium</groupId>
            <artifactId>selenium-java</artifactId>
            <version>4.25.0</version>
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

  files.push(generateJavaReadme('Selenium + Java', securityMode));
  return files;
}
