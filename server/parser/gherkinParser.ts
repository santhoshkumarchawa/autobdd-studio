import {
  AnalyzedElement,
  AnalyzedPage,
  ParsedFeature,
  ParsedScenario,
  ParsedStep,
  ScenarioExamples,
  StepAction,
  StepParam,
} from '../../shared/types.js';
import { toCamelCase } from '../analyzer/xpathEngine.js';

const STEP_KEYWORDS = ['Given', 'When', 'Then', 'And', 'But', '*'] as const;

const SENSITIVE_HINT_REGEX =
  /(password|passwd|passcode|pwd|secret|token|api[-_]?key|ssn|cvv|pin|credit|card|otp|auth)/i;

const SYNONYMS: Record<string, string[]> = {
  username: ['user', 'email', 'login', 'userid', 'account'],
  email: ['mail', 'username', 'user'],
  password: ['pass', 'pwd', 'passcode', 'secret'],
  login: ['signin', 'sign', 'authenticate', 'submit', 'enter'],
  signin: ['login', 'submit', 'auth'],
  submit: ['save', 'send', 'confirm', 'continue', 'next', 'login', 'register'],
  search: ['find', 'query', 'lookup', 'filter'],
  error: ['alert', 'warning', 'invalid', 'failure', 'message', 'banner'],
  logout: ['signout', 'exit', 'leave'],
  country: ['nation', 'region'],
  agree: ['terms', 'accept', 'consent', 'checkbox'],
};

function tokenize(str: string): string[] {
  return str
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1 && !['the', 'on', 'in', 'to', 'at', 'of', 'for', 'with', 'field', 'box', 'button', 'link', 'page', 'user', 'clicks', 'click', 'enters', 'enter', 'types', 'type', 'sees', 'see', 'should', 'be', 'is', 'visible', 'displayed', 'into', 'from', 'as', 'an', 'and'].includes(w));
}

function inferStepAction(text: string, effectiveKeyword: 'Given' | 'When' | 'Then'): StepAction {
  const lower = text.toLowerCase();

  if (/\b(navigates?|opens?|go to|goes to|visits?|launch(?:es)?|am on|is on|loads?)\b/.test(lower) && !/\bbutton|link|tab\b/.test(lower)) {
    return 'navigate';
  }
  if (/\b(enters?|types?|inputs?|fills?|writes?|provides?|sets?)\b/.test(lower)) {
    return 'type';
  }
  if (/\b(selects?|chooses?|picks?|dropdown)\b/.test(lower)) {
    return 'select';
  }
  if (/\b(unchecks?|deselects?)\b/.test(lower)) {
    return 'uncheck';
  }
  if (/\b(checks?|ticks?|toggles?)\b/.test(lower)) {
    return 'check';
  }
  if (/\b(hovers?|mouse over|moves? to)\b/.test(lower)) {
    return 'hover';
  }
  if (/\b(clears?|empties|empty|erases?)\b/.test(lower)) {
    return 'clear';
  }
  if (/\b(clicks?|press(?:es)?|taps?|submits?|hits?|follows?)\b/.test(lower)) {
    return 'click';
  }
  if (/\b(url)\b/.test(lower) && /\b(should|verify|expect|contain|match|be)\b/.test(lower)) {
    return 'assertUrl';
  }
  if (/\b(title)\b/.test(lower) && /\b(should|verify|expect|contain|match|be)\b/.test(lower)) {
    return 'assertTitle';
  }
  if (effectiveKeyword === 'Then' || /\b(verify|assert|expect|should|see|displayed|visible|shown|appears|present|contain|message|error)\b/.test(lower)) {
    if (/\b(text|message|contain|say|read|equal|value)\b/.test(lower) || /"[^"]+"/.test(text)) {
      return 'assertText';
    }
    return 'assertVisible';
  }
  if (/\b(wait|pause)\b/.test(lower)) {
    return 'wait';
  }
  return 'custom';
}

function extractStepParams(text: string): { params: StepParam[]; strippedText: string; stepPattern: string } {
  const params: StepParam[] = [];
  let pattern = text;

  // Match "quoted" or <outlineParam>
  const tokenRegex = /"([^"]*)"|'([^']*)'|<([^>]+)>/g;
  let match: RegExpExecArray | null;
  const piecesToRemove: string[] = [];

  while ((match = tokenRegex.exec(text)) !== null) {
    const raw = match[0];
    const isOutlinePlaceholder = Boolean(match[3]);
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    const isSensitive =
      SENSITIVE_HINT_REGEX.test(text) || SENSITIVE_HINT_REGEX.test(value);

    params.push({
      raw,
      value,
      isOutlinePlaceholder,
      placeholderName: isOutlinePlaceholder ? toCamelCase(value) : undefined,
      isSensitive,
    });
    piecesToRemove.push(raw);
  }

  // Build Cucumber expression pattern
  pattern = text
    .replace(/"([^"]*)"/g, '{string}')
    .replace(/'([^']*)'/g, '{string}')
    .replace(/<([^>]+)>/g, '{string}');

  let strippedText = text;
  for (const piece of piecesToRemove) {
    strippedText = strippedText.replace(piece, ' ');
  }

  return { params, strippedText, stepPattern: pattern };
}

function matchElementForStep(
  stepText: string,
  strippedText: string,
  action: StepAction,
  elements: AnalyzedElement[]
): { element?: AnalyzedElement; confidence: number } {
  if (action === 'navigate' || action === 'assertUrl' || action === 'assertTitle' || action === 'wait') {
    return { confidence: 1 };
  }
  if (elements.length === 0) return { confidence: 0 };

  const stepTokens = tokenize(strippedText.length > 3 ? strippedText : stepText);
  if (stepTokens.length === 0) return { confidence: 0 };

  // Expand tokens with synonyms
  const expandedStepTokens = new Set<string>(stepTokens);
  for (const t of stepTokens) {
    for (const syn of SYNONYMS[t] || []) {
      expandedStepTokens.add(syn);
    }
  }

  let bestEl: AnalyzedElement | undefined;
  let bestScore = 0;

  for (const el of elements) {
    const elHaystack = [
      el.name,
      el.displayName,
      el.label,
      el.placeholder,
      el.ariaLabel,
      el.dataTestId,
      el.domId,
      el.domName,
      el.textContent,
    ]
      .filter(Boolean)
      .join(' ');
    const elTokens = new Set(tokenize(elHaystack));
    if (elTokens.size === 0) continue;

    let matches = 0;
    for (const st of expandedStepTokens) {
      if (elTokens.has(st)) {
        matches += stepTokens.includes(st) ? 2 : 1;
      } else {
        for (const et of elTokens) {
          if (et.includes(st) || st.includes(et)) {
            matches += 0.8;
            break;
          }
        }
      }
    }

    if (matches === 0) continue;

    let categoryBonus = 0;
    if (action === 'type' || action === 'clear') {
      if (['input', 'password', 'textarea'].includes(el.category)) categoryBonus += 1.5;
      else categoryBonus -= 1;
    } else if (action === 'click') {
      if (['button', 'link'].includes(el.category)) categoryBonus += 1.5;
    } else if (action === 'select') {
      if (el.category === 'select') categoryBonus += 2;
    } else if (action === 'check' || action === 'uncheck') {
      if (el.category === 'checkbox' || el.category === 'radio') categoryBonus += 2;
    } else if (action === 'assertVisible' || action === 'assertText') {
      if (['alert', 'text', 'table', 'button', 'link'].includes(el.category)) categoryBonus += 1;
    }

    const score = matches + categoryBonus;
    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  if (!bestEl || bestScore < 1.2) {
    return { confidence: 0 };
  }

  const normalizedConfidence = Math.min(0.99, Number((bestScore / (stepTokens.length * 2 + 1.5)).toFixed(2)));
  return { element: bestEl, confidence: Math.max(0.4, normalizedConfidence) };
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const clean = inner.endsWith('|') ? inner.slice(0, -1) : inner;
  return clean.split('|').map((cell) => cell.trim());
}

export function parseFeatureFile(featureText: string, pages: AnalyzedPage[]): ParsedFeature {
  const allElements = pages.flatMap((p) => p.elements);
  const lines = featureText.replace(/\r\n/g, '\n').split('\n');

  let featureName = 'Application Feature';
  const descLines: string[] = [];
  const featureTags: string[] = [];
  const backgroundSteps: ParsedStep[] = [];
  const scenarios: ParsedScenario[] = [];

  let pendingTags: string[] = [];
  let inFeatureHeader = false;
  let mode: 'none' | 'background' | 'scenario' | 'examples' = 'none';
  let currentScenario: ParsedScenario | null = null;
  let currentExamples: ScenarioExamples | null = null;
  let lastEffectiveKeyword: 'Given' | 'When' | 'Then' = 'Given';
  let lastStep: ParsedStep | null = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('@')) {
      const tags = line.split(/\s+/).filter((t) => t.startsWith('@'));
      pendingTags.push(...tags);
      continue;
    }

    if (/^Feature:/i.test(line)) {
      featureName = line.replace(/^Feature:\s*/i, '').trim() || 'Application Feature';
      featureTags.push(...pendingTags);
      pendingTags = [];
      inFeatureHeader = true;
      mode = 'none';
      continue;
    }

    if (/^Background:/i.test(line)) {
      inFeatureHeader = false;
      mode = 'background';
      lastEffectiveKeyword = 'Given';
      lastStep = null;
      continue;
    }

    if (/^Scenario Outline:|^Scenario Template:/i.test(line)) {
      inFeatureHeader = false;
      const name = line.replace(/^Scenario (?:Outline|Template):\s*/i, '').trim();
      currentScenario = {
        name: name || `Scenario ${scenarios.length + 1}`,
        tags: [...pendingTags],
        isOutline: true,
        steps: [],
        examples: [],
      };
      pendingTags = [];
      scenarios.push(currentScenario);
      mode = 'scenario';
      lastEffectiveKeyword = 'Given';
      lastStep = null;
      continue;
    }

    if (/^Scenario:/i.test(line)) {
      inFeatureHeader = false;
      const name = line.replace(/^Scenario:\s*/i, '').trim();
      currentScenario = {
        name: name || `Scenario ${scenarios.length + 1}`,
        tags: [...pendingTags],
        isOutline: false,
        steps: [],
        examples: [],
      };
      pendingTags = [];
      scenarios.push(currentScenario);
      mode = 'scenario';
      lastEffectiveKeyword = 'Given';
      lastStep = null;
      continue;
    }

    if (/^Examples:/i.test(line)) {
      mode = 'examples';
      currentExamples = { headers: [], rows: [] };
      if (currentScenario) {
        currentScenario.examples.push(currentExamples);
      }
      lastStep = null;
      continue;
    }

    if (line.startsWith('|')) {
      const cells = parseTableRow(line);
      if (mode === 'examples' && currentExamples) {
        if (currentExamples.headers.length === 0) {
          currentExamples.headers = cells;
        } else {
          const rowObj: Record<string, string> = {};
          currentExamples.headers.forEach((h, idx) => {
            rowObj[h] = cells[idx] ?? '';
          });
          currentExamples.rows.push(rowObj);
        }
      } else if (lastStep) {
        if (!lastStep.dataTable) lastStep.dataTable = [];
        lastStep.dataTable.push(cells);
      }
      continue;
    }

    // Check step keyword
    const stepMatch = line.match(/^(Given|When|Then|And|But|\*)\s+(.+)$/i);
    if (stepMatch) {
      inFeatureHeader = false;
      const rawKw = stepMatch[1];
      const keyword = (
        rawKw === '*'
          ? '*'
          : rawKw.charAt(0).toUpperCase() + rawKw.slice(1).toLowerCase()
      ) as ParsedStep['keyword'];

      if (keyword === 'Given' || keyword === 'When' || keyword === 'Then') {
        lastEffectiveKeyword = keyword;
      }

      const text = stepMatch[2].trim();
      const action = inferStepAction(text, lastEffectiveKeyword);
      const { params, strippedText, stepPattern } = extractStepParams(text);
      const { element, confidence } = matchElementForStep(text, strippedText, action, allElements);

      // Assign testDataKey for parameters
      params.forEach((p, idx) => {
        const baseKey = p.placeholderName || (element ? element.name : `param${idx + 1}`);
        p.testDataKey = params.length > 1 && !p.placeholderName ? `${baseKey}_${idx + 1}` : baseKey;
        if (element?.isSensitive) {
          p.isSensitive = true;
        }
      });

      const stepObj: ParsedStep = {
        line: i + 1,
        keyword,
        effectiveKeyword: lastEffectiveKeyword,
        text,
        action,
        params,
        matchedElementId: element?.id,
        matchedElementName: element?.name,
        matchedPageName: element?.pageName,
        confidence,
        stepPattern,
      };

      lastStep = stepObj;
      if (mode === 'background') {
        backgroundSteps.push(stepObj);
      } else if (currentScenario) {
        currentScenario.steps.push(stepObj);
      }
      continue;
    }

    if (inFeatureHeader) {
      descLines.push(line);
    }
  }

  return {
    name: featureName,
    description: descLines.join('\n'),
    tags: featureTags,
    backgroundSteps,
    scenarios,
  };
}
