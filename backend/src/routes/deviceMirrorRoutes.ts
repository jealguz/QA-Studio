import { Router } from 'express';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';

const bundledScrcpyDir = path.resolve(__dirname, '../../../tools/scrcpy');
const bundledScrcpyExe = path.join(bundledScrcpyDir, 'scrcpy.exe');

function resolveScrcpyCommand() {
  if (fs.existsSync(bundledScrcpyExe)) {
    return { bin: bundledScrcpyExe, cwd: bundledScrcpyDir };
  }
  const envBin = process.env.SCRCPY_BIN;
  if (envBin) {
    return { bin: envBin, cwd: path.dirname(envBin) };
  }
  return { bin: 'scrcpy', cwd: undefined };
}

export function createDeviceMirrorRouter(): Router {
  const router = Router();
  let scrcpyProcess: ChildProcess | null = null;

  router.post('/api/scrcpy/launch', (req, res) => {
    const { serial } = req.body ?? {};
    const { bin, cwd } = resolveScrcpyCommand();
    const args = serial ? ['-s', String(serial)] : [];

    if (bin !== 'scrcpy' && !fs.existsSync(bin)) {
      return res.status(404).json({
        launched: false,
        error: `No se encontró scrcpy en ${bin}`,
      });
    }

    try {
      const child = spawn(bin, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });

      child.on('error', (err) => {
        console.error('Error al lanzar scrcpy:', err.message);
      });

      child.unref();
      scrcpyProcess = child;
      return res.json({ launched: true, serial: serial ?? 'default', bin });
    } catch (error) {
      return res.status(500).json({
        launched: false,
        error: 'No se pudo iniciar scrcpy',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  return router;
}