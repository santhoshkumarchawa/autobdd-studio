import { GeneratedFile, SecurityMode } from '../../shared/types.js';

export function generateTsSecureDataHelper(securityMode: SecurityMode): GeneratedFile {
  const content = `import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

interface TestDataFile {
  scenarios: Record<string, Record<string, string>>;
}

export class SecureDataHelper {
  private static cache: TestDataFile | null = null;

  private static loadData(): TestDataFile {
    if (this.cache) return this.cache;
    const dataPath = path.resolve(process.cwd(), 'testdata/testdata.json');
    const raw = fs.readFileSync(dataPath, 'utf-8');
    this.cache = JSON.parse(raw) as TestDataFile;
    return this.cache;
  }

  /**
   * Resolves a secured test data value from testdata.json or raw literal.
   * Supports AES-256-GCM (ENC(...)), Env Vars (\${VAR}), and Vault refs (VAULT://...).
   */
  static resolve(rawOrKey: string, scenarioName?: string): string {
    let value = rawOrKey;
    if (scenarioName) {
      const data = this.loadData();
      const scenarioBucket = data.scenarios[scenarioName];
      if (scenarioBucket && scenarioBucket[rawOrKey] !== undefined) {
        value = scenarioBucket[rawOrKey];
      }
    }

    if (value.startsWith('ENC(') && value.endsWith(')')) {
      return this.decryptAesGcm(value.slice(4, -1));
    }

    if (value.startsWith('\${') && value.endsWith('}')) {
      const envName = value.slice(2, -1);
      return process.env[envName] ?? '';
    }

    if (value.startsWith('VAULT://')) {
      const envFallback = value.replace('VAULT://', '').toUpperCase();
      return process.env[envFallback] ?? '';
    }

    return value;
  }

  static resolveScenarioKey(scenarioName: string, key: string, fallbackLiteral = ''): string {
    const data = this.loadData();
    const bucket = data.scenarios[scenarioName];
    if (bucket && bucket[key] !== undefined) {
      return this.resolve(bucket[key]);
    }
    return this.resolve(fallbackLiteral);
  }

  private static decryptAesGcm(payload: string): string {
    const secret = process.env.TEST_DATA_SECRET;
    if (!secret) {
      throw new Error('TEST_DATA_SECRET environment variable is required to decrypt ENC(...) test data.');
    }
    const [ivB64, tagB64, cipherB64] = payload.split(':');
    if (!ivB64 || !tagB64 || !cipherB64) {
      throw new Error('Invalid AES-GCM encrypted payload format.');
    }
    const key = crypto.createHash('sha256').update(secret).digest();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  static mask(value: string): string {
    if (!value) return '****';
    return value.length <= 2 ? '**' : \`\${value[0]}****\${value[value.length - 1]}\`;
  }
}
`;
  return {
    path: 'utils/SecureDataHelper.ts',
    content,
    language: 'typescript',
    category: 'utility',
  };
}

export function generateTsReadme(frameworkTitle: string, securityMode: SecurityMode): GeneratedFile {
  return {
    path: 'README.md',
    content: `# ${frameworkTitle} BDD Automation Framework

Generated automatically with **Page Object Model (POM)**, **Resilient XPaths**, and **Secured TestData (${securityMode})**.

## Structure
- \`features/\` — Gherkin \`.feature\` files
- \`pages/\` — Page Object classes with verified XPath locators
- \`steps/\` — Cucumber Step Definitions mapped to Page Objects & SecureDataHelper
- \`testdata/\` — Externalized & secured test data (\`testdata.json\`, \`testdata.csv\`)
- \`utils/\` — \`SecureDataHelper.ts\` (AES-256-GCM / Env / Vault resolver)
- \`support/\` — Cucumber World & Browser Hooks

## Setup & Run
\`\`\`bash
cp .env.example .env
npm install
npm test
\`\`\`
`,
    language: 'markdown',
    category: 'config',
  };
}
