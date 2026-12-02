import ExcelJS from 'exceljs';
import { AnalyzedElement, AnalyzedPage } from '../../shared/types.js';

export interface ExcelConversionResult {
  featureText: string;
  summary: {
    sheetsProcessed: string[];
    scenariosCount: number;
    outlinesCount: number;
    stepsCount: number;
    testDataRowsCount: number;
  };
}

interface RawRow {
  feature?: string;
  scenario: string;
  tags: string[];
  keyword?: string;
  stepText: string;
  target?: string;
  testData?: string;
  expected?: string;
}

interface StepLine {
  effective: 'Given' | 'When' | 'Then';
  body: string;
}

interface ScenarioDraft {
  name: string;
  tags: string[];
  steps: StepLine[];
  examplesHeaders: string[];
  examplesRows: Record<string, string>[];
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
    if (val instanceof Date) return val.toISOString().split('T')[0];
  }
  return String(val).trim();
}

function parseCsvLines(csvText: string): string[][] {
  const lines = csvText.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normHeaders = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const exact = normHeaders.findIndex((h) => h === alias);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const partial = normHeaders.findIndex((h) => h.includes(alias));
    if (partial >= 0) return partial;
  }
  return -1;
}

function resolveFriendlyTarget(rawTarget: string, elements: AnalyzedElement[]): string {
  if (!rawTarget) return '';
  const lower = rawTarget.toLowerCase();
  const matched = elements.find(
    (el) =>
      el.name.toLowerCase() === lower ||
      el.displayName.toLowerCase() === lower ||
      (el.label && el.label.toLowerCase() === lower)
  );
  return matched ? matched.displayName : rawTarget;
}

function buildStepLinesFromRow(row: RawRow, elements: AnalyzedElement[]): StepLine[] {
  const lines: StepLine[] = [];
  const rawStep = row.stepText.trim();
  const target = resolveFriendlyTarget(row.target || '', elements);
  const data = row.testData?.trim() || '';
  const expected = row.expected?.trim() || '';

  if (rawStep) {
    // Check if row already starts with Given/When/Then/And/But
    const gherkinMatch = rawStep.match(/^(Given|When|Then|And|But)\s+(.+)$/i);
    if (gherkinMatch) {
      const kwRaw = gherkinMatch[1].toLowerCase();
      const effective: StepLine['effective'] =
        kwRaw === 'given' ? 'Given' : kwRaw === 'then' ? 'Then' : 'When';
      let body = gherkinMatch[2].trim();
      if (data && !body.includes(`"${data}"`) && !/<[^>]+>/.test(body)) {
        body = `${body} "${data}"`;
      }
      lines.push({ effective, body });
    } else {
      const lower = `${rawStep} ${row.keyword || ''}`.toLowerCase();
      const quotedData = data ? (/<[^>]+>/.test(data) ? data : `"${data}"`) : '';

      if (/\b(open|navigate|launch|visit|go to|url)\b/.test(lower)) {
        const dest = quotedData || (target ? `the ${target}` : 'the application page');
        lines.push({ effective: 'Given', body: `user navigates to ${dest}` });
      } else if (/\b(enter|type|input|fill|write|provide|set)\b/.test(lower)) {
        const val = quotedData || '"sampleValue"';
        const field = target || rawStep.replace(/^(enter|type|input|fill|write)\s*/i, '').trim() || 'input field';
        lines.push({
          effective: 'When',
          body: `user enters ${val} into ${field}${/field|input|box/i.test(field) ? '' : ' field'}`,
        });
      } else if (/\b(select|choose|pick|dropdown)\b/.test(lower)) {
        const val = quotedData || '"Option 1"';
        const field = target || rawStep.replace(/^(select|choose|pick)\s*/i, '').trim() || 'dropdown';
        lines.push({ effective: 'When', body: `user selects ${val} from ${field}` });
      } else if (/\b(uncheck|deselect)\b/.test(lower)) {
        const field = target || rawStep.replace(/^(uncheck|deselect)\s*/i, '').trim() || 'checkbox';
        lines.push({ effective: 'When', body: `user unchecks ${field}` });
      } else if (/\b(check|tick)\b/.test(lower)) {
        const field = target || rawStep.replace(/^(check|tick)\s*/i, '').trim() || 'checkbox';
        lines.push({ effective: 'When', body: `user checks ${field}` });
      } else if (/\b(click|press|tap|submit)\b/.test(lower)) {
        const btn = target || rawStep.replace(/^(click|press|tap|submit)\s*(on)?\s*/i, '').trim() || 'button';
        lines.push({ effective: 'When', body: `user clicks on ${btn}` });
      } else if (/\b(verify|assert|check|should|expect|see|display)\b/.test(lower)) {
        const val = quotedData ? ` ${quotedData}` : '';
        lines.push({
          effective: 'Then',
          body: target ? `${target} should display${val || ' expected content'}` : `${rawStep}${val}`,
        });
      } else {
        const kwLower = (row.keyword || '').toLowerCase();
        const effective: StepLine['effective'] =
          kwLower === 'given' ? 'Given' : kwLower === 'then' ? 'Then' : 'When';
        const suffix = quotedData ? ` with ${quotedData}` : '';
        const targetPart = target && !rawStep.toLowerCase().includes(target.toLowerCase()) ? ` on ${target}` : '';
        lines.push({ effective, body: `${rawStep}${targetPart}${suffix}` });
      }
    }
  }

  if (expected) {
    const expGherkin = expected.match(/^(Then|And)\s+(.+)$/i);
    if (expGherkin) {
      lines.push({ effective: 'Then', body: expGherkin[2].trim() });
    } else if (/^<[^>]+>$/.test(expected) || (expected.split(/\s+/).length <= 5 && !/\b(should|is|are|display|visible|shown)\b/i.test(expected))) {
      const targetLabel = target || 'page';
      lines.push({ effective: 'Then', body: `${targetLabel} should contain "${expected}"` });
    } else if (/^user\s+/i.test(expected)) {
      lines.push({ effective: 'Then', body: expected });
    } else {
      lines.push({ effective: 'Then', body: expected });
    }
  }

  return lines;
}

function formatGherkinSteps(steps: StepLine[], indent = '    '): string[] {
  let prevEffective: string | null = null;
  return steps.map((st) => {
    const kw = prevEffective === st.effective ? 'And' : st.effective;
    prevEffective = st.effective;
    return `${indent}${kw} ${st.body}`;
  });
}

function consolidateSimilarScenarios(scenarios: ScenarioDraft[]): ScenarioDraft[] {
  // Group scenarios whose parameterized step skeletons are identical
  const groups = new Map<string, { base: ScenarioDraft; items: Array<{ draft: ScenarioDraft; literals: string[] }> }>();

  const skeletonize = (steps: StepLine[]): { skeleton: string; literals: string[] } => {
    const literals: string[] = [];
    const skeleton = steps
      .map((s) => {
        const replaced = s.body.replace(/"([^"]*)"/g, (_, val) => {
          literals.push(val);
          return `"<arg${literals.length}>"`;
        });
        return `${s.effective}:${replaced}`;
      })
      .join('|');
    return { skeleton, literals };
  };

  for (const sc of scenarios) {
    if (sc.examplesRows.length > 0) {
      groups.set(`unique_${groups.size}`, { base: sc, items: [{ draft: sc, literals: [] }] });
      continue;
    }
    const { skeleton, literals } = skeletonize(sc.steps);
    if (literals.length === 0) {
      groups.set(`unique_${groups.size}`, { base: sc, items: [{ draft: sc, literals: [] }] });
      continue;
    }
    const existing = groups.get(skeleton);
    if (existing) {
      existing.items.push({ draft: sc, literals });
    } else {
      groups.set(skeleton, { base: sc, items: [{ draft: sc, literals }] });
    }
  }

  const result: ScenarioDraft[] = [];
  for (const group of groups.values()) {
    if (group.items.length < 2) {
      result.push(group.base);
      continue;
    }
    // Determine which literal indices actually vary across items
    const literalCount = group.items[0].literals.length;
    const varyingMap = new Map<number, string>();
    let paramNum = 1;
    for (let i = 0; i < literalCount; i++) {
      const distinct = new Set(group.items.map((it) => it.literals[i] ?? ''));
      if (distinct.size > 1) {
        varyingMap.set(i, `param${paramNum++}`);
      }
    }

    if (varyingMap.size === 0) {
      result.push(group.base);
      continue;
    }

    const headers = Array.from(varyingMap.values());
    let argIdx = 0;
    const outlinedSteps: StepLine[] = group.base.steps.map((st) => ({
      effective: st.effective,
      body: st.body.replace(/"([^"]*)"/g, (full) => {
        const idx = argIdx++;
        const colName = varyingMap.get(idx);
        return colName ? `"<${colName}>"` : full;
      }),
    }));

    const examplesRows = group.items.map((item) => {
      const row: Record<string, string> = {};
      for (const [idx, colName] of varyingMap.entries()) {
        row[colName] = item.literals[idx] ?? '';
      }
      return row;
    });

    const allTags = Array.from(new Set(group.items.flatMap((it) => it.draft.tags)));
    result.push({
      name: `${group.base.name} (Data-Driven)`,
      tags: allTags,
      steps: outlinedSteps,
      examplesHeaders: headers,
      examplesRows,
    });
  }

  return result;
}

function attachExamplesFromDataSheet(
  scenarios: ScenarioDraft[],
  dataRows: Array<{ scenarioMatch: string; row: Record<string, string> }>,
  dataHeaders: string[]
): void {
  if (dataRows.length === 0 || dataHeaders.length === 0) return;

  for (const sc of scenarios) {
    const matching = dataRows.filter(
      (d) =>
        !d.scenarioMatch ||
        sc.name.toLowerCase().includes(d.scenarioMatch.toLowerCase()) ||
        d.scenarioMatch.toLowerCase().includes(sc.name.toLowerCase())
    );
    if (matching.length === 0) continue;

    // Replace literal quoted values matching first row or column name with <header>
    const firstRow = matching[0].row;
    const usedHeaders = new Set<string>();
    sc.steps = sc.steps.map((st) => {
      const newBody = st.body.replace(/"([^"]*)"/g, (full, literal) => {
        for (const h of dataHeaders) {
          if (firstRow[h] === literal || st.body.toLowerCase().includes(h.toLowerCase())) {
            usedHeaders.add(h);
            return `"<${h}>"`;
          }
        }
        return full;
      });
      return { ...st, body: newBody };
    });

    if (usedHeaders.size > 0) {
      sc.examplesHeaders = dataHeaders.filter((h) => usedHeaders.has(h));
      sc.examplesRows = matching.map((m) => m.row);
    }
  }
}

function extractSharedBackground(scenarios: ScenarioDraft[]): StepLine[] {
  if (scenarios.length < 2) return [];
  const firstStep = scenarios[0].steps[0];
  if (!firstStep || firstStep.effective !== 'Given') return [];

  const allMatch = scenarios.every(
    (sc) => sc.steps[0] && sc.steps[0].effective === 'Given' && sc.steps[0].body === firstStep.body
  );
  if (!allMatch) return [];

  for (const sc of scenarios) {
    sc.steps.shift();
  }
  return [firstStep];
}

function renderFeatureFile(
  featureName: string,
  background: StepLine[],
  scenarios: ScenarioDraft[]
): string {
  const out: string[] = [];
  out.push(`Feature: ${featureName}`);
  out.push(`  Auto-generated from Excel test specification`);
  out.push('');

  if (background.length > 0) {
    out.push('  Background:');
    out.push(...formatGherkinSteps(background));
    out.push('');
  }

  for (const sc of scenarios) {
    if (sc.tags.length > 0) {
      out.push(`  ${sc.tags.join(' ')}`);
    }
    const isOutline = sc.examplesRows.length > 0;
    out.push(`  ${isOutline ? 'Scenario Outline' : 'Scenario'}: ${sc.name}`);
    out.push(...formatGherkinSteps(sc.steps));

    if (isOutline) {
      out.push('');
      out.push('    Examples:');
      out.push(`      | ${sc.examplesHeaders.join(' | ')} |`);
      for (const row of sc.examplesRows) {
        const vals = sc.examplesHeaders.map((h) => (row[h] ?? '').replace(/\|/g, '/'));
        out.push(`      | ${vals.join(' | ')} |`);
      }
    }
    out.push('');
  }

  return out.join('\n').trim() + '\n';
}

export async function convertExcelToFeature(
  input: { buffer?: Buffer; csvText?: string; fileName?: string },
  pages: AnalyzedPage[]
): Promise<ExcelConversionResult> {
  const allElements = pages.flatMap((p) => p.elements);
  const sheetsData: Array<{ name: string; rows: string[][] }> = [];

  if (input.csvText !== undefined) {
    sheetsData.push({
      name: input.fileName || 'CSV_Sheet',
      rows: parseCsvLines(input.csvText),
    });
  } else if (input.buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(input.buffer as unknown as ArrayBuffer);
    workbook.eachSheet((ws) => {
      const matrix: string[][] = [];
      ws.eachRow((row) => {
        const rowCells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          rowCells[colNumber - 1] = cellToString(cell.value);
        });
        if (rowCells.some((c) => c && c.trim() !== '')) {
          matrix.push(rowCells.map((c) => c ?? ''));
        }
      });
      if (matrix.length > 0) {
        sheetsData.push({ name: ws.name, rows: matrix });
      }
    });
  } else {
    throw new Error('Provide an Excel (.xlsx) file or CSV text.');
  }

  if (sheetsData.length === 0) {
    throw new Error('The uploaded workbook/CSV contains no non-empty rows.');
  }

  // Separate primary TestCase sheet from optional TestData/Examples sheet
  let testCaseSheet = sheetsData[0];
  let testDataSheet: { name: string; rows: string[][] } | undefined;

  for (const s of sheetsData) {
    if (/data|example/i.test(s.name) && s !== testCaseSheet) {
      testDataSheet = s;
    } else if (/test|case|step|scenario|bdd/i.test(s.name)) {
      testCaseSheet = s;
    }
  }
  if (!testDataSheet && sheetsData.length > 1) {
    testDataSheet = sheetsData.find((s) => s !== testCaseSheet);
  }

  const tcHeaders = testCaseSheet.rows[0] || [];
  const tcRows = testCaseSheet.rows.slice(1);

  const featureCol = findColumnIndex(tcHeaders, ['feature', 'module', 'suite', 'epic']);
  const scenarioCol = findColumnIndex(tcHeaders, ['scenario', 'test case', 'testcase', 'tc id', 'tc_id', 'test name', 'title']);
  const tagsCol = findColumnIndex(tcHeaders, ['tags', 'tag', 'priority']);
  const kwCol = findColumnIndex(tcHeaders, ['keyword', 'bdd', 'type']);
  const stepCol = findColumnIndex(tcHeaders, ['test step', 'step description', 'step', 'action', 'description', 'steps']);
  const targetCol = findColumnIndex(tcHeaders, ['target', 'element', 'field', 'object', 'control', 'locator']);
  const dataCol = findColumnIndex(tcHeaders, ['test data', 'testdata', 'data', 'input', 'value', 'values']);
  const expectedCol = findColumnIndex(tcHeaders, ['expected result', 'expected', 'assertion', 'verify', 'outcome']);

  let featureName =
    (input.fileName ? input.fileName.replace(/\.(xlsx|xls|csv)$/i, '') : '') || 'Automated Test Suite';

  // Handle pure data-matrix single sheet (no step/action column)
  if (stepCol === -1 && targetCol === -1 && expectedCol === -1) {
    const scenarioNameCol = scenarioCol >= 0 ? scenarioCol : 0;
    const dataHeaders = tcHeaders.filter((_, idx) => idx !== scenarioNameCol);
    const stepsFromCols: StepLine[] = [{ effective: 'Given', body: 'user navigates to the application page' }];
    for (const h of dataHeaders) {
      if (/expected|message|result|status/i.test(h)) {
        stepsFromCols.push({ effective: 'Then', body: `page should contain "<${h}>"` });
      } else {
        stepsFromCols.push({ effective: 'When', body: `user enters "<${h}>" into ${h} field` });
      }
    }
    const examplesRows = tcRows.map((r) => {
      const obj: Record<string, string> = {};
      tcHeaders.forEach((h, idx) => {
        if (idx !== scenarioNameCol) obj[h] = r[idx] ?? '';
      });
      return obj;
    });
    const draft: ScenarioDraft = {
      name: 'Data-Driven Verification',
      tags: ['@data-driven'],
      steps: stepsFromCols,
      examplesHeaders: dataHeaders,
      examplesRows,
    };
    const featureText = renderFeatureFile(featureName, [], [draft]);
    return {
      featureText,
      summary: {
        sheetsProcessed: sheetsData.map((s) => s.name),
        scenariosCount: 1,
        outlinesCount: 1,
        stepsCount: stepsFromCols.length,
        testDataRowsCount: examplesRows.length,
      },
    };
  }

  // Group rows by Scenario
  const scenarioMap = new Map<string, ScenarioDraft>();
  let lastScenarioName = 'Scenario 1';

  for (const row of tcRows) {
    const fVal = featureCol >= 0 ? row[featureCol]?.trim() : '';
    if (fVal && featureName === (input.fileName?.replace(/\.(xlsx|xls|csv)$/i, '') || 'Automated Test Suite')) {
      featureName = fVal;
    }

    const rawScenario = scenarioCol >= 0 ? row[scenarioCol]?.trim() : '';
    const scenarioName = rawScenario || lastScenarioName;
    lastScenarioName = scenarioName;

    const rawTags = tagsCol >= 0 ? row[tagsCol]?.trim() : '';
    const tags = rawTags
      ? rawTags
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((t) => (t.startsWith('@') ? t : `@${t}`))
      : [];

    const rawRow: RawRow = {
      feature: fVal,
      scenario: scenarioName,
      tags,
      keyword: kwCol >= 0 ? row[kwCol]?.trim() : undefined,
      stepText: stepCol >= 0 ? row[stepCol]?.trim() || '' : '',
      target: targetCol >= 0 ? row[targetCol]?.trim() : undefined,
      testData: dataCol >= 0 ? row[dataCol]?.trim() : undefined,
      expected: expectedCol >= 0 ? row[expectedCol]?.trim() : undefined,
    };

    const stepLines = buildStepLinesFromRow(rawRow, allElements);
    if (stepLines.length === 0) continue;

    let draft = scenarioMap.get(scenarioName);
    if (!draft) {
      draft = {
        name: scenarioName,
        tags,
        steps: [],
        examplesHeaders: [],
        examplesRows: [],
      };
      scenarioMap.set(scenarioName, draft);
    } else if (tags.length > 0) {
      draft.tags = Array.from(new Set([...draft.tags, ...tags]));
    }
    draft.steps.push(...stepLines);
  }

  let scenarios = Array.from(scenarioMap.values());

  // Attach optional TestData sheet as Examples
  let testDataRowsCount = 0;
  if (testDataSheet && testDataSheet.rows.length >= 2) {
    const dHeaders = testDataSheet.rows[0];
    const dScenarioCol = findColumnIndex(dHeaders, ['scenario', 'test case', 'testcase', 'tc id']);
    const dataHeaders = dHeaders.filter((_, idx) => idx !== dScenarioCol);
    const dataRows = testDataSheet.rows.slice(1).map((r) => {
      const obj: Record<string, string> = {};
      dHeaders.forEach((h, idx) => {
        if (idx !== dScenarioCol) obj[h] = r[idx] ?? '';
      });
      return {
        scenarioMatch: dScenarioCol >= 0 ? r[dScenarioCol] || '' : '',
        row: obj,
      };
    });
    testDataRowsCount = dataRows.length;
    attachExamplesFromDataSheet(scenarios, dataRows, dataHeaders);
  }

  scenarios = consolidateSimilarScenarios(scenarios);
  const background = extractSharedBackground(scenarios);
  const featureText = renderFeatureFile(featureName, background, scenarios);

  const totalSteps =
    background.length + scenarios.reduce((sum, s) => sum + s.steps.length, 0);
  const outlinesCount = scenarios.filter((s) => s.examplesRows.length > 0).length;

  return {
    featureText,
    summary: {
      sheetsProcessed: sheetsData.map((s) => s.name),
      scenariosCount: scenarios.length,
      outlinesCount,
      stepsCount: totalSteps,
      testDataRowsCount:
        testDataRowsCount ||
        scenarios.reduce((sum, s) => sum + s.examplesRows.length, 0),
    },
  };
}

export async function createSampleExcelBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  const wsCases = wb.addWorksheet('TestCases');
  wsCases.addRow([
    'Feature',
    'Scenario',
    'Tags',
    'Action / Step',
    'Target Element',
    'Test Data',
    'Expected Result',
  ]);
  wsCases.addRow([
    'User Portal Login',
    'Valid Customer Login',
    '@smoke @login',
    'Open application login page',
    'Login Page',
    'https://portal.examplebank.local/login',
    '',
  ]);
  wsCases.addRow([
    'User Portal Login',
    'Valid Customer Login',
    '',
    'Enter username',
    'Username or Email',
    'alice.morgan@example.com',
    '',
  ]);
  wsCases.addRow([
    'User Portal Login',
    'Valid Customer Login',
    '',
    'Enter password',
    'Password',
    'SuperSecret#2026',
    '',
  ]);
  wsCases.addRow([
    'User Portal Login',
    'Valid Customer Login',
    '',
    'Select account type',
    'Account Type',
    'Personal Banking',
    '',
  ]);
  wsCases.addRow([
    'User Portal Login',
    'Valid Customer Login',
    '',
    'Click Sign In button',
    'Sign In',
    '',
    'Invalid credentials provided',
  ]);

  const wsData = wb.addWorksheet('TestData');
  wsData.addRow(['Scenario', 'username', 'password', 'expectedMessage']);
  wsData.addRow([
    'Valid Customer Login',
    'alice.morgan@example.com',
    'SuperSecret#2026',
    'Invalid credentials provided',
  ]);
  wsData.addRow([
    'Valid Customer Login',
    'locked@bank.com',
    'BadPass!99',
    'Invalid credentials provided',
  ]);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
