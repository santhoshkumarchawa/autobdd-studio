import { JSDOM } from 'jsdom';
import { AnalyzedElement, ElementCategory, XPathCandidate } from '../../shared/types.js';

const DYNAMIC_ID_PATTERNS = [
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^:r[0-9a-z]+:$/i, // React useId
  /^ember\d+$/i,
  /^mui-\d+$/i,
  /^ng-tns-c\d+/i,
  /^mat-(input|select|checkbox|radio|button)-\d+$/i,
  /^ext-gen\d+$/i,
  /^yui_\d+/i,
  /\d{5,}/, // 5+ consecutive digits
  /^css-[a-z0-9]{5,}$/i,
  /^sc-[a-zA-Z]{5,}$/,
];

const SENSITIVE_FIELD_REGEX =
  /(password|passwd|passcode|pwd|secret|token|api[-_]?key|apikey|ssn|social[-_]?security|cvv|cvc|pin[-_]?code|credit[-_]?card|card[-_]?number|auth[-_]?code|otp|private[-_]?key|dob|birth)/i;

export function isDynamicValue(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return DYNAMIC_ID_PATTERNS.some((re) => re.test(trimmed));
}

export function escapeXPathLiteral(str: string): string {
  if (!str.includes("'")) {
    return `'${str}'`;
  }
  if (!str.includes('"')) {
    return `"${str}"`;
  }
  const parts = str.split("'").map((part) => `'${part}'`);
  return `concat(${parts.join(`, "'", `)})`;
}

export function toCamelCase(raw: string): string {
  const cleaned = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return 'element';
  const joined = cleaned
    .map((word, idx) => {
      const lower = word.toLowerCase();
      return idx === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
  return /^[0-9]/.test(joined) ? `el${joined}` : joined;
}

export function toPascalCase(raw: string): string {
  const camel = toCamelCase(raw);
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

export function derivePageName(url: string, title?: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg !== 'index.html' && lastSeg !== 'index.htm') {
      const base = lastSeg.replace(/\.(html|htm|php|aspx|jsp)$/i, '');
      return `${toPascalCase(base)}Page`;
    }
    if (title && title.trim()) {
      const shortTitle = title.trim().split(/[-|–:]/)[0].trim();
      if (shortTitle.length > 0 && shortTitle.length <= 32) {
        return `${toPascalCase(shortTitle)}Page`;
      }
    }
    const hostParts = parsed.hostname.replace(/^www\./, '').split('.');
    return `${toPascalCase(hostParts[0] || 'Home')}Page`;
  } catch {
    if (title && title.trim()) {
      return `${toPascalCase(title.trim().slice(0, 28))}Page`;
    }
    return 'HomePage';
  }
}

function classifyElement(el: Element): ElementCategory {
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute('type') || '').toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  const cls = (el.getAttribute('class') || '').toLowerCase();

  if (tag === 'input') {
    if (type === 'password') return 'password';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
    if (type === 'hidden') return 'other';
    return 'input';
  }
  if (tag === 'textarea') return 'textarea';
  if (tag === 'select') return 'select';
  if (tag === 'button' || role === 'button') return 'button';
  if (tag === 'a' || role === 'link') return 'link';
  if (tag === 'table' || role === 'table' || role === 'grid') return 'table';
  if (role === 'alert' || role === 'status' || /alert|error|toast|flash|banner|message/.test(cls)) {
    return 'alert';
  }
  if (['h1', 'h2', 'h3', 'h4', 'p', 'span', 'div', 'label'].includes(tag)) {
    return 'text';
  }
  return 'other';
}

function suffixForCategory(category: ElementCategory): string {
  switch (category) {
    case 'password':
    case 'input':
    case 'textarea':
      return 'Input';
    case 'button':
      return 'Button';
    case 'link':
      return 'Link';
    case 'select':
      return 'Dropdown';
    case 'checkbox':
      return 'Checkbox';
    case 'radio':
      return 'Radio';
    case 'alert':
      return 'Alert';
    case 'table':
      return 'Table';
    case 'text':
      return 'Text';
    default:
      return 'Element';
  }
}

function getLabelText(el: Element, doc: Document): string | undefined {
  const id = el.getAttribute('id');
  if (id) {
    const escapedId = id.replace(/"/g, '\\"');
    const explicit = doc.querySelector(`label[for="${escapedId}"]`);
    if (explicit?.textContent?.trim()) {
      return explicit.textContent.trim().replace(/\s+/g, ' ');
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent?.trim()) {
    // Exclude text from nested option/select if any, keep concise
    const clone = wrappingLabel.cloneNode(true) as Element;
    clone.querySelectorAll('input,select,textarea,button').forEach((c) => c.remove());
    const txt = clone.textContent?.trim().replace(/\s+/g, ' ');
    if (txt) return txt;
  }
  const ariaLabelledBy = el.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    const target = doc.getElementById(ariaLabelledBy.split(/\s+/)[0]);
    if (target?.textContent?.trim()) {
      return target.textContent.trim().replace(/\s+/g, ' ');
    }
  }
  return undefined;
}

function selectNodesByXPath(xpathExpr: string, doc: Document): Node[] {
  const win = doc.defaultView;
  if (!win || typeof doc.evaluate !== 'function') return [];
  const snap = doc.evaluate(xpathExpr, doc, null, win.XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  const nodes: Node[] = [];
  for (let i = 0; i < snap.snapshotLength; i++) {
    const item = snap.snapshotItem(i);
    if (item) nodes.push(item);
  }
  return nodes;
}

function countXPathMatches(xpathExpr: string, doc: Document): number {
  try {
    return selectNodesByXPath(xpathExpr, doc).length;
  } catch {
    return 0;
  }
}

function verifyMatchesTarget(xpathExpr: string, targetEl: Element, doc: Document): { matches: number; includesTarget: boolean } {
  try {
    const result = selectNodesByXPath(xpathExpr, doc);
    const includesTarget = result.some((node) => node === targetEl);
    return { matches: result.length, includesTarget };
  } catch {
    return { matches: 0, includesTarget: false };
  }
}

function buildXPathCandidates(el: Element, doc: Document): XPathCandidate[] {
  const tag = el.tagName.toLowerCase();
  const candidates: XPathCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (expr: string, strategy: string, baseScore: number, isDynamicWarning = false) => {
    if (!expr || seen.has(expr)) return;
    seen.add(expr);
    const { matches, includesTarget } = verifyMatchesTarget(expr, el, doc);
    if (!includesTarget || matches === 0) return;

    const isUnique = matches === 1;
    let score = baseScore;
    if (!isUnique) {
      score = Math.max(20, baseScore - Math.min(40, (matches - 1) * 12));
    }
    if (isDynamicWarning) {
      score = Math.max(15, score - 30);
    }
    candidates.push({
      xpath: expr,
      strategy,
      score,
      matches,
      isUnique,
      isDynamicWarning,
    });
  };

  // 1. Dedicated test attributes
  for (const attr of ['data-testid', 'data-test', 'data-cy', 'data-qa', 'data-automation-id']) {
    const val = el.getAttribute(attr);
    if (val && val.trim()) {
      pushCandidate(`//${tag}[@${attr}=${escapeXPathLiteral(val.trim())}]`, `Test Attribute (${attr})`, 100);
      pushCandidate(`//*[@${attr}=${escapeXPathLiteral(val.trim())}]`, `Global Test Attribute (${attr})`, 98);
    }
  }

  // 2. Stable ID
  const id = el.getAttribute('id');
  if (id && id.trim()) {
    const dynamic = isDynamicValue(id);
    pushCandidate(
      `//${tag}[@id=${escapeXPathLiteral(id.trim())}]`,
      dynamic ? 'ID Attribute (Dynamic Warning)' : 'Unique ID Attribute',
      96,
      dynamic
    );
  }

  // 3. Name attribute
  const name = el.getAttribute('name');
  if (name && name.trim()) {
    const dynamic = isDynamicValue(name);
    pushCandidate(`//${tag}[@name=${escapeXPathLiteral(name.trim())}]`, 'Name Attribute', 92, dynamic);
  }

  // 4. Accessibility & UX attributes
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) {
    pushCandidate(`//${tag}[@aria-label=${escapeXPathLiteral(ariaLabel.trim())}]`, 'ARIA Label', 90);
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) {
    pushCandidate(`//${tag}[@placeholder=${escapeXPathLiteral(placeholder.trim())}]`, 'Placeholder Attribute', 86);
  }

  const titleAttr = el.getAttribute('title');
  if (titleAttr && titleAttr.trim()) {
    pushCandidate(`//${tag}[@title=${escapeXPathLiteral(titleAttr.trim())}]`, 'Title Attribute', 82);
  }

  // 5. Associated <label>
  const labelText = getLabelText(el, doc);
  if (labelText && labelText.length <= 60) {
    if (id && !isDynamicValue(id)) {
      pushCandidate(
        `//${tag}[@id=//label[normalize-space(.)=${escapeXPathLiteral(labelText)}]/@for]`,
        'Explicit Label Relation',
        87
      );
    }
    pushCandidate(
      `//label[normalize-space(.)=${escapeXPathLiteral(labelText)}]/following::${tag}[1]`,
      'Following Label Anchor',
      83
    );
  }

  // 6. Visible text (buttons, links, alerts, headings)
  const rawText = el.textContent?.trim().replace(/\s+/g, ' ');
  if (rawText && rawText.length > 0 && rawText.length <= 60) {
    if (['button', 'a', 'label', 'h1', 'h2', 'h3', 'h4', 'span', 'p', 'div'].includes(tag) || el.getAttribute('role')) {
      pushCandidate(`//${tag}[normalize-space(.)=${escapeXPathLiteral(rawText)}]`, 'Normalized Exact Text', 88);
      if (rawText.length > 6) {
        pushCandidate(`//${tag}[contains(normalize-space(.), ${escapeXPathLiteral(rawText)})]`, 'Contains Text', 76);
      }
    }
  }

  // 7. Input type + value/href
  const type = el.getAttribute('type');
  const value = el.getAttribute('value');
  if (tag === 'input' && type && value && value.trim()) {
    pushCandidate(
      `//input[@type=${escapeXPathLiteral(type)} and @value=${escapeXPathLiteral(value.trim())}]`,
      'Input Type + Value',
      85
    );
  }
  const href = el.getAttribute('href');
  if (tag === 'a' && href && href.trim() && href.trim() !== '#') {
    pushCandidate(`//a[@href=${escapeXPathLiteral(href.trim())}]`, 'Link Href', 80);
  }

  // 8. Role + attributes / Anchored parent container
  const role = el.getAttribute('role');
  if (role && ariaLabel) {
    pushCandidate(
      `//*[@role=${escapeXPathLiteral(role)} and @aria-label=${escapeXPathLiteral(ariaLabel.trim())}]`,
      'Role + ARIA Label',
      85
    );
  }

  // Anchor to nearest identifiable form or container
  const form = el.closest('form, [role="dialog"], [role="main"], section, nav');
  if (form && form !== el) {
    const formId = form.getAttribute('id');
    const formName = form.getAttribute('name');
    let anchor = '';
    if (formId && !isDynamicValue(formId)) {
      anchor = `//${form.tagName.toLowerCase()}[@id=${escapeXPathLiteral(formId)}]`;
    } else if (formName && !isDynamicValue(formName)) {
      anchor = `//${form.tagName.toLowerCase()}[@name=${escapeXPathLiteral(formName)}]`;
    }
    if (anchor) {
      if (type) {
        pushCandidate(`${anchor}//${tag}[@type=${escapeXPathLiteral(type)}]`, 'Container-Anchored Type', 79);
      }
      if (placeholder) {
        pushCandidate(
          `${anchor}//${tag}[@placeholder=${escapeXPathLiteral(placeholder.trim())}]`,
          'Container-Anchored Placeholder',
          84
        );
      }
      if (rawText && rawText.length <= 50) {
        pushCandidate(
          `${anchor}//${tag}[normalize-space(.)=${escapeXPathLiteral(rawText)}]`,
          'Container-Anchored Text',
          83
        );
      }
    }
  }

  // 9. Class attribute fallback (filter out utility/dynamic classes)
  const cls = el.getAttribute('class');
  if (cls) {
    const stableClasses = cls
      .split(/\s+/)
      .map((c) => c.trim())
      .filter((c) => c.length > 2 && !isDynamicValue(c) && !/^(w-|h-|p-|m-|px-|py-|mx-|my-|text-|bg-|flex|grid|block|inline|btn$)/.test(c));
    if (stableClasses.length > 0) {
      pushCandidate(
        `//${tag}[contains(concat(' ', normalize-space(@class), ' '), ${escapeXPathLiteral(` ${stableClasses[0]} `)})]`,
        'Stable Semantic Class',
        66
      );
    }
  }

  // 10. If best candidate is still not unique, create an indexed XPath guaranteed unique
  const hasUnique = candidates.some((c) => c.isUnique);
  if (!hasUnique && candidates.length > 0) {
    const bestBase = [...candidates].sort((a, b) => b.score - a.score)[0];
    try {
      const allMatched = selectNodesByXPath(bestBase.xpath, doc);
      const idx = allMatched.findIndex((n) => n === el);
      if (idx >= 0) {
        pushCandidate(`(${bestBase.xpath})[${idx + 1}]`, `Indexed (${bestBase.strategy})`, 58, true);
      }
    } catch {
      // Ignore invalid
    }
  }

  // Sort by: unique first, then score descending
  return candidates.sort((a, b) => {
    if (a.isUnique !== b.isUnique) return a.isUnique ? -1 : 1;
    return b.score - a.score;
  });
}

function detectSensitivity(
  category: ElementCategory,
  hints: (string | undefined)[]
): { isSensitive: boolean; reason?: string } {
  if (category === 'password') {
    return { isSensitive: true, reason: 'Password input field' };
  }
  for (const h of hints) {
    if (!h) continue;
    const match = h.match(SENSITIVE_FIELD_REGEX);
    if (match) {
      return { isSensitive: true, reason: `Matches sensitive keyword "${match[1]}"` };
    }
  }
  return { isSensitive: false };
}

export function analyzeHtmlDom(html: string, url: string): {
  title: string;
  pageName: string;
  elements: AnalyzedElement[];
  formsCount: number;
  linksCount: number;
  discoveredLinks: string[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const dom = new JSDOM(html, { url: url || 'https://example.com' });
  const doc = dom.window.document;

  const title = doc.title?.trim() || '';
  const pageName = derivePageName(url, title);
  const formsCount = doc.querySelectorAll('form').length;
  const allLinks = Array.from(doc.querySelectorAll('a[href]'));
  const linksCount = allLinks.length;

  const discoveredLinks: string[] = [];
  try {
    const baseOrigin = new URL(url).origin;
    const seenUrls = new Set<string>([url]);
    for (const a of allLinks) {
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) continue;
      try {
        const resolved = new URL(href, url).toString();
        if (resolved.startsWith(baseOrigin) && !seenUrls.has(resolved)) {
          seenUrls.add(resolved);
          discoveredLinks.push(resolved);
        }
      } catch {
        // ignore invalid href
      }
    }
  } catch {
    // ignore invalid base url
  }

  const candidateSelector = [
    'input:not([type="hidden"])',
    'textarea',
    'select',
    'button',
    'a[href]',
    '[role="button"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="checkbox"]',
    '[role="alert"]',
    '[data-testid]',
    '[data-test]',
    '[data-cy]',
    'h1',
    'h2',
    '.alert',
    '.error',
    '.error-message',
    '.toast',
    'table',
  ].join(', ');

  const rawElements = Array.from(doc.querySelectorAll(candidateSelector));
  const usedNames = new Map<string, number>();
  const analyzed: AnalyzedElement[] = [];

  for (let i = 0; i < rawElements.length; i++) {
    const el = rawElements[i];
    const tag = el.tagName.toLowerCase();
    // Skip empty invisible wrappers or decorative divs without attributes/text
    const textContent = el.textContent?.trim().replace(/\s+/g, ' ');
    const ariaLabel = el.getAttribute('aria-label')?.trim();
    const placeholder = el.getAttribute('placeholder')?.trim();
    const domId = el.getAttribute('id')?.trim();
    const domName = el.getAttribute('name')?.trim();
    const dataTestId =
      el.getAttribute('data-testid')?.trim() ||
      el.getAttribute('data-test')?.trim() ||
      el.getAttribute('data-cy')?.trim() ||
      el.getAttribute('data-qa')?.trim();

    if (
      (tag === 'div' || tag === 'span') &&
      !el.getAttribute('role') &&
      !dataTestId &&
      !el.className.match(/alert|error|toast|message|btn/i)
    ) {
      continue;
    }

    const category = classifyElement(el);
    const label = getLabelText(el, doc);
    const candidates = buildXPathCandidates(el, doc);
    if (candidates.length === 0) continue;

    const best = candidates[0];

    // Derive clean semantic identifier
    const baseRaw =
      label ||
      ariaLabel ||
      placeholder ||
      dataTestId ||
      domName ||
      (!isDynamicValue(domId) ? domId : undefined) ||
      (textContent && textContent.length <= 30 ? textContent : undefined) ||
      `${tag}${i + 1}`;

    let baseCamel = toCamelCase(baseRaw);
    const suffix = suffixForCategory(category);
    if (!baseCamel.toLowerCase().endsWith(suffix.toLowerCase())) {
      baseCamel = `${baseCamel}${suffix}`;
    }

    const prevCount = usedNames.get(baseCamel) || 0;
    usedNames.set(baseCamel, prevCount + 1);
    const uniqueName = prevCount === 0 ? baseCamel : `${baseCamel}${prevCount + 1}`;

    const displayName =
      label || ariaLabel || placeholder || (textContent && textContent.length <= 36 ? textContent : '') || uniqueName;

    const { isSensitive, reason } = detectSensitivity(category, [
      label,
      ariaLabel,
      placeholder,
      domName,
      domId,
      dataTestId,
    ]);

    analyzed.push({
      id: `${pageName}_${uniqueName}`,
      name: uniqueName,
      displayName,
      tagName: tag,
      inputType: el.getAttribute('type') || undefined,
      role: el.getAttribute('role') || undefined,
      category,
      label,
      placeholder,
      textContent: textContent ? textContent.slice(0, 100) : undefined,
      ariaLabel,
      dataTestId,
      domId,
      domName,
      href: el.getAttribute('href') || undefined,
      primaryXpath: best.xpath,
      xpathScore: best.score,
      isUnique: best.isUnique,
      isSensitive,
      sensitivityReason: reason,
      alternatives: candidates.slice(0, 5),
      pageName,
      pageUrl: url,
    });
  }

  if (analyzed.length === 0) {
    warnings.push(
      'No interactive elements were detected in the HTML. If this is a client-rendered SPA, use Live Browser mode or paste the rendered DOM snapshot.'
    );
  }

  return {
    title,
    pageName,
    elements: analyzed,
    formsCount,
    linksCount,
    discoveredLinks: discoveredLinks.slice(0, 12),
    warnings,
  };
}

export function validateXPathOnHtml(html: string, xpathExpr: string): { valid: boolean; matches: number; error?: string } {
  try {
    const dom = new JSDOM(html);
    const matches = countXPathMatches(xpathExpr, dom.window.document);
    return { valid: true, matches };
  } catch (err) {
    return { valid: false, matches: 0, error: err instanceof Error ? err.message : 'Invalid XPath' };
  }
}
