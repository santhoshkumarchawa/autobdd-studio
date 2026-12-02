import crypto from 'node:crypto';
import {
  AnalyzedPage,
  GeneratedFile,
  ParsedFeature,
  ParsedStep,
  SecurityMode,
  TargetTool,
  TestDataEntry,
} from '../../shared/types.js';

function toEnvVarName(key: string): string {
  return (
    'TEST_' +
    key
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .toUpperCase()
      .replace(/^_+|_+$/g, '')
  );
}

function maskValue(val: string): string {
  if (!val) return '****';
  if (val.length <= 2) return '**';
  return `${val[0]}${'*'.repeat(Math.min(8, val.length - 2))}${val[val.length - 1]}`;
}

export function encryptAesGcm(plainText: string, secret: string): string {
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `ENC(${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')})`;
}

export function buildTestDataBundle(
  feature: ParsedFeature,
  pages: AnalyzedPage[],
  securityMode: SecurityMode,
  target: TargetTool,
  encryptionSecret?: string
): {
  entries: TestDataEntry[];
  files: GeneratedFile[];
  secretUsed: string;
  dataObject: Record<string, Record<string, string>>;
} {
  const secret = encryptionSecret?.trim() || crypto.randomBytes(32).toString('base64');
  const elementMap = new Map(pages.flatMap((p) => p.elements).map((el) => [el.id, el]));
  const entries: TestDataEntry[] = [];
  const dataObject: Record<string, Record<string, string>> = {};

  const formatStoredValue = (rawVal: string, envVarName: string, isSensitive: boolean): string => {
    if (!isSensitive) return rawVal;
    switch (securityMode) {
      case 'aes-encrypted':
        return encryptAesGcm(rawVal, secret);
      case 'env-vars':
        return `\${${envVarName}}`;
      case 'masked-vault':
        return `VAULT://${envVarName.toLowerCase()}`;
      case 'plain-json':
      default:
        return rawVal;
    }
  };

  const collectFromStep = (scenarioName: string, step: ParsedStep) => {
    const matchedEl = step.matchedElementId ? elementMap.get(step.matchedElementId) : undefined;
    if (!dataObject[scenarioName]) dataObject[scenarioName] = {};

    step.params.forEach((param) => {
      if (param.isOutlinePlaceholder) return; // Handled by Examples rows
      const key = param.testDataKey || 'value';
      const isSensitive = param.isSensitive || Boolean(matchedEl?.isSensitive);
      const envVarName = toEnvVarName(key);
      const storedValue = formatStoredValue(param.value, envVarName, isSensitive);
      dataObject[scenarioName][key] = storedValue;

      entries.push({
        key,
        scenarioName,
        fieldLabel: matchedEl?.displayName || key,
        plainPreview: isSensitive ? maskValue(param.value) : param.value,
        storedValue,
        envVarName,
        isSensitive,
        elementName: matchedEl?.name,
      });
    });

    if (step.dataTable && step.dataTable.length >= 2) {
      const headers = step.dataTable[0];
      step.dataTable.slice(1).forEach((row, rIdx) => {
        headers.forEach((h, cIdx) => {
          const val = row[cIdx] ?? '';
          const key = `${h}_${rIdx + 1}`;
          const isSensitive = /(password|secret|token|ssn|cvv|pin|key)/i.test(h);
          const envVarName = toEnvVarName(key);
          const storedValue = formatStoredValue(val, envVarName, isSensitive);
          dataObject[scenarioName][key] = storedValue;
          entries.push({
            key,
            scenarioName,
            fieldLabel: h,
            plainPreview: isSensitive ? maskValue(val) : val,
            storedValue,
            envVarName,
            isSensitive,
          });
        });
      });
    }
  };

  for (const step of feature.backgroundSteps) {
    collectFromStep('Background', step);
  }

  for (const scenario of feature.scenarios) {
    for (const step of scenario.steps) {
      collectFromStep(scenario.name, step);
    }
    if (scenario.examples.length > 0) {
      scenario.examples.forEach((ex) => {
        ex.rows.forEach((row, rowIdx) => {
          const rowKey = `${scenario.name}_Row${rowIdx + 1}`;
          if (!dataObject[rowKey]) dataObject[rowKey] = {};
          for (const [header, val] of Object.entries(row)) {
            const isSensitive = /(password|passwd|pwd|secret|token|ssn|cvv|pin|key)/i.test(header);
            const envVarName = toEnvVarName(`${header}_${rowIdx + 1}`);
            const storedValue = formatStoredValue(val, envVarName, isSensitive);
            dataObject[rowKey][header] = storedValue;
            entries.push({
              key: header,
              scenarioName: rowKey,
              fieldLabel: header,
              plainPreview: isSensitive ? maskValue(val) : val,
              storedValue,
              envVarName,
              isSensitive,
            });
          }
        });
      });
    }
  }

  // Remove empty scenario buckets
  for (const k of Object.keys(dataObject)) {
    if (Object.keys(dataObject[k]).length === 0) {
      delete dataObject[k];
    }
  }

  const files: GeneratedFile[] = [];

  // JSON testdata (used by Playwright/Selenium TS, Java, Python)
  const jsonPath =
    target === 'playwright-java' || target === 'selenium-java'
      ? 'src/test/resources/testdata/testdata.json'
      : 'testdata/testdata.json';

  files.push({
    path: jsonPath,
    content: JSON.stringify(
      {
        _meta: {
          securityMode,
          generatedAt: new Date().toISOString(),
          note:
            securityMode === 'aes-encrypted'
              ? 'Values prefixed with ENC(...) are AES-256-GCM encrypted. Provide TEST_DATA_SECRET via environment.'
              : securityMode === 'env-vars'
                ? 'Values with ${VAR} resolve from environment variables (.env).'
                : securityMode === 'masked-vault'
                  ? 'Values with VAULT:// resolve from your secret manager or fallback environment.'
                  : 'Standard parameterized test data.',
        },
        scenarios: dataObject,
      },
      null,
      2
    ),
    language: 'json',
    category: 'testdata',
  });

  // CSV TestData (especially helpful for UFT Hybrid DataTable & Data-driven suites)
  const csvRows: string[] = ['Scenario,Key,Value,IsSensitive,EnvVar'];
  for (const e of entries) {
    const esc = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
    csvRows.push([esc(e.scenarioName), esc(e.key), esc(e.storedValue), String(e.isSensitive), esc(e.envVarName)].join(','));
  }
  const csvPath =
    target === 'playwright-java' || target === 'selenium-java'
      ? 'src/test/resources/testdata/testdata.csv'
      : 'testdata/testdata.csv';
  files.push({
    path: csvPath,
    content: csvRows.join('\n'),
    language: 'csv',
    category: 'testdata',
  });

  // .env.example
  const envLines = [
    '# Copy to .env and populate secrets securely (never commit real .env to git)',
    `TEST_DATA_SECRET=${secret}`,
    ...entries
      .filter((e) => e.isSensitive)
      .map((e) => `${e.envVarName}=<set_secure_${e.key}_here>`),
  ];
  files.push({
    path: '.env.example',
    content: Array.from(new Set(envLines)).join('\n'),
    language: 'env',
    category: 'config',
  });

  files.push({
    path: '.gitignore',
    content: `# Never commit secrets, decrypted data, or build/test artifacts
.env
.env.local
.env.*.local
node_modules/
reports/
target/
__pycache__/
*.pyc
*.log
`,
    language: 'text',
    category: 'config',
  });

  return { entries, files, secretUsed: secret, dataObject };
}
