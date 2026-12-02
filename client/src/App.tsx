import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Crosshair,
  Download,
  FileCode2,
  FolderArchive,
  Globe,
  Lock,
  Moon,
  Play,
  Radio,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  AnalyzedElement,
  AnalyzedPage,
  AuthConfig,
  AuthType,
  GeneratedFile,
  GenerationResult,
  ParsedFeature,
  RecordedStep,
  SecurityMode,
  TargetTool,
} from '../../shared/types';
import {
  SAMPLE_APP_URL,
  SAMPLE_CONVERTER_CODE,
  SAMPLE_FEATURE,
  SAMPLE_HTML_SNAPSHOT,
  SECURITY_MODES,
  TARGET_OPTIONS,
} from './sampleData';

function friendlyCategoryLabel(category: GeneratedFile['category']): string {
  switch (category) {
    case 'feature':
      return 'Test Scenarios (.feature)';
    case 'page-object':
      return 'Page Object (XPaths & Actions)';
    case 'step-definition':
      return 'Step Definitions (BDD Glue)';
    case 'testdata':
      return 'Secured TestData';
    case 'utility':
      return 'Helper / Encryption Utility';
    case 'runner':
      return 'Test Runner / Hooks';
    default:
      return 'Project Setup & Config';
  }
}

export default function App() {
  const [theme, setTheme] = useState<'dual' | 'dark'>('dual');
  const [studioMode, setStudioMode] = useState<'generator' | 'recorder' | 'converter'>('generator');
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);

  // Step 1: Website Scan state
  const [appUrl, setAppUrl] = useState<string>(SAMPLE_APP_URL);
  const [additionalUrlsText, setAdditionalUrlsText] = useState<string>('');
  const [useManualHtml, setUseManualHtml] = useState<boolean>(true);
  const [htmlSnapshot, setHtmlSnapshot] = useState<string>(SAMPLE_HTML_SNAPSHOT);
  const [crawlLinkedPages, setCrawlLinkedPages] = useState<boolean>(false);
  const [showAdvancedScan, setShowAdvancedScan] = useState<boolean>(false);
  const [showXpathTable, setShowXpathTable] = useState<boolean>(false);
  const [authType, setAuthType] = useState<AuthType>('none');
  const [authLoginUrl, setAuthLoginUrl] = useState<string>('');
  const [authUsername, setAuthUsername] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [authToken, setAuthToken] = useState<string>('');
  const [authCookie, setAuthCookie] = useState<string>('');
  const [ssoSessionId, setSsoSessionId] = useState<string>('');
  const [ssoStatus, setSsoStatus] = useState<'idle' | 'awaiting-login' | 'captured'>('idle');
  const [ssoInfo, setSsoInfo] = useState<string>('');
  const [pages, setPages] = useState<AnalyzedPage[]>([]);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<string>('');

  // Step 2: Feature File & Tool state
  const [featureText, setFeatureText] = useState<string>(SAMPLE_FEATURE);
  const [excelConverting, setExcelConverting] = useState<boolean>(false);
  const [excelStatus, setExcelStatus] = useState<string>('');
  const [targetTool, setTargetTool] = useState<TargetTool>('playwright-ts');
  const [securityMode, setSecurityMode] = useState<SecurityMode>('aes-encrypted');
  const [encryptionSecret, setEncryptionSecret] = useState<string>('');
  const [showSecret, setShowSecret] = useState<boolean>(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedFeature | null>(null);

  // Step 3: Output state
  const [generating, setGenerating] = useState<boolean>(false);
  const [generateError, setGenerateError] = useState<string>('');
  const [result, setResult] = useState<GenerationResult | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [outputTab, setOutputTab] = useState<'files' | 'testdata' | 'mapping'>('files');
  const [copiedPath, setCopiedPath] = useState<string>('');

  // Flexible Code Converter state
  const [sourceCode, setSourceCode] = useState<string>(SAMPLE_CONVERTER_CODE);
  const [converterTarget, setConverterTarget] = useState<TargetTool>('uft-vbscript');
  const [detectedSource, setDetectedSource] = useState<string>('');
  const [converting, setConverting] = useState<boolean>(false);

  // Live Web Recorder state (Katalon-style)
  const [recUrl, setRecUrl] = useState<string>('https://example.com');
  const [recordingId, setRecordingId] = useState<string>('');
  const [recStatus, setRecStatus] = useState<'idle' | 'recording' | 'stopped'>('idle');
  const [recordedSteps, setRecordedSteps] = useState<RecordedStep[]>([]);
  const [recError, setRecError] = useState<string>('');
  const [recLaunching, setRecLaunching] = useState<boolean>(false);

  // Highlight Object Spy state
  const [highlightingId, setHighlightingId] = useState<string>('');
  const [highlightResults, setHighlightResults] = useState<
    Record<string, { found: boolean; matches: number; message: string }>
  >({});
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);

  useEffect(() => {
    if (recStatus !== 'recording' || !recordingId) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/recorder/status/${recordingId}`);
        if (!res.ok) return;
        const data = await res.json();
        setRecordedSteps(data.steps || []);
        if (data.status === 'stopped') {
          setRecStatus('stopped');
        }
      } catch {
        // ignore transient poll error
      }
    }, 900);
    return () => clearInterval(interval);
  }, [recStatus, recordingId]);

  async function handleStartRecording() {
    setRecLaunching(true);
    setRecError('');
    try {
      const res = await fetch('/api/recorder/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: recUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start Web Recorder');
      setRecordingId(data.recordingId);
      setRecordedSteps(data.steps || []);
      setRecStatus('recording');
    } catch (err) {
      setRecError(err instanceof Error ? err.message : 'Failed to start Web Recorder');
    } finally {
      setRecLaunching(false);
    }
  }

  async function handleStopRecording() {
    if (!recordingId) return;
    try {
      const res = await fetch('/api/recorder/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordingId }),
      });
      const data = await res.json();
      if (res.ok) {
        setRecordedSteps(data.steps || []);
      }
    } finally {
      setRecStatus('stopped');
    }
  }

  async function handleImportRecordedToStudio() {
    if (recStatus === 'recording') {
      await handleStopRecording();
    }
    const res = await fetch('/api/recorder/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: recordedSteps, featureTitle: 'Recorded User Journey' }),
    });
    const data = await res.json();
    if (!res.ok) {
      setRecError(data.error || 'Failed to build recorded steps');
      return;
    }
    setPages(data.pages || []);
    setFeatureText(data.generatedFeatureText || '');
    setAppUrl(recUrl);
    setStudioMode('generator');
    setActiveStep(2);
  }

  function handleUpdateRecordedXpath(stepId: string, newXpath: string) {
    setRecordedSteps((prev) =>
      prev.map((st) =>
        st.id === stepId && st.element
          ? { ...st, element: { ...st.element, primaryXpath: newXpath } }
          : st
      )
    );
  }

  function handleDeleteRecordedStep(stepId: string) {
    setRecordedSteps((prev) => prev.filter((st) => st.id !== stepId));
  }

  async function handleHighlightObject(
    rowId: string,
    targetUrl: string,
    xpath: string,
    elementName: string,
    allowSnapshotFallback = true
  ) {
    setHighlightingId(rowId);
    setAnalyzeError('');
    setRecError('');
    try {
      const usingSnapshot = allowSnapshotFallback && useManualHtml && Boolean(htmlSnapshot.trim());
      const res = await fetch('/api/highlight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          xpath,
          elementName,
          htmlSnapshot: usingSnapshot ? htmlSnapshot : undefined,
          auth: usingSnapshot ? undefined : buildAuthPayload(),
          recordingId: recStatus === 'recording' ? recordingId : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not highlight object');
      setInspectorOpen(Boolean(data.inspectorOpen));
      setHighlightResults((prev) => ({
        ...prev,
        [rowId]: { found: data.found, matches: data.matches, message: data.message },
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Highlight failed';
      if (studioMode === 'recorder') setRecError(msg);
      else setAnalyzeError(msg);
    } finally {
      setHighlightingId('');
    }
  }

  async function handleCloseInspector() {
    await fetch('/api/highlight/close', { method: 'POST' }).catch(() => undefined);
    setInspectorOpen(false);
  }

  // Initial scan on load so demo works immediately
  useEffect(() => {
    void handleAnalyze(false, true);
  }, []);

  useEffect(() => {
    if (!featureText.trim()) {
      setParsedPreview(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/preview-mapping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ featureText, pages }),
        });
        if (res.ok) {
          const data = await res.json();
          setParsedPreview(data.parsedFeature);
        }
      } catch {
        // ignore transient preview error
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [featureText, pages]);

  function buildAuthPayload(): AuthConfig {
    if (authType === 'interactive-sso') {
      return { type: 'interactive-sso', sessionId: ssoSessionId };
    }
    if (authType === 'form-login') {
      return {
        type: 'form-login',
        loginUrl: authLoginUrl || appUrl,
        formUsername: authUsername,
        formPassword: authPassword,
      };
    }
    if (authType === 'bearer-token') {
      return { type: 'bearer-token', bearerToken: authToken };
    }
    if (authType === 'cookie-header') {
      return { type: 'cookie-header', cookieHeader: authCookie };
    }
    if (authType === 'basic-auth') {
      return { type: 'basic-auth', basicUsername: authUsername, basicPassword: authPassword };
    }
    return { type: 'none' };
  }

  async function handleStartSsoLogin() {
    setAnalyzeError('');
    try {
      const res = await fetch('/api/sso/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginUrl: authLoginUrl || appUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not open SSO login browser');
      setSsoSessionId(data.sessionId);
      setSsoStatus('awaiting-login');
      setSsoInfo('Browser opened! Sign in with your Company SSO/MFA, then click "Capture Session".');
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Failed to start SSO browser');
    }
  }

  async function handleCaptureSsoSession() {
    setAnalyzeError('');
    try {
      const res = await fetch('/api/sso/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: ssoSessionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not capture SSO session');
      setSsoStatus('captured');
      setSsoInfo(`Authenticated session captured in memory (${data.cookiesCount} cookies). Now click Scan Website!`);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Failed to capture SSO session');
    }
  }

  async function handleClearSsoSession() {
    if (ssoSessionId) {
      await fetch('/api/sso/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: ssoSessionId }),
      }).catch(() => undefined);
    }
    setSsoSessionId('');
    setSsoStatus('idle');
    setSsoInfo('');
  }

  function generateStrongSecretKey() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const key = btoa(String.fromCharCode(...bytes));
    setEncryptionSecret(key);
  }

  async function handleAnalyze(moveNext = false, silentDemo = false) {
    setAnalyzing(true);
    setAnalyzeError('');
    try {
      const mode = useManualHtml && silentDemo ? 'html' : useManualHtml && htmlSnapshot.trim() && appUrl === SAMPLE_APP_URL ? 'html' : useManualHtml ? 'html' : 'auto';
      const additionalUrls = additionalUrlsText
        .split(/\r?\n/)
        .map((u) => u.trim())
        .filter(Boolean);
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: appUrl,
          additionalUrls,
          mode,
          htmlSnapshot: mode === 'html' ? htmlSnapshot : undefined,
          auth: mode === 'html' ? undefined : buildAuthPayload(),
          crawlLinkedPages,
          maxPages: Math.max(3, 1 + additionalUrls.length),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not scan that website');
      setPages(data.pages || []);
      if (moveNext) {
        setActiveStep(2);
      }
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Failed to scan website');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleGenerate(
    overrideTool?: TargetTool,
    overrideSecurity?: SecurityMode,
    goToStep3 = true
  ) {
    const activeTarget = overrideTool ?? targetTool;
    const activeSecurity = overrideSecurity ?? securityMode;
    setGenerating(true);
    setGenerateError('');
    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pages,
          featureText,
          target: activeTarget,
          securityMode: activeSecurity,
          appUrl,
          encryptionSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      const gen = data as GenerationResult;
      setResult(gen);
      setOutputTab('files');
      if (gen.files.length > 0) {
        setSelectedFilePath((prev) =>
          gen.files.some((f) => f.path === prev) ? prev : gen.files[0].path
        );
      }
      if (goToStep3) setActiveStep(3);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Failed to generate code');
    } finally {
      setGenerating(false);
    }
  }

  async function handleConvertCode(nextTarget = converterTarget) {
    setConverting(true);
    setGenerateError('');
    try {
      const res = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceCode,
          sourceTool: 'auto',
          targetTool: nextTarget,
          securityMode,
          appUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Conversion failed');
      setDetectedSource(data.detectedSource);
      const gen = data.result as GenerationResult;
      setResult(gen);
      setOutputTab('files');
      if (gen.files.length > 0) {
        setSelectedFilePath(gen.files[0].path);
      }
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Code conversion failed');
    } finally {
      setConverting(false);
    }
  }

  function handleUpdateElement(pageIdx: number, elId: string, patch: Partial<AnalyzedElement>) {
    setPages((prev) =>
      prev.map((page, idx) =>
        idx !== pageIdx
          ? page
          : {
              ...page,
              elements: page.elements.map((el) => (el.id === elId ? { ...el, ...patch } : el)),
            }
      )
    );
  }

  function handleFeatureUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFeatureText(reader.result);
        setExcelStatus('');
      }
    };
    reader.readAsText(file);
  }

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExcelConverting(true);
    setGenerateError('');
    setExcelStatus('');
    try {
      const isCsv = /\.csv$/i.test(file.name);
      let payload: Record<string, unknown> = { fileName: file.name, pages };
      if (isCsv) {
        payload.csvText = await file.text();
      } else {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        payload.fileBase64 = btoa(binary);
      }
      const res = await fetch('/api/excel-to-feature', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not convert Excel sheet');
      setFeatureText(data.featureText);
      const s = data.summary;
      setExcelStatus(
        `Converted "${file.name}" → ${s.scenariosCount} scenario(s), ${s.outlinesCount} data-driven outline(s), ${s.stepsCount} steps, ${s.testDataRowsCount} TestData row(s).`
      );
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Excel conversion failed');
    } finally {
      setExcelConverting(false);
    }
  }

  function handleDownloadFeatureOnly() {
    const blob = new Blob([featureText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'generated-suite.feature';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDownloadZip() {
    if (!result?.files.length) return;
    const res = await fetch('/api/download-zip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: result.files,
        archiveName: `bdd-framework-${result.target}`,
      }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bdd-framework-${result.target}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadSingleFile(file: GeneratedFile) {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCopyFile(file: GeneratedFile) {
    await navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(''), 1800);
  }

  const totalElements = useMemo(
    () => pages.reduce((sum, p) => sum + p.elements.length, 0),
    [pages]
  );

  const activeFile = useMemo(
    () => result?.files.find((f) => f.path === selectedFilePath) || result?.files[0] || null,
    [result, selectedFilePath]
  );

  const allStepsList = useMemo(() => {
    if (!parsedPreview) return [];
    return [
      ...parsedPreview.backgroundSteps.map((s) => ({ ...s, scenario: 'Background' })),
      ...parsedPreview.scenarios.flatMap((sc) =>
        sc.steps.map((s) => ({ ...s, scenario: sc.name }))
      ),
    ];
  }, [parsedPreview]);

  const currentToolLabel =
    TARGET_OPTIONS.find((t) => t.id === (result?.target || targetTool))?.label || targetTool;

  return (
    <div className={`app-shell ${theme === 'dual' ? 'theme-dual' : 'theme-dark'}`}>
      {/* Top Dual-Contrast Navigation Header */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <h1>AutoBDD Studio</h1>
            <p>Website URL + Feature File → Complete Automation Code in 3 Easy Steps</p>
          </div>
        </div>

        <div className="header-controls">
          <span
            className="badge badge-green"
            title="All DOM scanning, XPath generation, and AES encryption run locally on 127.0.0.1 with zero external cloud upload."
          >
            <Shield size={12} />
            100% Local · Zero Cloud Upload
          </span>
          <div className="nav-switch">
            <button
              className={`nav-pill ${studioMode === 'generator' ? 'active' : ''}`}
              onClick={() => setStudioMode('generator')}
            >
              <Wand2 size={14} />
              Generate Framework
            </button>
            <button
              className={`nav-pill ${studioMode === 'recorder' ? 'active' : ''}`}
              onClick={() => setStudioMode('recorder')}
            >
              <Radio size={14} color={recStatus === 'recording' ? '#ef4444' : undefined} />
              Record Steps {recStatus === 'recording' ? '(Live)' : ''}
            </button>
            <button
              className={`nav-pill ${studioMode === 'converter' ? 'active' : ''}`}
              onClick={() => setStudioMode('converter')}
            >
              <ArrowRightLeft size={14} />
              Convert Code
            </button>
          </div>

          <button
            className="theme-btn"
            onClick={() => setTheme((t) => (t === 'dual' ? 'dark' : 'dual'))}
            title="Switch Light/Dark Dual Theme"
          >
            {theme === 'dual' ? <Moon size={14} /> : <Sun size={14} />}
            {theme === 'dual' ? 'Dark Mode' : 'Light + Dark'}
          </button>
        </div>
      </header>

      <main className="main-wrap">
        {studioMode === 'generator' ? (
          <>
            {/* Simple 3-Step Wizard Header */}
            <div className="stepper-bar">
              <button
                className={`step-card-btn ${activeStep === 1 ? 'active' : totalElements > 0 ? 'done' : ''}`}
                onClick={() => setActiveStep(1)}
              >
                <div className="step-num">{totalElements > 0 && activeStep !== 1 ? '✓' : '1'}</div>
                <div>
                  <div className="step-title">Enter Website URL</div>
                  <div className="step-sub">
                    {totalElements > 0
                      ? `${totalElements} elements scanned automatically`
                      : 'We find buttons, inputs & XPaths'}
                  </div>
                </div>
              </button>

              <button
                className={`step-card-btn ${activeStep === 2 ? 'active' : result ? 'done' : ''}`}
                onClick={() => setActiveStep(2)}
              >
                <div className="step-num">{result && activeStep !== 2 ? '✓' : '2'}</div>
                <div>
                  <div className="step-title">Add Test Steps &amp; Pick Tool</div>
                  <div className="step-sub">
                    {allStepsList.length > 0
                      ? `${allStepsList.length} test steps · ${currentToolLabel}`
                      : 'Playwright, Selenium, or UFT VBScript'}
                  </div>
                </div>
              </button>

              <button
                className={`step-card-btn ${activeStep === 3 ? 'active' : result ? 'done' : ''}`}
                onClick={() => {
                  if (result) setActiveStep(3);
                  else void handleGenerate();
                }}
              >
                <div className="step-num">3</div>
                <div>
                  <div className="step-title">Preview &amp; Download ZIP</div>
                  <div className="step-sub">
                    {result
                      ? `${result.summary.totalFiles} files ready to download`
                      : 'Page Objects, Steps & Secured Data'}
                  </div>
                </div>
              </button>
            </div>

            {/* STEP 1 PANEL */}
            {activeStep === 1 && (
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Step 1: Which website do you want to automate?</h2>
                    <p>
                      Paste your app URL below and click <strong>Scan Website</strong>. We will
                      automatically read the page and create clean, stable XPaths for every button
                      and input box.
                    </p>
                  </div>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setAppUrl(SAMPLE_APP_URL);
                      setUseManualHtml(true);
                      setHtmlSnapshot(SAMPLE_HTML_SNAPSHOT);
                      void handleAnalyze(false, true);
                    }}
                  >
                    <Sparkles size={14} />
                    Try Demo Bank Page
                  </button>
                </div>

                <div className="row">
                  <div style={{ flex: 1, minWidth: 260 }}>
                    <input
                      className="input input-lg"
                      placeholder="https://example.com/login"
                      value={appUrl}
                      onChange={(e) => {
                        setAppUrl(e.target.value);
                        if (e.target.value !== SAMPLE_APP_URL) {
                          setUseManualHtml(false);
                        }
                      }}
                    />
                  </div>
                  <button
                    className="btn btn-primary btn-lg"
                    disabled={analyzing}
                    onClick={() => void handleAnalyze(false, false)}
                  >
                    {analyzing ? <RefreshCw size={16} /> : <Globe size={16} />}
                    {analyzing ? 'Scanning...' : 'Scan Website'}
                  </button>
                </div>

                {analyzeError && (
                  <div className="alert-error">
                    <ShieldAlert size={16} />
                    <span>{analyzeError}</span>
                  </div>
                )}

                {pages.length > 0 && (
                  <div className="success-banner">
                    <div>
                      <strong>
                        Ready! Found {totalElements} elements on {pages.map((p) => p.pageName).join(', ')}
                      </strong>
                      <div className="muted" style={{ marginTop: 2 }}>
                        Sample detected:{' '}
                        {pages[0].elements
                          .slice(0, 4)
                          .map((e) => e.displayName)
                          .join(', ')}
                        {pages[0].elements.length > 4 ? '...' : ''}
                      </div>
                    </div>
                    <div className="row">
                      <button
                        className="btn btn-sm"
                        onClick={() => setShowXpathTable((v) => !v)}
                      >
                        {showXpathTable ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        {showXpathTable ? 'Hide XPaths' : 'View / Edit XPaths'}
                      </button>
                      <button className="btn btn-emerald" onClick={() => setActiveStep(2)}>
                        Next: Add Test Steps
                        <ArrowRight size={15} />
                      </button>
                    </div>
                  </div>
                )}

                {/* Optional XPath Inspector Drawer */}
                {showXpathTable && pages.length > 0 && (
                  <div className="drawer">
                    <div className="between">
                      <div>
                        <strong>Generated XPaths &amp; Password Protection</strong>
                        <span className="muted" style={{ marginLeft: 10 }}>
                          Click <strong>Highlight</strong> on any row to spotlight that object in the
                          application browser
                        </span>
                      </div>
                      {inspectorOpen && (
                        <button className="btn btn-sm" onClick={() => void handleCloseInspector()}>
                          Close Inspector Browser
                        </button>
                      )}
                    </div>
                    {pages.map((page, pIdx) => (
                      <div key={page.pageName} className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Field Name</th>
                              <th>Smart XPath</th>
                              <th>Quality</th>
                              <th>Sensitive</th>
                              <th>Verify in App</th>
                            </tr>
                          </thead>
                          <tbody>
                            {page.elements.map((el) => {
                              const hl = highlightResults[el.id];
                              return (
                                <tr key={el.id}>
                                  <td>
                                    <strong>{el.displayName}</strong>
                                    <div className="muted" style={{ fontSize: 11.5 }}>
                                      <code>{el.name}</code> ({el.category})
                                    </div>
                                  </td>
                                  <td style={{ minWidth: 260 }}>
                                    <input
                                      className="xpath-input"
                                      value={el.primaryXpath}
                                      onChange={(e) =>
                                        handleUpdateElement(pIdx, el.id, {
                                          primaryXpath: e.target.value,
                                        })
                                      }
                                    />
                                    {hl && (
                                      <div style={{ marginTop: 4 }}>
                                        <span
                                          className={`badge ${hl.found ? 'badge-green' : 'badge-amber'}`}
                                        >
                                          {hl.message}
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <span
                                      className={`badge ${
                                        el.isUnique && el.xpathScore >= 80
                                          ? 'badge-green'
                                          : 'badge-amber'
                                      }`}
                                    >
                                      {el.xpathScore}/100 {el.isUnique ? 'Unique' : 'Check'}
                                    </span>
                                  </td>
                                  <td>
                                    <button
                                      className="btn btn-sm"
                                      onClick={() =>
                                        handleUpdateElement(pIdx, el.id, {
                                          isSensitive: !el.isSensitive,
                                        })
                                      }
                                    >
                                      <Lock size={12} />
                                      {el.isSensitive ? 'Protected' : 'Normal'}
                                    </button>
                                  </td>
                                  <td>
                                    <button
                                      className="btn btn-primary btn-sm"
                                      disabled={highlightingId === el.id}
                                      onClick={() =>
                                        void handleHighlightObject(
                                          el.id,
                                          page.url,
                                          el.primaryXpath,
                                          el.displayName,
                                          true
                                        )
                                      }
                                    >
                                      <Crosshair size={13} />
                                      {highlightingId === el.id ? 'Finding...' : 'Highlight'}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}

                {/* Collapsible Advanced Options for Company Multi-Page & Auth */}
                <div>
                  <button
                    className="btn btn-sm"
                    onClick={() => setShowAdvancedScan((v) => !v)}
                  >
                    {showAdvancedScan ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    Company Login / Multi-Page Options
                  </button>

                  {showAdvancedScan && (
                    <div className="drawer" style={{ marginTop: 10 }}>
                      <div>
                        <strong style={{ fontSize: 13 }}>
                          1. Company Authentication (In-Memory Only — Never Saved to Generated Files)
                        </strong>
                        <select
                          className="select"
                          style={{ marginTop: 6 }}
                          value={authType}
                          onChange={(e) => {
                            setAuthType(e.target.value as AuthType);
                            setUseManualHtml(false);
                          }}
                        >
                          <option value="none">No Login Required (Public / Open Page)</option>
                          <option value="interactive-sso">
                            Company SSO / MFA / Okta / Azure AD (Sign in via Browser Window)
                          </option>
                          <option value="form-login">Standard Username + Password Login Form</option>
                          <option value="cookie-header">Session Cookie Header (from Browser DevTools)</option>
                          <option value="bearer-token">Bearer / JWT Token (Authorization Header)</option>
                          <option value="basic-auth">HTTP Basic Auth</option>
                        </select>
                      </div>

                      {authType === 'interactive-sso' && (
                        <div className="drawer" style={{ background: 'var(--surface)' }}>
                          <div className="muted">
                            Sign into your company SSO/MFA directly inside Chrome/Edge. Your password stays
                            in the browser and the session cookie stays only in local RAM for scanning.
                          </div>
                          <input
                            className="input"
                            placeholder="Company Login URL (defaults to main URL above)"
                            value={authLoginUrl}
                            onChange={(e) => setAuthLoginUrl(e.target.value)}
                          />
                          <div className="row">
                            <button className="btn btn-primary btn-sm" onClick={() => void handleStartSsoLogin()}>
                              1. Open SSO Login Browser
                            </button>
                            <button
                              className="btn btn-emerald btn-sm"
                              disabled={ssoStatus !== 'awaiting-login'}
                              onClick={() => void handleCaptureSsoSession()}
                            >
                              2. I&apos;m Logged In — Capture Session
                            </button>
                            {ssoSessionId && (
                              <button className="btn btn-sm" onClick={() => void handleClearSsoSession()}>
                                Clear Session
                              </button>
                            )}
                          </div>
                          {ssoInfo && <span className="badge badge-green">{ssoInfo}</span>}
                        </div>
                      )}

                      {(authType === 'form-login' || authType === 'basic-auth') && (
                        <div className="row">
                          {authType === 'form-login' && (
                            <input
                              className="input"
                              placeholder="Login Page URL (e.g. https://app.company.com/login)"
                              value={authLoginUrl}
                              onChange={(e) => setAuthLoginUrl(e.target.value)}
                            />
                          )}
                          <input
                            className="input"
                            style={{ flex: 1 }}
                            placeholder="Username / Email"
                            value={authUsername}
                            onChange={(e) => setAuthUsername(e.target.value)}
                          />
                          <input
                            className="input"
                            type="password"
                            style={{ flex: 1 }}
                            placeholder="Password (in-memory only)"
                            value={authPassword}
                            onChange={(e) => setAuthPassword(e.target.value)}
                          />
                        </div>
                      )}

                      {authType === 'bearer-token' && (
                        <input
                          className="input"
                          type="password"
                          placeholder="Paste Bearer / JWT token (used in-memory for scanning only)"
                          value={authToken}
                          onChange={(e) => setAuthToken(e.target.value)}
                        />
                      )}

                      {authType === 'cookie-header' && (
                        <input
                          className="input"
                          type="password"
                          placeholder="Paste Cookie header (e.g. JSESSIONID=...; session=...)"
                          value={authCookie}
                          onChange={(e) => setAuthCookie(e.target.value)}
                        />
                      )}

                      <div>
                        <strong style={{ fontSize: 13 }}>
                          2. Additional Company Pages to Scan Together (1 Page Object per URL)
                        </strong>
                        <textarea
                          className="textarea code"
                          rows={3}
                          style={{ marginTop: 6 }}
                          placeholder={'https://app.company.com/dashboard\nhttps://app.company.com/orders\nhttps://app.company.com/profile'}
                          value={additionalUrlsText}
                          onChange={(e) => setAdditionalUrlsText(e.target.value)}
                        />
                      </div>

                      <label className="row" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={crawlLinkedPages}
                          onChange={(e) => setCrawlLinkedPages(e.target.checked)}
                        />
                        <span>Automatically follow up to 3 linked pages on the same website</span>
                      </label>

                      <label className="row" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={useManualHtml}
                          onChange={(e) => setUseManualHtml(e.target.checked)}
                        />
                        <span>Offline / Firewall Mode: Use pasted HTML snapshot instead of live URL</span>
                      </label>

                      {useManualHtml && (
                        <div>
                          <div className="muted" style={{ marginBottom: 6 }}>
                            Paste page HTML (Right-click page → Inspect → Copy outerHTML):
                          </div>
                          <textarea
                            className="textarea code"
                            rows={6}
                            value={htmlSnapshot}
                            onChange={(e) => setHtmlSnapshot(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* STEP 2 PANEL */}
            {activeStep === 2 && (
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Step 2: Upload Excel or Feature File &amp; pick your tool</h2>
                    <p>
                      Upload an <strong>Excel / CSV test sheet</strong> (we auto-convert it into an
                      efficient <code>.feature</code> file + secured TestData), upload a{' '}
                      <code>.feature</code> file, or write steps directly below.
                    </p>
                  </div>
                  <div className="row">
                    <label className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={14} />
                      {excelConverting ? 'Converting Excel...' : 'Upload Excel / CSV'}
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        style={{ display: 'none' }}
                        onChange={(e) => void handleExcelUpload(e)}
                      />
                    </label>
                    <a
                      className="btn btn-sm"
                      href="/api/excel-template"
                      download="autobdd-testcase-template.xlsx"
                      style={{ textDecoration: 'none' }}
                    >
                      <Download size={14} />
                      Sample Excel (.xlsx)
                    </a>
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={14} />
                      Upload .feature
                      <input
                        type="file"
                        accept=".feature,.txt"
                        style={{ display: 'none' }}
                        onChange={handleFeatureUpload}
                      />
                    </label>
                    <button
                      className="btn btn-sm"
                      onClick={handleDownloadFeatureOnly}
                      title="Download generated .feature file"
                    >
                      <Download size={14} />
                      Download .feature
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setFeatureText(SAMPLE_FEATURE);
                        setExcelStatus('');
                      }}
                    >
                      Reset Demo
                    </button>
                  </div>
                </div>

                {excelStatus && (
                  <div className="success-banner">
                    <span>{excelStatus}</span>
                    <button className="btn btn-sm" onClick={handleDownloadFeatureOnly}>
                      <Download size={13} />
                      Save .feature File
                    </button>
                  </div>
                )}

                <textarea
                  className="textarea code"
                  rows={11}
                  value={featureText}
                  onChange={(e) => setFeatureText(e.target.value)}
                  placeholder="Feature: Login..."
                />

                <div>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>
                    Choose Your Automation Framework &amp; Language
                  </div>
                  <div className="tool-grid">
                    {TARGET_OPTIONS.map((tool) => (
                      <button
                        key={tool.id}
                        className={`tool-card ${targetTool === tool.id ? 'active' : ''}`}
                        onClick={() => setTargetTool(tool.id)}
                      >
                        <span className="tool-name">{tool.label}</span>
                        <span className="tool-desc">{tool.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="row" style={{ marginBottom: 8 }}>
                    <Shield size={16} color="#059669" />
                    <strong>How should passwords &amp; sensitive TestData be protected?</strong>
                  </div>
                  <div className="sec-grid">
                    {SECURITY_MODES.map((m) => (
                      <button
                        key={m.id}
                        className={`sec-card ${securityMode === m.id ? 'active' : ''}`}
                        onClick={() => setSecurityMode(m.id)}
                      >
                        <strong style={{ fontSize: 13 }}>{m.label}</strong>
                        <span className="muted" style={{ fontSize: 12 }}>
                          {m.desc}
                        </span>
                      </button>
                    ))}
                  </div>
                  {securityMode === 'aes-encrypted' && (
                    <div className="row" style={{ marginTop: 10 }}>
                      <span className="muted">Encryption Secret Key (optional — auto-generates random 256-bit key if blank):</span>
                      <input
                        className="input"
                        type={showSecret ? 'text' : 'password'}
                        style={{ maxWidth: 300 }}
                        placeholder="Leave blank for random 256-bit key"
                        value={encryptionSecret}
                        onChange={(e) => setEncryptionSecret(e.target.value)}
                      />
                      <button className="btn btn-sm" onClick={() => setShowSecret((s) => !s)}>
                        {showSecret ? 'Hide' : 'Show'}
                      </button>
                      <button className="btn btn-sm" onClick={generateStrongSecretKey}>
                        Generate Random Key
                      </button>
                    </div>
                  )}
                </div>

                {generateError && (
                  <div className="alert-error">
                    <ShieldAlert size={16} />
                    <span>{generateError}</span>
                  </div>
                )}

                <div className="between" style={{ paddingTop: 6 }}>
                  <button className="btn" onClick={() => setActiveStep(1)}>
                    <ArrowLeft size={15} />
                    Back to Website URL
                  </button>
                  <button
                    className="btn btn-primary btn-lg"
                    disabled={generating}
                    onClick={() => void handleGenerate()}
                  >
                    <Sparkles size={16} />
                    {generating ? 'Generating Files...' : 'Generate Automation Code'}
                  </button>
                </div>
              </section>
            )}

            {/* STEP 3 PANEL */}
            {activeStep === 3 && result && (
              <section className="panel">
                <div className="hero-dark-banner">
                  <div>
                    <h2 style={{ margin: 0, fontSize: 20 }}>
                      Your {currentToolLabel} Framework is Ready!
                    </h2>
                    <p>
                      Created <strong>{result.summary.totalFiles} files</strong> ·{' '}
                      <strong>
                        {result.summary.matchedStepsCount}/{result.summary.stepsCount}
                      </strong>{' '}
                      steps auto-connected ·{' '}
                      <strong>{result.summary.sensitiveFieldsCount}</strong> sensitive field(s)
                      secured
                    </p>
                  </div>

                  <div className="row">
                    <select
                      className="select"
                      style={{
                        width: 220,
                        background: '#1e293b',
                        color: '#f8fafc',
                        borderColor: '#334155',
                      }}
                      value={targetTool}
                      onChange={(e) => {
                        const next = e.target.value as TargetTool;
                        setTargetTool(next);
                        void handleGenerate(next, securityMode, true);
                      }}
                    >
                      {TARGET_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          Switch to: {t.label}
                        </option>
                      ))}
                    </select>
                    <button className="btn btn-emerald btn-lg" onClick={() => void handleDownloadZip()}>
                      <FolderArchive size={17} />
                      Download All (.zip)
                    </button>
                  </div>
                </div>

                <div className="between">
                  <div className="tabs-light">
                    <button
                      className={`tab-light-btn ${outputTab === 'files' ? 'active' : ''}`}
                      onClick={() => setOutputTab('files')}
                    >
                      Generated Files ({result.files.length})
                    </button>
                    <button
                      className={`tab-light-btn ${outputTab === 'testdata' ? 'active' : ''}`}
                      onClick={() => setOutputTab('testdata')}
                    >
                      Protected TestData ({result.testDataEntries.length})
                    </button>
                    <button
                      className={`tab-light-btn ${outputTab === 'mapping' ? 'active' : ''}`}
                      onClick={() => setOutputTab('mapping')}
                    >
                      Step Connections ({allStepsList.length})
                    </button>
                  </div>

                  <button className="btn btn-sm" onClick={() => setActiveStep(2)}>
                    <ArrowLeft size={14} />
                    Edit Steps / Settings
                  </button>
                </div>

                {outputTab === 'files' && (
                  <div className="code-studio">
                    <aside className="code-sidebar">
                      {result.files.map((f) => (
                        <button
                          key={f.path}
                          className={`file-btn ${activeFile?.path === f.path ? 'active' : ''}`}
                          onClick={() => setSelectedFilePath(f.path)}
                        >
                          <span className="file-btn-name">{f.path}</span>
                          <span className="file-btn-role">{friendlyCategoryLabel(f.category)}</span>
                        </button>
                      ))}
                    </aside>

                    <div className="code-viewer">
                      {activeFile && (
                        <>
                          <div className="code-topbar">
                            <div>
                              <code style={{ color: '#93c5fd', fontSize: 13 }}>{activeFile.path}</code>
                              <span style={{ color: '#64748b', marginLeft: 10, fontSize: 12 }}>
                                {friendlyCategoryLabel(activeFile.category)}
                              </span>
                            </div>
                            <div className="row">
                              <button
                                className="code-dark-btn"
                                onClick={() => void handleCopyFile(activeFile)}
                              >
                                {copiedPath === activeFile.path ? (
                                  <Check size={13} color="#34d399" />
                                ) : (
                                  <Copy size={13} />
                                )}
                                {copiedPath === activeFile.path ? 'Copied!' : 'Copy'}
                              </button>
                              <button
                                className="code-dark-btn"
                                onClick={() => handleDownloadSingleFile(activeFile)}
                              >
                                <Download size={13} />
                                Download File
                              </button>
                            </div>
                          </div>
                          <pre className="code-pre">{activeFile.content}</pre>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {outputTab === 'testdata' && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Scenario</th>
                          <th>Field</th>
                          <th>Masked Preview</th>
                          <th>Stored Value ({result.securityMode})</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.testDataEntries.map((entry, idx) => (
                          <tr key={`${entry.scenarioName}-${entry.key}-${idx}`}>
                            <td>{entry.scenarioName}</td>
                            <td>
                              <code>{entry.key}</code>
                            </td>
                            <td>
                              <code>{entry.plainPreview}</code>
                            </td>
                            <td style={{ maxWidth: 320, wordBreak: 'break-all' }}>
                              <code>{entry.storedValue}</code>
                            </td>
                            <td>
                              <span
                                className={`badge ${entry.isSensitive ? 'badge-green' : 'badge-blue'}`}
                              >
                                {entry.isSensitive ? 'Encrypted / Protected' : 'Standard'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {outputTab === 'mapping' && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Test Step</th>
                          <th>Action</th>
                          <th>Connected Page Element</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allStepsList.map((st, idx) => (
                          <tr key={idx}>
                            <td>
                              <strong>{st.keyword}</strong> {st.text}
                            </td>
                            <td>
                              <span className="badge badge-blue">{st.action}</span>
                            </td>
                            <td>
                              {st.matchedElementName ? (
                                <span className="badge badge-green">
                                  {st.matchedPageName}.{st.matchedElementName}
                                </span>
                              ) : st.action === 'navigate' ||
                                st.action === 'assertUrl' ||
                                st.action === 'assertTitle' ? (
                                <span className="muted">Browser navigation / check</span>
                              ) : (
                                <span className="badge badge-amber">Needs manual step body</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        ) : studioMode === 'recorder' ? (
          /* Katalon-Style Live Web Recorder */
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Live Web Step Recorder (Katalon-Style + Smart XPaths)</h2>
                <p>
                  Opens a real browser with an on-screen <strong>XPath Highlighter</strong> and
                  floating <strong>● Record / ✓ Verify Text / 👁 Verify Visible</strong> bar. Every
                  click, input, dropdown, and assertion is captured automatically with scored
                  XPaths!
                </p>
              </div>
              {recStatus === 'recording' && (
                <span className="badge badge-amber">● Recording Live...</span>
              )}
            </div>

            <div className="row">
              <div style={{ flex: 1, minWidth: 260 }}>
                <input
                  className="input input-lg"
                  placeholder="https://your-app-url.com"
                  value={recUrl}
                  onChange={(e) => setRecUrl(e.target.value)}
                />
              </div>
              {recStatus !== 'recording' ? (
                <button
                  className="btn btn-primary btn-lg"
                  disabled={recLaunching}
                  onClick={() => void handleStartRecording()}
                >
                  <Radio size={16} />
                  {recLaunching ? 'Opening Browser...' : 'Start Live Recording'}
                </button>
              ) : (
                <button className="btn btn-lg" style={{ background: '#dc2626', color: '#fff', borderColor: '#dc2626' }} onClick={() => void handleStopRecording()}>
                  <Square size={15} />
                  Stop Recording
                </button>
              )}
            </div>

            {recError && (
              <div className="alert-error">
                <ShieldAlert size={16} />
                <span>{recError}</span>
              </div>
            )}

            <div className="table-wrap" style={{ maxHeight: 390 }}>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Action</th>
                    <th>Recorded Gherkin Step</th>
                    <th>Smart XPath (Editable)</th>
                    <th>Value</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {recordedSteps.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: 28 }} className="muted">
                        Click <strong>Start Live Recording</strong> above to launch the recorder
                        browser and capture your test steps + XPaths automatically.
                      </td>
                    </tr>
                  ) : (
                    recordedSteps.map((st, idx) => (
                      <tr key={st.id}>
                        <td>{idx + 1}</td>
                        <td>
                          <span className="badge badge-blue">{st.action}</span>
                        </td>
                        <td>{st.gherkinLine}</td>
                        <td style={{ minWidth: 240 }}>
                          {st.element ? (
                            <div className="row" style={{ gap: 6 }}>
                              <input
                                className="xpath-input"
                                style={{ flex: 1 }}
                                value={st.element.primaryXpath}
                                onChange={(e) => handleUpdateRecordedXpath(st.id, e.target.value)}
                              />
                              <span
                                className={`badge ${
                                  st.element.isUnique && st.element.xpathScore >= 80
                                    ? 'badge-green'
                                    : 'badge-amber'
                                }`}
                              >
                                {st.element.xpathScore}
                              </span>
                            </div>
                          ) : (
                            <span className="muted">Page navigation</span>
                          )}
                        </td>
                        <td>
                          {st.maskedValue ? (
                            <code>{st.maskedValue}</code>
                          ) : (
                            <span className="muted">—</span>
                          )}
                          {st.isSensitive && (
                            <span className="badge badge-green" style={{ marginLeft: 6 }}>
                              <Lock size={10} /> Protected
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            {st.element && (
                              <button
                                className="btn btn-primary btn-sm"
                                title="Highlight this object in application"
                                disabled={highlightingId === st.id}
                                onClick={() =>
                                  void handleHighlightObject(
                                    st.id,
                                    st.pageUrl,
                                    st.element!.primaryXpath,
                                    st.element!.displayName,
                                    false
                                  )
                                }
                              >
                                <Crosshair size={13} />
                                {highlightingId === st.id ? '...' : 'Highlight'}
                              </button>
                            )}
                            <button
                              className="btn btn-sm"
                              title="Remove step"
                              onClick={() => handleDeleteRecordedStep(st.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="between">
              <span className="muted">
                {recordedSteps.length} step(s) captured across{' '}
                {new Set(recordedSteps.map((s) => s.pageName)).size} page(s)
              </span>
              <button
                className="btn btn-emerald btn-lg"
                disabled={recordedSteps.length === 0}
                onClick={() => void handleImportRecordedToStudio()}
              >
                <Sparkles size={16} />
                Use Recorded Steps &amp; Generate Code
                <ArrowRight size={16} />
              </button>
            </div>
          </section>
        ) : (
          /* Simple Flexible Code Converter Mode */
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Flexible Cross-Tool Code Converter</h2>
                <p>
                  Paste existing Selenium, Playwright, or UFT VBScript code and convert it cleanly
                  into any target framework with Page Objects &amp; Secured TestData.
                </p>
              </div>
              <button className="btn btn-sm" onClick={() => setSourceCode(SAMPLE_CONVERTER_CODE)}>
                Load Selenium Java Example
              </button>
            </div>

            <textarea
              className="textarea code"
              rows={9}
              value={sourceCode}
              onChange={(e) => setSourceCode(e.target.value)}
              placeholder="Paste your existing Page Object or Step Definition code here..."
            />

            <div>
              <div className="between" style={{ marginBottom: 8 }}>
                <strong>Pick Target Framework to Convert Into:</strong>
                {detectedSource && (
                  <span className="badge badge-blue">Auto-detected source: {detectedSource}</span>
                )}
              </div>
              <div className="tool-grid">
                {TARGET_OPTIONS.map((t) => (
                  <button
                    key={t.id}
                    className={`tool-card ${converterTarget === t.id ? 'active' : ''}`}
                    onClick={() => {
                      setConverterTarget(t.id);
                      void handleConvertCode(t.id);
                    }}
                  >
                    <span className="tool-name">{t.label}</span>
                    <span className="tool-desc">{t.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="between">
              <button
                className="btn btn-primary btn-lg"
                disabled={converting}
                onClick={() => void handleConvertCode(converterTarget)}
              >
                <ArrowRightLeft size={16} />
                {converting ? 'Converting...' : 'Convert Code'}
              </button>

              {result && (
                <button className="btn btn-emerald btn-lg" onClick={() => void handleDownloadZip()}>
                  <FolderArchive size={16} />
                  Download Converted Project (.zip)
                </button>
              )}
            </div>

            {result && (
              <div className="code-studio">
                <aside className="code-sidebar">
                  {result.files.map((f) => (
                    <button
                      key={f.path}
                      className={`file-btn ${activeFile?.path === f.path ? 'active' : ''}`}
                      onClick={() => setSelectedFilePath(f.path)}
                    >
                      <span className="file-btn-name">{f.path}</span>
                      <span className="file-btn-role">{friendlyCategoryLabel(f.category)}</span>
                    </button>
                  ))}
                </aside>
                <div className="code-viewer">
                  {activeFile && (
                    <>
                      <div className="code-topbar">
                        <code style={{ color: '#93c5fd', fontSize: 13 }}>{activeFile.path}</code>
                        <div className="row">
                          <button
                            className="code-dark-btn"
                            onClick={() => void handleCopyFile(activeFile)}
                          >
                            {copiedPath === activeFile.path ? (
                              <Check size={13} color="#34d399" />
                            ) : (
                              <Copy size={13} />
                            )}
                            {copiedPath === activeFile.path ? 'Copied!' : 'Copy'}
                          </button>
                          <button
                            className="code-dark-btn"
                            onClick={() => handleDownloadSingleFile(activeFile)}
                          >
                            <Download size={13} />
                            Download File
                          </button>
                        </div>
                      </div>
                      <pre className="code-pre">{activeFile.content}</pre>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
