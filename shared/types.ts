export type TargetTool =
  | 'playwright-ts'
  | 'playwright-java'
  | 'playwright-python'
  | 'selenium-java'
  | 'selenium-python'
  | 'selenium-ts'
  | 'uft-vbscript';

export type SecurityMode = 'aes-encrypted' | 'env-vars' | 'masked-vault' | 'plain-json';

export type ElementCategory =
  | 'input'
  | 'password'
  | 'button'
  | 'link'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'textarea'
  | 'text'
  | 'alert'
  | 'table'
  | 'other';

export interface XPathCandidate {
  xpath: string;
  strategy: string;
  score: number;
  matches: number;
  isUnique: boolean;
  isDynamicWarning?: boolean;
}

export interface AnalyzedElement {
  id: string;
  name: string; // e.g., "usernameInput", "loginButton"
  displayName: string;
  tagName: string;
  inputType?: string;
  role?: string;
  category: ElementCategory;
  label?: string;
  placeholder?: string;
  textContent?: string;
  ariaLabel?: string;
  dataTestId?: string;
  domId?: string;
  domName?: string;
  href?: string;
  primaryXpath: string;
  xpathScore: number;
  isUnique: boolean;
  isSensitive: boolean;
  sensitivityReason?: string;
  alternatives: XPathCandidate[];
  pageName: string;
  pageUrl: string;
}

export interface AnalyzedPage {
  url: string;
  title: string;
  pageName: string;
  fetchMethod: 'playwright-live' | 'http-fetch' | 'html-snapshot';
  elements: AnalyzedElement[];
  formsCount: number;
  linksCount: number;
  discoveredLinks: string[];
  analyzedAt: string;
  warnings: string[];
}

export type StepAction =
  | 'navigate'
  | 'type'
  | 'click'
  | 'select'
  | 'check'
  | 'uncheck'
  | 'hover'
  | 'clear'
  | 'assertVisible'
  | 'assertText'
  | 'assertUrl'
  | 'assertTitle'
  | 'wait'
  | 'custom';

export interface StepParam {
  raw: string;
  value: string;
  isOutlinePlaceholder: boolean;
  placeholderName?: string;
  testDataKey?: string;
  isSensitive: boolean;
}

export interface ParsedStep {
  line: number;
  keyword: 'Given' | 'When' | 'Then' | 'And' | 'But' | '*';
  effectiveKeyword: 'Given' | 'When' | 'Then';
  text: string;
  action: StepAction;
  params: StepParam[];
  dataTable?: string[][];
  matchedElementId?: string;
  matchedElementName?: string;
  matchedPageName?: string;
  confidence: number;
  stepPattern: string;
}

export interface ScenarioExamples {
  headers: string[];
  rows: Record<string, string>[];
}

export interface ParsedScenario {
  name: string;
  tags: string[];
  isOutline: boolean;
  steps: ParsedStep[];
  examples: ScenarioExamples[];
}

export interface ParsedFeature {
  name: string;
  description: string;
  tags: string[];
  backgroundSteps: ParsedStep[];
  scenarios: ParsedScenario[];
}

export interface TestDataEntry {
  key: string;
  scenarioName: string;
  fieldLabel: string;
  plainPreview: string; // Masked in UI/logs when sensitive
  storedValue: string; // Encrypted / env ref / vault ref / plain
  envVarName: string;
  isSensitive: boolean;
  elementName?: string;
}

export interface GeneratedFile {
  path: string;
  content: string;
  language: 'typescript' | 'java' | 'python' | 'vbscript' | 'gherkin' | 'json' | 'xml' | 'csv' | 'markdown' | 'env' | 'text';
  category: 'feature' | 'page-object' | 'step-definition' | 'testdata' | 'utility' | 'config' | 'runner';
}

export interface GenerationResult {
  target: TargetTool;
  securityMode: SecurityMode;
  encryptionKeyHint?: string;
  files: GeneratedFile[];
  testDataEntries: TestDataEntry[];
  parsedFeature: ParsedFeature;
  summary: {
    totalFiles: number;
    pagesCount: number;
    stepsCount: number;
    matchedStepsCount: number;
    sensitiveFieldsCount: number;
  };
}

export type AuthType =
  | 'none'
  | 'interactive-sso'
  | 'form-login'
  | 'cookie-header'
  | 'bearer-token'
  | 'basic-auth';

export interface AuthConfig {
  type: AuthType;
  cookieHeader?: string;
  bearerToken?: string;
  basicUsername?: string;
  basicPassword?: string;
  loginUrl?: string;
  formUsername?: string;
  formPassword?: string;
  sessionId?: string;
}

export interface AnalyzeRequest {
  url: string;
  additionalUrls?: string[];
  htmlSnapshot?: string;
  mode?: 'auto' | 'playwright' | 'fetch' | 'html';
  customHeaders?: Record<string, string>;
  auth?: AuthConfig;
  crawlLinkedPages?: boolean;
  maxPages?: number;
}

export interface GenerateRequest {
  pages: AnalyzedPage[];
  featureText: string;
  target: TargetTool;
  securityMode: SecurityMode;
  appUrl?: string;
  projectName?: string;
  encryptionSecret?: string;
}

export interface ConvertCodeRequest {
  sourceCode: string;
  sourceTool?: TargetTool | 'auto';
  targetTool: TargetTool;
  securityMode: SecurityMode;
  pageName?: string;
  appUrl?: string;
}

export interface RecordedStep {
  id: string;
  timestamp: string;
  action: StepAction;
  pageUrl: string;
  pageTitle: string;
  pageName: string;
  value?: string;
  maskedValue?: string;
  isSensitive: boolean;
  element?: AnalyzedElement;
  gherkinLine: string;
}

export interface RecordingSessionInfo {
  recordingId: string;
  status: 'recording' | 'stopped';
  url: string;
  steps: RecordedStep[];
  pages: AnalyzedPage[];
  generatedFeatureText: string;
}
