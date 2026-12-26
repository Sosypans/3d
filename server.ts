import express from 'express';
import multer from 'multer';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const SCRIPT_PATH = path.resolve(__dirname, 'server', 'blender_convert.py');
const TEMP_ROOT = path.resolve(os.tmpdir(), 'blendcraft-studio');
fs.mkdirSync(TEMP_ROOT, { recursive: true });

interface BlenderProbeResult {
  installed: boolean;
  path: string | null;
  version: string | null;
}

let cachedProbe: BlenderProbeResult | null = null;

async function probeBlender(): Promise<BlenderProbeResult> {
  if (cachedProbe) return cachedProbe;
  const candidates = ['blender', '/usr/bin/blender', '/usr/local/bin/blender'];
  for (const bin of candidates) {
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 4000 });
      const firstLine = stdout.split('\n')[0]?.trim() || 'Blender';
      cachedProbe = { installed: true, path: bin, version: firstLine };
      return cachedProbe;
    } catch {
      // try next candidate
    }
  }
  cachedProbe = { installed: false, path: null, version: null };
  return cachedProbe;
}

function safeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(TEMP_ROOT, `${prefix}-`));
  const resolved = path.resolve(dir);
  if (!resolved.startsWith(TEMP_ROOT + path.sep)) {
    throw new Error('Unsafe temporary directory resolution.');
  }
  return resolved;
}

function cleanupDir(dir: string | null) {
  if (!dir) return;
  const resolved = path.resolve(dir);
  if (!resolved.startsWith(TEMP_ROOT + path.sep)) return;
  try {
    fs.rmSync(resolved, { recursive: true, force: true });
  } catch {
    // ignore cleanup failures
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB cap
});

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  // Live Blender / conversion pipeline probe
  app.get('/api/pipeline/status', async (_req, res) => {
    const blender = await probeBlender();
    res.json({
      blenderInstalled: blender.installed,
      blenderVersion: blender.version,
      blenderPath: blender.path,
      pythonAvailable: fs.existsSync(SCRIPT_PATH),
      fallbackParser: 'Native Binary SDNA Parser (Blender 2.4x–5.x, Zstd/Gzip, CustomData meshes, UVs, Principled BSDF, packed images, hierarchy)',
      supportedImportFormats: ['blend', 'glb', 'gltf', 'fbx', 'obj', 'mtl', 'stl', 'ply'],
      supportedExportFormats: ['glb', 'gltf', 'fbx', 'obj', 'stl', 'package'],
    });
  });

  // Download the exact Blender headless Python script
  app.get('/api/blend/script', (_req, res) => {
    if (!fs.existsSync(SCRIPT_PATH)) {
      res.status(404).json({ error: 'blender_convert.py not found.' });
      return;
    }
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="blender_convert.py"');
    res.sendFile(SCRIPT_PATH);
  });

  // Convert or inspect an uploaded .blend file
  app.post('/api/blend/convert', upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No .blend file uploaded.' });
      return;
    }

    const originalName = path.basename(file.originalname || 'model.blend');
    if (!originalName.toLowerCase().endsWith('.blend')) {
      res.status(400).json({ error: 'Invalid file extension. Please upload a .blend file.' });
      return;
    }

    const blender = await probeBlender();
    if (blender.installed && blender.path && fs.existsSync(SCRIPT_PATH)) {
      let workDir: string | null = null;
      try {
        workDir = safeTempDir('blend-job');
        const inputPath = path.resolve(workDir, 'input.blend');
        const outputGlb = path.resolve(workDir, 'output.glb');
        const manifestPath = path.resolve(workDir, 'manifest.json');
        fs.writeFileSync(inputPath, file.buffer);

        await execFileAsync(
          blender.path,
          [
            '--background',
            inputPath,
            '--python',
            SCRIPT_PATH,
            '--',
            '--output',
            outputGlb,
            '--manifest',
            manifestPath,
            '--format',
            'glb',
          ],
          { timeout: 120000 },
        );

        if (fs.existsSync(outputGlb)) {
          const glbBase64 = fs.readFileSync(outputGlb).toString('base64');
          const manifest = fs.existsSync(manifestPath)
            ? JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
            : {};
          res.json({
            mode: 'blender-headless',
            glbBase64,
            report: {
              filename: originalName,
              sourceFormat: 'blend',
              pipelineUsed: 'blender-headless',
              ...manifest,
              parsedAt: new Date().toISOString(),
            },
          });
          return;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Headless Blender execution failed.';
        res.json({
          mode: 'use-client-parser',
          reason: `Headless Blender conversion error: ${message}`,
        });
        return;
      } finally {
        cleanupDir(workDir);
      }
    }

    // No Blender binary on host: client runs fast zero-copy binary SDNA parser locally
    res.json({
      mode: 'use-client-parser',
      reason: 'Headless Blender binary not installed on this server.',
    });
  });

  const httpServer = http.createServer(app);

  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BlendCraft Studio running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
