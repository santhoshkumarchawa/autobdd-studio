import crypto from 'node:crypto';
import fs from 'node:fs';
import { Browser, BrowserContext, chromium, Page } from 'playwright-core';
import {
  AnalyzedElement,
  AnalyzedPage,
  ElementCategory,
  RecordedStep,
  RecordingSessionInfo,
  StepAction,
  XPathCandidate,
} from '../../shared/types.js';
import {
  derivePageName,
  isDynamicValue,
  toCamelCase,
} from '../analyzer/xpathEngine.js';
import { validateTargetUrl } from '../security/urlGuard.js';

const WINDOWS_BROWSER_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findLocalBrowserExecutable(): string | undefined {
  for (const p of WINDOWS_BROWSER_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

export interface RawBrowserEvent {
  action: StepAction;
  pageUrl: string;
  pageTitle: string;
  value?: string;
  tagName: string;
  inputType?: string;
  role?: string;
  label?: string;
  placeholder?: string;
  textContent?: string;
  ariaLabel?: string;
  dataTestId?: string;
  domId?: string;
  domName?: string;
  href?: string;
  candidates: XPathCandidate[];
}

const SENSITIVE_REGEX =
  /(password|passwd|passcode|pwd|secret|token|api[-_]?key|apikey|ssn|social[-_]?security|cvv|cvc|pin[-_]?code|credit[-_]?card|card[-_]?number|otp|auth)/i;

function classifyRecordedCategory(ev: RawBrowserEvent): ElementCategory {
  const tag = (ev.tagName || '').toLowerCase();
  const type = (ev.inputType || '').toLowerCase();
  const role = (ev.role || '').toLowerCase();
  if (tag === 'input') {
    if (type === 'password') return 'password';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (['submit', 'button', 'reset', 'image'].includes(type)) return 'button';
    return 'input';
  }
  if (tag === 'textarea') return 'textarea';
  if (tag === 'select') return 'select';
  if (tag === 'button' || role === 'button') return 'button';
  if (tag === 'a' || role === 'link') return 'link';
  if (role === 'alert') return 'alert';
  return 'text';
}

function suffixForCat(category: ElementCategory): string {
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
    default:
      return 'Element';
  }
}

function maskSecretPreview(val?: string): string | undefined {
  if (!val) return undefined;
  if (val.length <= 2) return '**';
  return `${val[0]}${'*'.repeat(Math.min(8, val.length - 2))}${val[val.length - 1]}`;
}

function formatGherkinStepText(
  step: Pick<RecordedStep, 'action' | 'value' | 'pageUrl' | 'element'>,
  isFirst: boolean
): string {
  const kw = step.action === 'navigate' && isFirst ? 'Given' : step.action.startsWith('assert') ? 'Then' : 'When';
  const target = step.element?.displayName || step.element?.name || 'element';

  switch (step.action) {
    case 'navigate':
      return `${kw} user navigates to "${step.pageUrl}"`;
    case 'type':
      return `${kw} user enters "${step.value ?? ''}" into ${target}`;
    case 'select':
      return `${kw} user selects "${step.value ?? ''}" from ${target}`;
    case 'check':
      return `${kw} user checks ${target}`;
    case 'uncheck':
      return `${kw} user unchecks ${target}`;
    case 'click':
      return `${kw} user clicks on ${target}`;
    case 'assertText':
      return `${kw} ${target} should contain "${step.value ?? ''}"`;
    case 'assertVisible':
    default:
      return `${kw} ${target} should be visible`;
  }
}

export function buildElementFromRawEvent(ev: RawBrowserEvent, pageName: string): AnalyzedElement {
  const category = classifyRecordedCategory(ev);
  const rawBase =
    ev.label ||
    ev.ariaLabel ||
    ev.placeholder ||
    ev.dataTestId ||
    ev.domName ||
    (!isDynamicValue(ev.domId) ? ev.domId : undefined) ||
    (ev.textContent && ev.textContent.length <= 32 ? ev.textContent : undefined) ||
    ev.tagName;

  let name = toCamelCase(rawBase || 'element');
  const suffix = suffixForCat(category);
  if (!name.toLowerCase().endsWith(suffix.toLowerCase())) {
    name = `${name}${suffix}`;
  }

  const displayName =
    ev.label ||
    ev.ariaLabel ||
    ev.placeholder ||
    (ev.textContent && ev.textContent.length <= 36 ? ev.textContent : '') ||
    name;

  const sortedCandidates = [...(ev.candidates || [])].sort((a, b) => {
    if (a.isUnique !== b.isUnique) return a.isUnique ? -1 : 1;
    return b.score - a.score;
  });
  const best = sortedCandidates[0] || {
    xpath: `//${ev.tagName || '*'}`,
    strategy: 'Fallback Tag',
    score: 40,
    matches: 1,
    isUnique: false,
  };

  const isSensitive =
    category === 'password' ||
    [ev.label, ev.ariaLabel, ev.placeholder, ev.domName, ev.domId, ev.dataTestId].some(
      (h) => Boolean(h && SENSITIVE_REGEX.test(h))
    );

  return {
    id: `${pageName}_${name}`,
    name,
    displayName,
    tagName: ev.tagName,
    inputType: ev.inputType,
    role: ev.role,
    category,
    label: ev.label,
    placeholder: ev.placeholder,
    textContent: ev.textContent?.slice(0, 100),
    ariaLabel: ev.ariaLabel,
    dataTestId: ev.dataTestId,
    domId: ev.domId,
    domName: ev.domName,
    href: ev.href,
    primaryXpath: best.xpath,
    xpathScore: best.score,
    isUnique: best.isUnique,
    isSensitive,
    sensitivityReason: isSensitive ? 'Detected sensitive credential/PII field' : undefined,
    alternatives: sortedCandidates.slice(0, 5),
    pageName,
    pageUrl: ev.pageUrl,
  };
}

export function buildPagesAndFeatureFromRecordedSteps(
  steps: RecordedStep[],
  featureTitle = 'Recorded User Journey'
): { pages: AnalyzedPage[]; generatedFeatureText: string } {
  const pagesMap = new Map<string, AnalyzedPage>();

  for (const st of steps) {
    if (!pagesMap.has(st.pageName)) {
      pagesMap.set(st.pageName, {
        url: st.pageUrl,
        title: st.pageTitle || st.pageName,
        pageName: st.pageName,
        fetchMethod: 'playwright-live',
        elements: [],
        formsCount: 1,
        linksCount: 0,
        discoveredLinks: [],
        analyzedAt: st.timestamp,
        warnings: [],
      });
    }
    if (st.element) {
      const page = pagesMap.get(st.pageName)!;
      if (!page.elements.some((e) => e.primaryXpath === st.element!.primaryXpath)) {
        page.elements.push(st.element);
      }
    }
  }

  const lines: string[] = [
    '@recorded',
    `Feature: ${featureTitle}`,
    '  Recorded live via AutoBDD Studio Web Recorder',
    '',
    '  Scenario: Recorded End-to-End Flow',
  ];

  let prevEffective: string | null = null;
  steps.forEach((st, idx) => {
    const rawLine = st.gherkinLine || formatGherkinStepText(st, idx === 0);
    const m = rawLine.match(/^(Given|When|Then|And|But)\s+(.+)$/i);
    if (m) {
      const kw = m[1];
      const body = m[2];
      const effective = kw === 'And' || kw === 'But' ? prevEffective || 'When' : kw;
      const outKw = prevEffective === effective ? 'And' : effective;
      prevEffective = effective;
      lines.push(`    ${outKw} ${body}`);
    } else {
      lines.push(`    When ${rawLine}`);
    }
  });

  return {
    pages: Array.from(pagesMap.values()),
    generatedFeatureText: lines.join('\n') + '\n',
  };
}

// Browser-side script injected into every page of the recording browser
const RECORDER_INIT_SCRIPT = `
(() => {
  if (window.__autoBddInstalled) return;
  window.__autoBddInstalled = true;

  let mode = 'record'; // 'record' | 'verify-text' | 'verify-visible'
  let hoveredEl = null;

  const DYNAMIC_RE = [
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    /^:r[0-9a-z]+:$/i,
    /^ember\\d+$/i,
    /^mui-\\d+$/i,
    /^ng-tns-c\\d+/i,
    /\\d{5,}/,
    /^css-[a-z0-9]{5,}$/i
  ];

  function isDynamic(val) {
    if (!val || !val.trim()) return true;
    return DYNAMIC_RE.some((re) => re.test(val.trim()));
  }

  function esc(str) {
    if (!str.includes("'")) return "'" + str + "'";
    if (!str.includes('"')) return '"' + str + '"';
    return "concat(" + str.split("'").map((p) => "'" + p + "'").join(", \"'\", ") + ")";
  }

  function getLabel(el) {
    const id = el.getAttribute('id');
    if (id) {
      const lbl = document.querySelector('label[for="' + id.replace(/"/g, '\\"') + '"]');
      if (lbl && lbl.textContent) return lbl.textContent.trim().replace(/\\s+/g, ' ');
    }
    const wrap = el.closest('label');
    if (wrap && wrap.textContent) {
      const clone = wrap.cloneNode(true);
      clone.querySelectorAll('input,select,textarea,button').forEach((n) => n.remove());
      const t = clone.textContent.trim().replace(/\\s+/g, ' ');
      if (t) return t;
    }
    return '';
  }

  function evalXPath(expr, target) {
    try {
      const snap = document.evaluate(expr, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      let includes = false;
      for (let i = 0; i < snap.snapshotLength; i++) {
        if (snap.snapshotItem(i) === target) { includes = true; break; }
      }
      return { matches: snap.snapshotLength, includes };
    } catch {
      return { matches: 0, includes: false };
    }
  }

  function buildCandidates(el) {
    const tag = el.tagName.toLowerCase();
    const list = [];
    const seen = new Set();

    function push(xpath, strategy, baseScore, dynWarn) {
      if (!xpath || seen.has(xpath)) return;
      seen.add(xpath);
      const res = evalXPath(xpath, el);
      if (!res.includes || res.matches === 0) return;
      const isUnique = res.matches === 1;
      let score = baseScore;
      if (!isUnique) score = Math.max(20, baseScore - Math.min(40, (res.matches - 1) * 12));
      if (dynWarn) score = Math.max(15, score - 30);
      list.push({ xpath, strategy, score, matches: res.matches, isUnique, isDynamicWarning: !!dynWarn });
    }

    ['data-testid', 'data-test', 'data-cy', 'data-qa'].forEach((attr) => {
      const v = el.getAttribute(attr);
      if (v && v.trim()) push('//' + tag + '[@' + attr + '=' + esc(v.trim()) + ']', 'Test Attribute (' + attr + ')', 100, false);
    });

    const id = el.getAttribute('id');
    if (id && id.trim()) push('//' + tag + '[@id=' + esc(id.trim()) + ']', isDynamic(id) ? 'ID (Dynamic Warning)' : 'Unique ID', 96, isDynamic(id));

    const name = el.getAttribute('name');
    if (name && name.trim()) push('//' + tag + '[@name=' + esc(name.trim()) + ']', 'Name Attribute', 92, isDynamic(name));

    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) push('//' + tag + '[@aria-label=' + esc(aria.trim()) + ']', 'ARIA Label', 90, false);

    const ph = el.getAttribute('placeholder');
    if (ph && ph.trim()) push('//' + tag + '[@placeholder=' + esc(ph.trim()) + ']', 'Placeholder', 86, false);

    const lbl = getLabel(el);
    if (lbl && lbl.length <= 60) {
      push('//label[normalize-space(.)=' + esc(lbl) + ']/following::' + tag + '[1]', 'Label Anchor', 84, false);
    }

    const txt = (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ');
    if (txt && txt.length > 0 && txt.length <= 55) {
      push('//' + tag + '[normalize-space(.)=' + esc(txt) + ']', 'Exact Text', 88, false);
    }

    const type = el.getAttribute('type');
    const val = el.getAttribute('value');
    if (tag === 'input' && type && val) {
      push("//input[@type=" + esc(type) + " and @value=" + esc(val) + "]", 'Type + Value', 85, false);
    }

    // Indexed fallback if none unique
    if (!list.some((c) => c.isUnique) && list.length > 0) {
      const best = list.slice().sort((a, b) => b.score - a.score)[0];
      const snap = document.evaluate(best.xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      for (let i = 0; i < snap.snapshotLength; i++) {
        if (snap.snapshotItem(i) === el) {
          push('(' + best.xpath + ')[' + (i + 1) + ']', 'Indexed Fallback', 58, true);
          break;
        }
      }
    }

    if (list.length === 0) {
      // Absolute minimal relative fallback
      push('//' + tag, 'Tag Fallback', 35, true);
    }

    return list.sort((a, b) => (a.isUnique !== b.isUnique ? (a.isUnique ? -1 : 1) : b.score - a.score));
  }

  function extractTarget(el) {
    let target = el;
    if (target && target.nodeType === 3) target = target.parentElement;
    if (!target) return null;
    const interactive = target.closest('button, a, input, select, textarea, [role="button"], [role="link"]');
    return (mode === 'record' && interactive) ? interactive : target;
  }

  function emit(action, el, value) {
    if (!el || typeof window.__autoBddRecordEvent !== 'function') return;
    const candidates = buildCandidates(el);
    window.__autoBddRecordEvent({
      action,
      pageUrl: window.location.href,
      pageTitle: document.title || '',
      value,
      tagName: el.tagName.toLowerCase(),
      inputType: el.getAttribute('type') || undefined,
      role: el.getAttribute('role') || undefined,
      label: getLabel(el) || undefined,
      placeholder: el.getAttribute('placeholder') || undefined,
      textContent: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 80) || undefined,
      ariaLabel: el.getAttribute('aria-label') || undefined,
      dataTestId: el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-cy') || undefined,
      domId: el.getAttribute('id') || undefined,
      domName: el.getAttribute('name') || undefined,
      href: el.getAttribute('href') || undefined,
      candidates
    });
  }

  function setupOverlay() {
    if (!document.body || document.getElementById('__autobdd-hud')) return;

    const highlight = document.createElement('div');
    highlight.id = '__autobdd-highlight';
    highlight.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483645;border:2px solid #2563eb;background:rgba(37,99,235,0.08);border-radius:4px;display:none;transition:all 60ms ease;';

    const tip = document.createElement('div');
    tip.id = '__autobdd-tip';
    tip.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;background:#0f172a;color:#93c5fd;font:11px/1.35 monospace;padding:4px 8px;border-radius:6px;border:1px solid #334155;display:none;max-width:420px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 18px rgba(0,0,0,0.35);';

    const hud = document.createElement('div');
    hud.id = '__autobdd-hud';
    hud.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#0f172a;color:#f8fafc;padding:8px 10px;border-radius:12px;border:1px solid #334155;box-shadow:0 12px 28px rgba(0,0,0,0.45);display:flex;align-items:center;gap:6px;font:600 12px system-ui,sans-serif;';

    function mkBtn(id, label, activeColor) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = id;
      b.textContent = label;
      b.style.cssText = 'border:1px solid #334155;background:#1e293b;color:#cbd5e1;padding:5px 9px;border-radius:8px;cursor:pointer;font:600 11.5px system-ui,sans-serif;';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        mode = id;
        refreshButtons();
      });
      b._activeColor = activeColor;
      return b;
    }

    const bRec = mkBtn('record', '● Record', '#dc2626');
    const bTxt = mkBtn('verify-text', '✓ Verify Text', '#059669');
    const bVis = mkBtn('verify-visible', '👁 Verify Visible', '#2563eb');
    const btns = [bRec, bTxt, bVis];

    function refreshButtons() {
      btns.forEach((b) => {
        const active = b.dataset.mode === mode;
        b.style.background = active ? b._activeColor : '#1e293b';
        b.style.color = active ? '#ffffff' : '#cbd5e1';
        b.style.borderColor = active ? b._activeColor : '#334155';
      });
    }
    refreshButtons();

    hud.appendChild(bRec);
    hud.appendChild(bTxt);
    hud.appendChild(bVis);
    document.body.appendChild(highlight);
    document.body.appendChild(tip);
    document.body.appendChild(hud);

    document.addEventListener('mousemove', (e) => {
      if (hud.contains(e.target)) {
        highlight.style.display = 'none';
        tip.style.display = 'none';
        return;
      }
      const el = extractTarget(e.target);
      if (!el || el === document.body || el === document.documentElement) return;
      hoveredEl = el;
      const r = el.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.left = r.left + 'px';
      highlight.style.top = r.top + 'px';
      highlight.style.width = r.width + 'px';
      highlight.style.height = r.height + 'px';

      const cands = buildCandidates(el);
      const best = cands[0];
      tip.textContent = (best ? '[' + best.score + '] ' + best.xpath : el.tagName.toLowerCase());
      tip.style.display = 'block';
      tip.style.left = Math.max(8, Math.min(window.innerWidth - 430, r.left)) + 'px';
      tip.style.top = Math.max(8, r.top - 26) + 'px';
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupOverlay);
  } else {
    setupOverlay();
  }

  document.addEventListener('click', (e) => {
    const hud = document.getElementById('__autobdd-hud');
    if (hud && hud.contains(e.target)) return;
    const el = extractTarget(e.target);
    if (!el) return;

    if (mode === 'verify-text') {
      e.preventDefault();
      e.stopPropagation();
      const txt = (el.innerText || el.textContent || el.value || '').trim().replace(/\\s+/g, ' ');
      emit('assertText', el, txt);
      return;
    }
    if (mode === 'verify-visible') {
      e.preventDefault();
      e.stopPropagation();
      emit('assertVisible', el);
      return;
    }

    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if ((tag === 'input' && !['submit', 'button', 'reset', 'checkbox', 'radio'].includes(type)) || tag === 'textarea' || tag === 'select') {
      return; // handled by change/input events
    }
    if (tag === 'input' && type === 'checkbox') {
      emit(el.checked ? 'check' : 'uncheck', el);
      return;
    }
    emit('click', el);
  }, true);

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();

    if (tag === 'select') {
      const opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex].text.trim() : el.value;
      emit('select', el, opt);
      return;
    }
    if (tag === 'input' && type === 'checkbox') {
      emit(el.checked ? 'check' : 'uncheck', el);
      return;
    }
    if ((tag === 'input' && !['submit', 'button', 'reset', 'checkbox', 'radio'].includes(type)) || tag === 'textarea') {
      emit('type', el, el.value || '');
    }
  }, true);
})();
`;

interface ActiveRecording {
  id: string;
  status: 'recording' | 'stopped';
  url: string;
  browser?: Browser;
  context?: BrowserContext;
  page?: Page;
  steps: RecordedStep[];
  createdAt: number;
}

const recordings = new Map<string, ActiveRecording>();
const RECORDING_TTL_MS = 30 * 60 * 1000;

function pruneOldRecordings() {
  const now = Date.now();
  for (const [id, rec] of recordings.entries()) {
    if (now - rec.createdAt > RECORDING_TTL_MS) {
      recordings.delete(id);
      void rec.browser?.close().catch(() => undefined);
    }
  }
}

export function appendRecordedBrowserEvent(recSteps: RecordedStep[], ev: RawBrowserEvent): RecordedStep[] {
  const pageName = derivePageName(ev.pageUrl, ev.pageTitle);
  const element = buildElementFromRawEvent(ev, pageName);

  // Deduplicate consecutive typing on the exact same element XPath
  const last = recSteps[recSteps.length - 1];
  if (
    ev.action === 'type' &&
    last &&
    last.action === 'type' &&
    last.element?.primaryXpath === element.primaryXpath
  ) {
    last.value = ev.value;
    last.maskedValue = element.isSensitive ? maskSecretPreview(ev.value) : ev.value;
    last.gherkinLine = formatGherkinStepText(
      { action: 'type', value: ev.value, pageUrl: ev.pageUrl, element },
      false
    );
    return recSteps;
  }

  const step: RecordedStep = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    action: ev.action,
    pageUrl: ev.pageUrl,
    pageTitle: ev.pageTitle,
    pageName,
    value: ev.value,
    maskedValue: element.isSensitive ? maskSecretPreview(ev.value) : ev.value,
    isSensitive: element.isSensitive,
    element,
    gherkinLine: formatGherkinStepText(
      { action: ev.action, value: ev.value, pageUrl: ev.pageUrl, element },
      recSteps.length === 0
    ),
  };

  recSteps.push(step);
  return recSteps;
}

export async function startLiveRecording(startUrl: string): Promise<RecordingSessionInfo> {
  pruneOldRecordings();
  const validated = validateTargetUrl(startUrl);
  const executablePath = findLocalBrowserExecutable();

  const browser = await chromium.launch({
    headless: false,
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    args: ['--no-sandbox'],
  });

  const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const page = await context.newPage();

  const id = crypto.randomUUID();
  const rec: ActiveRecording = {
    id,
    status: 'recording',
    url: validated.toString(),
    browser,
    context,
    page,
    steps: [
      {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        action: 'navigate',
        pageUrl: validated.toString(),
        pageTitle: '',
        pageName: derivePageName(validated.toString()),
        isSensitive: false,
        gherkinLine: `Given user navigates to "${validated.toString()}"`,
      },
    ],
    createdAt: Date.now(),
  };
  recordings.set(id, rec);

  await page.exposeFunction('__autoBddRecordEvent', (ev: RawBrowserEvent) => {
    if (rec.status !== 'recording') return;
    appendRecordedBrowserEvent(rec.steps, ev);
  });

  await page.addInitScript(RECORDER_INIT_SCRIPT);

  page.on('close', () => {
    rec.status = 'stopped';
  });

  await page.goto(validated.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
  const title = await page.title().catch(() => '');
  if (rec.steps[0]) {
    rec.steps[0].pageTitle = title;
    rec.steps[0].pageName = derivePageName(page.url(), title);
  }

  return getRecordingSnapshot(id);
}

export function getRecordingSnapshot(recordingId: string): RecordingSessionInfo {
  const rec = recordings.get(recordingId);
  if (!rec) {
    throw new Error('Recording session not found or expired.');
  }
  const { pages, generatedFeatureText } = buildPagesAndFeatureFromRecordedSteps(rec.steps);
  return {
    recordingId: rec.id,
    status: rec.status,
    url: rec.url,
    steps: rec.steps,
    pages,
    generatedFeatureText,
  };
}

export function getActiveRecordingPage(recordingId?: string): Page | undefined {
  if (!recordingId) return undefined;
  const rec = recordings.get(recordingId);
  if (rec && rec.status === 'recording' && rec.page && !rec.page.isClosed()) {
    return rec.page;
  }
  return undefined;
}

export async function stopLiveRecording(recordingId: string): Promise<RecordingSessionInfo> {
  const rec = recordings.get(recordingId);
  if (!rec) {
    throw new Error('Recording session not found or expired.');
  }
  rec.status = 'stopped';
  await rec.browser?.close().catch(() => undefined);
  rec.browser = undefined;
  rec.context = undefined;
  rec.page = undefined;
  return getRecordingSnapshot(recordingId);
}
