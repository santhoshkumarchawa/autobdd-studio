import JSZip from 'jszip';
import {
  GeneratedFile,
  GenerateRequest,
  GenerationResult,
} from '../../shared/types.js';
import { sanitizeArchivePath } from '../security/urlGuard.js';
import { parseFeatureFile } from '../parser/gherkinParser.js';
import { buildTestDataBundle } from './testDataGenerator.js';
import { generatePlaywrightTs } from './playwrightTsGenerator.js';
import { generateSeleniumTs } from './seleniumTsGenerator.js';
import { generatePlaywrightJava } from './playwrightJavaGenerator.js';
import { generateSeleniumJava } from './seleniumJavaGenerator.js';
import { generatePlaywrightPython } from './playwrightPythonGenerator.js';
import { generateSeleniumPython } from './seleniumPythonGenerator.js';
import { generateUftVbscript } from './uftVbscriptGenerator.js';

export function generateAutomationSuite(req: GenerateRequest): GenerationResult {
  const parsedFeature = parseFeatureFile(req.featureText, req.pages);
  const testDataBundle = buildTestDataBundle(
    parsedFeature,
    req.pages,
    req.securityMode,
    req.target,
    req.encryptionSecret
  );

  const appUrl = req.appUrl || req.pages[0]?.url || 'https://example.com';
  let frameworkFiles: GeneratedFile[] = [];

  switch (req.target) {
    case 'playwright-ts':
      frameworkFiles = generatePlaywrightTs(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'playwright-java':
      frameworkFiles = generatePlaywrightJava(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'playwright-python':
      frameworkFiles = generatePlaywrightPython(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'selenium-java':
      frameworkFiles = generateSeleniumJava(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'selenium-python':
      frameworkFiles = generateSeleniumPython(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'selenium-ts':
      frameworkFiles = generateSeleniumTs(parsedFeature, req.featureText, req.pages, req.securityMode, appUrl);
      break;
    case 'uft-vbscript':
      frameworkFiles = generateUftVbscript(
        parsedFeature,
        req.featureText,
        req.pages,
        req.securityMode,
        appUrl,
        testDataBundle.entries
      );
      break;
    default:
      throw new Error(`Unsupported target tool: ${req.target}`);
  }

  const allFiles = [...frameworkFiles, ...testDataBundle.files];
  const allSteps = [
    ...parsedFeature.backgroundSteps,
    ...parsedFeature.scenarios.flatMap((s) => s.steps),
  ];
  const matchedStepsCount = allSteps.filter(
    (s) => s.matchedElementId || s.action === 'navigate' || s.action === 'assertUrl' || s.action === 'assertTitle'
  ).length;

  return {
    target: req.target,
    securityMode: req.securityMode,
    encryptionKeyHint:
      req.securityMode === 'aes-encrypted'
        ? `AES-256-GCM key set in .env.example (TEST_DATA_SECRET=${testDataBundle.secretUsed})`
        : undefined,
    files: allFiles,
    testDataEntries: testDataBundle.entries,
    parsedFeature,
    summary: {
      totalFiles: allFiles.length,
      pagesCount: Math.max(1, req.pages.length),
      stepsCount: allSteps.length,
      matchedStepsCount,
      sensitiveFieldsCount: testDataBundle.entries.filter((e) => e.isSensitive).length,
    },
  };
}

export async function createZipBuffer(files: GeneratedFile[]): Promise<Buffer> {
  const zip = new JSZip();
  for (const f of files) {
    zip.file(sanitizeArchivePath(f.path), f.content);
  }
  return await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
