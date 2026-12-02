import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AnalyzeRequest,
  ConvertCodeRequest,
  GeneratedFile,
  GenerateRequest,
} from '../shared/types.js';
import {
  analyzeApplicationUrl,
  captureInteractiveSsoSession,
  clearInteractiveSsoSession,
  startInteractiveSsoSession,
} from './analyzer/domFetcher.js';
import { validateXPathOnHtml } from './analyzer/xpathEngine.js';
import {
  closeInspectorBrowser,
  highlightElementInBrowser,
  HighlightRequest,
} from './analyzer/inspectorHighlight.js';
import { parseFeatureFile } from './parser/gherkinParser.js';
import { extractModelFromCode } from './parser/codeConverterParser.js';
import { convertExcelToFeature, createSampleExcelBuffer } from './parser/excelToFeature.js';
import { createZipBuffer, generateAutomationSuite } from './generators/index.js';
import {
  buildPagesAndFeatureFromRecordedSteps,
  getRecordingSnapshot,
  startLiveRecording,
  stopLiveRecording,
} from './recorder/liveRecorder.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  const allowedOrigins: Array<string | RegExp> = [
    /^https?:\/\/localhost(:\d+)?$/,
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  ];
  if (process.env.RENDER_EXTERNAL_URL) {
    allowedOrigins.push(process.env.RENDER_EXTERNAL_URL);
  }
  app.use(
    cors({
      origin: allowedOrigins,
    })
  );
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'BDD Automation Code Generator', localOnly: true });
  });

  app.post('/api/sso/start', async (req, res) => {
    if (process.env.RENDER === 'true' && !process.env.DISPLAY) {
      return res.status(400).json({
        error: 'Interactive SSO browser login requires running locally on your desktop. On Render cloud, use Session Cookie, Bearer Token, Form Login, or HTML Snapshot mode.',
      });
    }
    try {
      const { loginUrl } = req.body as { loginUrl?: string };
      if (!loginUrl) {
        return res.status(400).json({ error: 'Company login URL is required.' });
      }
      const session = await startInteractiveSsoSession(loginUrl);
      return res.json(session);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start interactive SSO browser.',
      });
    }
  });

  app.post('/api/sso/capture', async (req, res) => {
    try {
      const { sessionId } = req.body as { sessionId?: string };
      if (!sessionId) {
        return res.status(400).json({ error: 'sessionId is required.' });
      }
      const captured = await captureInteractiveSsoSession(sessionId);
      return res.json(captured);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to capture SSO session.',
      });
    }
  });

  app.post('/api/sso/clear', (req, res) => {
    const { sessionId } = req.body as { sessionId?: string };
    if (sessionId) clearInteractiveSsoSession(sessionId);
    return res.json({ cleared: true });
  });

  app.post('/api/recorder/start', async (req, res) => {
    if (process.env.RENDER === 'true' && !process.env.DISPLAY) {
      return res.status(400).json({
        error: 'Live visible Web Recorder requires running locally on your desktop. On Render cloud, use URL Scan, HTML Snapshot, or Excel Upload.',
      });
    }
    try {
      const { url } = req.body as { url?: string };
      if (!url) {
        return res.status(400).json({ error: 'Start URL is required to launch the Web Recorder.' });
      }
      const info = await startLiveRecording(url);
      return res.json(info);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to launch live recorder browser.',
      });
    }
  });

  app.get('/api/recorder/status/:id', (req, res) => {
    try {
      const info = getRecordingSnapshot(req.params.id);
      return res.json(info);
    } catch (err) {
      return res.status(404).json({
        error: err instanceof Error ? err.message : 'Recording session not found.',
      });
    }
  });

  app.post('/api/recorder/stop', async (req, res) => {
    try {
      const { recordingId } = req.body as { recordingId?: string };
      if (!recordingId) {
        return res.status(400).json({ error: 'recordingId is required.' });
      }
      const info = await stopLiveRecording(recordingId);
      return res.json(info);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to stop recording.',
      });
    }
  });

  app.post('/api/recorder/build', (req, res) => {
    try {
      const { steps, featureTitle } = req.body as { steps?: any[]; featureTitle?: string };
      const built = buildPagesAndFeatureFromRecordedSteps(steps || [], featureTitle);
      return res.json(built);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to build feature from recorded steps.',
      });
    }
  });

  app.post('/api/analyze', async (req, res) => {
    try {
      const body = req.body as AnalyzeRequest;
      if (!body.url && !body.htmlSnapshot) {
        return res.status(400).json({ error: 'Provide either an Application URL or an HTML snapshot.' });
      }
      const pages = await analyzeApplicationUrl(body);
      return res.json({ pages });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze application URL.',
      });
    }
  });

  app.post('/api/validate-xpath', (req, res) => {
    const { html, xpath } = req.body as { html?: string; xpath?: string };
    if (!html || !xpath) {
      return res.status(400).json({ error: 'Both html and xpath are required.' });
    }
    return res.json(validateXPathOnHtml(html, xpath));
  });

  app.post('/api/highlight', async (req, res) => {
    if (process.env.RENDER === 'true' && !process.env.DISPLAY) {
      return res.status(400).json({
        error: 'Visual browser Object Highlight requires running locally on your desktop (no display server on Render cloud).',
      });
    }
    try {
      const body = req.body as HighlightRequest;
      if (!body.xpath || (!body.url && !body.htmlSnapshot)) {
        return res.status(400).json({ error: 'Both xpath and url/htmlSnapshot are required.' });
      }
      const result = await highlightElementInBrowser(body);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to highlight object in application.',
      });
    }
  });

  app.post('/api/highlight/close', async (_req, res) => {
    await closeInspectorBrowser();
    return res.json({ closed: true });
  });

  app.post('/api/preview-mapping', (req, res) => {
    try {
      const { featureText, pages } = req.body as {
        featureText: string;
        pages: GenerateRequest['pages'];
      };
      const parsedFeature = parseFeatureFile(featureText || '', pages || []);
      return res.json({ parsedFeature });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to parse feature file.',
      });
    }
  });

  app.post('/api/excel-to-feature', async (req, res) => {
    try {
      const { fileBase64, csvText, fileName, pages } = req.body as {
        fileBase64?: string;
        csvText?: string;
        fileName?: string;
        pages?: GenerateRequest['pages'];
      };
      const buffer = fileBase64 ? Buffer.from(fileBase64, 'base64') : undefined;
      const converted = await convertExcelToFeature(
        { buffer, csvText, fileName },
        pages || []
      );
      return res.json(converted);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to convert Excel/CSV sheet to feature file.',
      });
    }
  });

  app.get('/api/excel-template', async (_req, res) => {
    try {
      const buf = await createSampleExcelBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="autobdd-testcase-template.xlsx"'
      );
      return res.send(buf);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create Excel template.',
      });
    }
  });

  app.post('/api/generate', (req, res) => {
    try {
      const body = req.body as GenerateRequest;
      if (!body.featureText || !body.featureText.trim()) {
        return res.status(400).json({ error: 'Feature file content is required.' });
      }
      const result = generateAutomationSuite(body);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Code generation failed.',
      });
    }
  });

  app.post('/api/convert', (req, res) => {
    try {
      const body = req.body as ConvertCodeRequest;
      if (!body.sourceCode || !body.sourceCode.trim()) {
        return res.status(400).json({ error: 'Source automation code is required for conversion.' });
      }
      const { detectedSource, page, syntheticFeatureText } = extractModelFromCode(body);
      const result = generateAutomationSuite({
        pages: [page],
        featureText: syntheticFeatureText,
        target: body.targetTool,
        securityMode: body.securityMode || 'aes-encrypted',
        appUrl: page.url,
      });
      return res.json({
        detectedSource,
        extractedPage: page,
        syntheticFeatureText,
        result,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Code conversion failed.',
      });
    }
  });

  app.post('/api/download-zip', async (req, res) => {
    try {
      const { files, archiveName } = req.body as {
        files: GeneratedFile[];
        archiveName?: string;
      };
      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'No generated files provided.' });
      }
      const zipBuffer = await createZipBuffer(files);
      const safeName = (archiveName || 'bdd-automation-framework').replace(/[^a-zA-Z0-9_-]+/g, '-');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.zip"`);
      return res.send(zipBuffer);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to package ZIP archive.',
      });
    }
  });

  // Serve static production frontend if built
  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

if (!process.env.VITEST) {
  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  const app = createApp();
  app.listen(port, host, () => {
    console.log(`BDD Code Generator API listening on http://${host}:${port}`);
  });
}
