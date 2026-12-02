import { AnalyzedElement, AnalyzedPage, ParsedFeature, ParsedStep } from '../../shared/types.js';
import { toCamelCase, toPascalCase } from '../analyzer/xpathEngine.js';

export interface UniqueStepPattern {
  pattern: string;
  keyword: 'Given' | 'When' | 'Then';
  action: ParsedStep['action'];
  paramNames: string[];
  matchedElement?: AnalyzedElement;
  matchedPageName?: string;
  sampleStep: ParsedStep;
}

export function collectUniqueStepPatterns(
  feature: ParsedFeature,
  pages: AnalyzedPage[]
): UniqueStepPattern[] {
  const elementMap = new Map(pages.flatMap((p) => p.elements).map((e) => [e.id, e]));
  const allSteps = [
    ...feature.backgroundSteps,
    ...feature.scenarios.flatMap((s) => s.steps),
  ];

  const seen = new Map<string, UniqueStepPattern>();
  for (const step of allSteps) {
    if (seen.has(step.stepPattern)) continue;
    const paramNames = step.params.map((p, idx) =>
      p.placeholderName ? toCamelCase(p.placeholderName) : toCamelCase(p.testDataKey || `arg${idx + 1}`)
    );
    // Ensure unique parameter names inside the same step signature
    const used = new Set<string>();
    const uniqueParamNames = paramNames.map((n, idx) => {
      let name = n || `arg${idx + 1}`;
      while (used.has(name)) {
        name = `${name}${idx + 1}`;
      }
      used.add(name);
      return name;
    });

    const el = step.matchedElementId ? elementMap.get(step.matchedElementId) : undefined;
    seen.set(step.stepPattern, {
      pattern: step.stepPattern,
      keyword: step.effectiveKeyword,
      action: step.action,
      paramNames: uniqueParamNames,
      matchedElement: el,
      matchedPageName: el?.pageName || step.matchedPageName || pages[0]?.pageName || 'HomePage',
      sampleStep: step,
    });
  }

  return Array.from(seen.values());
}

export function escapeStringDouble(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function escapeStringSingle(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function escapeVbString(str: string): string {
  return str.replace(/"/g, '""');
}

export function buildFeatureSlug(featureName: string): string {
  const slug = toCamelCase(featureName);
  return slug || 'applicationFeature';
}

export function buildFeaturePascal(featureName: string): string {
  return toPascalCase(featureName) || 'ApplicationFeature';
}

export function formatCucumberRegexFromPattern(pattern: string): string {
  // Convert Cucumber {string} to regex capture group for Behave/regex-based runners
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return '^' + escaped.replace(/\\\{string\\\}/g, '"([^"]*)"') + '$';
}

export function formatBehavePattern(pattern: string): string {
  let idx = 0;
  return pattern.replace(/\{string\}/g, () => `{arg${++idx}}`);
}
