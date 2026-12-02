import { AnalyzedElement, AnalyzedPage, ConvertCodeRequest, ElementCategory, TargetTool } from '../../shared/types.js';
import { toCamelCase, toPascalCase } from '../analyzer/xpathEngine.js';

export function detectSourceTool(code: string): TargetTool {
  if (/Option Explicit|Reporter\.ReportEvent|WebEdit|WebButton|End Class/i.test(code)) {
    return 'uft-vbscript';
  }
  if (/import\s+com\.microsoft\.playwright|from\s+playwright\.sync_api|@playwright\/test|page\.locator/i.test(code)) {
    if (/public\s+class|@Given\(|private\s+final\s+Page/i.test(code)) return 'playwright-java';
    if (/def\s+\w+\(self|from\s+behave\s+import|from\s+playwright/i.test(code)) return 'playwright-python';
    return 'playwright-ts';
  }
  if (/org\.openqa\.selenium|By\.xpath\(|WebDriverWait/i.test(code)) return 'selenium-java';
  if (/from\s+selenium|By\.XPATH|webdriver\.Chrome/i.test(code)) return 'selenium-python';
  if (/selenium-webdriver|until\.elementLocated/i.test(code)) return 'selenium-ts';
  return 'selenium-java';
}

function inferCategoryFromNameOrXpath(name: string, xpath: string): ElementCategory {
  const combined = `${name} ${xpath}`.toLowerCase();
  if (/password|passwd|pwd/.test(combined)) return 'password';
  if (/button|btn|submit|login|signin|click/.test(combined)) return 'button';
  if (/link|href|\/\/a\[/.test(combined)) return 'link';
  if (/select|dropdown|\/\/select/.test(combined)) return 'select';
  if (/checkbox|check|agree/.test(combined)) return 'checkbox';
  if (/alert|error|message|banner|toast|heading|\/\/h[1-4]/.test(combined)) return 'alert';
  if (/textarea/.test(combined)) return 'textarea';
  if (/input|user|email|search|name|phone|text/.test(combined)) return 'input';
  return 'other';
}

export function extractModelFromCode(req: ConvertCodeRequest): {
  detectedSource: TargetTool;
  page: AnalyzedPage;
  syntheticFeatureText: string;
} {
  const code = req.sourceCode || '';
  const detectedSource =
    req.sourceTool && req.sourceTool !== 'auto' ? req.sourceTool : detectSourceTool(code);

  const pageNameMatch = code.match(/(?:class|Class)\s+([A-Za-z0-9_]+)/);
  const pageName = req.pageName?.trim() || (pageNameMatch ? toPascalCase(pageNameMatch[1]) : 'ConvertedPage');
  const urlMatch = code.match(/https?:\/\/[^\s"'`<>]+/);
  const url = req.appUrl?.trim() || (urlMatch ? urlMatch[0] : 'https://example.com');

  const elements: AnalyzedElement[] = [];
  const seenXpaths = new Set<string>();

  const addElement = (rawName: string, xpath: string, score = 88) => {
    const cleanXpath = xpath.trim();
    if (!cleanXpath || seenXpaths.has(cleanXpath)) return;
    seenXpaths.add(cleanXpath);

    const baseName = toCamelCase(rawName.replace(/^(m_xpath_|xpath|locator)/i, '').replace(/(Xpath|Locator|_xpath|_locator)$/i, '')) || `element${elements.length + 1}`;
    const category = inferCategoryFromNameOrXpath(baseName, cleanXpath);
    const isSensitive = category === 'password' || /(password|secret|token|ssn|cvv|pin)/i.test(baseName);

    elements.push({
      id: `${pageName}_${baseName}`,
      name: baseName,
      displayName: baseName,
      tagName: category === 'button' ? 'button' : category === 'link' ? 'a' : 'input',
      category,
      primaryXpath: cleanXpath,
      xpathScore: score,
      isUnique: true,
      isSensitive,
      alternatives: [{ xpath: cleanXpath, strategy: 'Converted from Source Code', score, matches: 1, isUnique: true }],
      pageName,
      pageUrl: url,
    });
  };

  // 1. Named XPath fields across Java, TS, Python, UFT VBScript
  const namedPatterns: RegExp[] = [
    // Java: By xxxLocator = By.xpath("..."); or String xxxXpath = "...";
    /(?:By|String)\s+([A-Za-z0-9_]+)\s*=\s*(?:By\.xpath\()?\s*"([^"]*\/\/[^"]*)"\)?/g,
    // TS: readonly xxxXpath = '...'; or "...";
    /(?:readonly|const|let)\s+([A-Za-z0-9_]+)\s*=\s*['"`]([^'"`]*\/\/[^'"`]*)['"`]/g,
    // Python: self.xxx_xpath = "..." or (By.XPATH, "...")
    /self\.([A-Za-z0-9_]+)\s*=\s*(?:\(By\.XPATH,\s*)?['"]([^'"]*\/\/[^'"]*)['"]\)?/g,
    // UFT VBScript: m_xpath_xxx = "..."
    /([A-Za-z0-9_]+)\s*=\s*"([^"]*\/\/[^"]*)"/g,
  ];

  for (const re of namedPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      addElement(m[1], m[2], 90);
    }
  }

  // 2. Inline By.id / By.name / getByTestId / getByPlaceholder / locator('xpath=...')
  const inlineConverts: Array<{ regex: RegExp; toXpath: (m: RegExpExecArray) => { name: string; xpath: string } }> = [
    {
      regex: /By\.id\(\s*['"]([^'"]+)['"]\s*\)/g,
      toXpath: (m) => ({ name: m[1], xpath: `//*[@id='${m[1]}']` }),
    },
    {
      regex: /By\.name\(\s*['"]([^'"]+)['"]\s*\)/g,
      toXpath: (m) => ({ name: m[1], xpath: `//*[@name='${m[1]}']` }),
    },
    {
      regex: /getByTestId\(\s*['"]([^'"]+)['"]\s*\)/g,
      toXpath: (m) => ({ name: m[1], xpath: `//*[@data-testid='${m[1]}']` }),
    },
    {
      regex: /getByPlaceholder\(\s*['"]([^'"]+)['"]\s*\)/g,
      toXpath: (m) => ({ name: m[1], xpath: `//*[@placeholder='${m[1]}']` }),
    },
    {
      regex: /locator\(\s*['"`]xpath=([^'"`]+)['"`]\s*\)/g,
      toXpath: (m) => ({ name: `locator${elements.length + 1}`, xpath: m[1] }),
    },
  ];

  for (const item of inlineConverts) {
    let m: RegExpExecArray | null;
    while ((m = item.regex.exec(code)) !== null) {
      const { name, xpath } = item.toXpath(m);
      addElement(name, xpath, 86);
    }
  }

  // 3. Extract existing Gherkin step annotations if present in sourceCode
  const extractedSteps: string[] = [];
  const stepRegex = /@(Given|When|Then|And|given|when|then)\(\s*['"]([^'"]+)['"]\s*\)|(?:Given|When|Then)\(\s*['"]([^'"]+)['"]/g;
  let sm: RegExpExecArray | null;
  while ((sm = stepRegex.exec(code)) !== null) {
    const kw = (sm[1] || 'When').charAt(0).toUpperCase() + (sm[1] || 'When').slice(1).toLowerCase();
    const pat = (sm[2] || sm[3] || '').replace(/\{string\}|\{arg\d+\}/g, '"sampleValue"');
    if (pat) extractedSteps.push(`    ${kw} ${pat}`);
  }

  // If no step annotations found, synthesize clean BDD steps from discovered elements
  if (extractedSteps.length === 0) {
    extractedSteps.push(`    Given user navigates to "${url}"`);
    for (const el of elements) {
      if (el.category === 'input' || el.category === 'textarea') {
        extractedSteps.push(`    When user enters "sample_${el.name}" in ${el.name}`);
      } else if (el.category === 'password') {
        extractedSteps.push(`    And user enters "Secret@123" in ${el.name}`);
      } else if (el.category === 'select') {
        extractedSteps.push(`    And user selects "Option 1" from ${el.name}`);
      } else if (el.category === 'checkbox' || el.category === 'radio') {
        extractedSteps.push(`    And user checks ${el.name}`);
      } else if (el.category === 'button' || el.category === 'link') {
        extractedSteps.push(`    And user clicks ${el.name}`);
      } else {
        extractedSteps.push(`    Then user should see ${el.name}`);
      }
    }
  }

  const syntheticFeatureText = `Feature: ${pageName.replace(/Page$/, '')} Automation
  Converted flexibly from ${detectedSource} to ${req.targetTool}

  Scenario: Converted ${pageName} Flow
${extractedSteps.join('\n')}
`;

  const page: AnalyzedPage = {
    url,
    title: pageName,
    pageName,
    fetchMethod: 'html-snapshot',
    elements,
    formsCount: 1,
    linksCount: elements.filter((e) => e.category === 'link').length,
    discoveredLinks: [],
    analyzedAt: new Date().toISOString(),
    warnings: elements.length === 0 ? ['No XPath/locator expressions detected in source snippet; generated scaffold.'] : [],
  };

  return { detectedSource, page, syntheticFeatureText };
}
