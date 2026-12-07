import { Router } from 'express';
import { execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';
import type { AdbService } from '../adb/adbService';

const execFileAsync = promisify(execFile);

function adbDevicePrefix(serial?: string): string[] {
  return serial ? ['-s', serial] : [];
}

export function createAdbRouter(adbService: AdbService): Router {
  const router = Router();

  router.get('/api/adb/devices', async (_req, res) => {
    try {
      const devices = await adbService.listDevices();
      return res.json(devices);
    } catch (error) {
      return res.status(500).json({
        error: 'No se pudieron listar los dispositivos ADB',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.get('/api/adb/packages', async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      const { stdout } = await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'pm',
        'list',
        'packages',
      ]);
      const packages = stdout
        .split('\n')
        .map((line) => line.replace(/^package:/, '').trim())
        .filter((pkg) => pkg.length > 0)
        .sort((a, b) => a.localeCompare(b));
      return res.json(packages);
    } catch (error) {
      return res.status(500).json({
        error: 'No se pudieron listar los paquetes instalados',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/launch-app', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const packageName = typeof req.body?.packageName === 'string' ? req.body.packageName.trim() : '';
    if (!packageName) {
      return res.status(400).json({ ok: false, error: 'packageName es obligatorio' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'monkey',
        '-p',
        packageName,
        '-c',
        'android.intent.category.LAUNCHER',
        '1',
      ]);
      return res.json({ ok: true, packageName });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: `No se pudo iniciar la app ${packageName}`,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/stop-app', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const packageName = typeof req.body?.packageName === 'string' ? req.body.packageName.trim() : '';
    if (!packageName) {
      return res.status(400).json({ ok: false, error: 'packageName es obligatorio' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'am',
        'force-stop',
        packageName,
      ]);
      return res.json({ ok: true, packageName });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: `No se pudo detener la app ${packageName}`,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.get('/api/adb/screen', async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    const adbBin = process.env.ADB_PATH || 'adb';
    const args = serial
      ? ['-s', serial, 'exec-out', 'screencap', '-p']
      : ['exec-out', 'screencap', '-p'];
    try {
      const { stdout } = await execFileAsync(adbBin, args, {
        encoding: 'buffer',
        maxBuffer: 20 * 1024 * 1024,
      });
      res.setHeader('Content-Type', 'image/png');
      return res.send(stdout);
    } catch (error) {
      return res.status(500).json({
        error: 'No se pudo capturar la pantalla por ADB',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/tap', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const x = Number(req.body?.x);
    const y = Number(req.body?.y);
    if (Number.isNaN(x) || Number.isNaN(y)) {
      return res.status(400).json({ ok: false, error: 'x e y deben ser numéricos' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      await execFileAsync(adbBin, [...adbDevicePrefix(serial), 'shell', 'input', 'tap', String(x), String(y)]);
      return res.json({ ok: true, x, y });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo enviar el tap por ADB',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/swipe', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const x1 = Number(req.body?.x1);
    const y1 = Number(req.body?.y1);
    const x2 = Number(req.body?.x2);
    const y2 = Number(req.body?.y2);
    const duration = Number(req.body?.duration) || 300;
    if ([x1, y1, x2, y2].some(Number.isNaN)) {
      return res.status(400).json({ ok: false, error: 'x1, y1, x2, y2 deben ser numéricos' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'input',
        'swipe',
        String(x1),
        String(y1),
        String(x2),
        String(y2),
        String(duration),
      ]);
      return res.json({ ok: true, x1, y1, x2, y2, duration });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo enviar el swipe por ADB',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/wake', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const adbBin = process.env.ADB_PATH || 'adb';
    const prefix = adbDevicePrefix(serial);
    try {
      const run = async (subArgs: string[]) =>
        execFileAsync(adbBin, [...prefix, ...subArgs]);
      await run(['shell', 'input', 'keyevent', '224']);
      await run(['shell', 'wm', 'dismiss-keyguard']);
      await run(['shell', 'svc', 'power', 'stayon', 'true']);
      return res.json({ ok: true });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo despertar el dispositivo',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/input-text', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (!text) {
      return res.status(400).json({ ok: false, error: 'text es obligatorio' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    const encoded = text.replace(/ /g, '%s');
    try {
      await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'input',
        'text',
        encoded,
      ]);
      return res.json({ ok: true, text });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo escribir el texto por ADB',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/deeplink', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      return res.status(400).json({ ok: false, error: 'url es obligatoria' });
    }
    const adbBin = process.env.ADB_PATH || 'adb';
    try {
      await execFileAsync(adbBin, [
        ...adbDevicePrefix(serial),
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        url,
      ]);
      return res.json({ ok: true, url });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo abrir el deeplink',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/adb/wait-text', async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ ok: false, error: 'text es obligatorio' });
    }
    const timeoutMs = Math.min(
      Math.max(Number(req.body?.timeoutMs) || 15000, 1000),
      60000
    );
    const adbBin = process.env.ADB_PATH || 'adb';
    const prefix = adbDevicePrefix(serial);
    const wanted = text.toLowerCase();
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        await execFileAsync(adbBin, [
          ...prefix,
          'shell',
          'uiautomator',
          'dump',
          '/sdcard/uidump.xml',
        ]);
        const { stdout } = await execFileAsync(
          adbBin,
          [...prefix, 'shell', 'cat', '/sdcard/uidump.xml'],
          { maxBuffer: 15 * 1024 * 1024 }
        );
        if (stdout.toLowerCase().includes(wanted)) {
          return res.json({ ok: true, text, found: true });
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      return res.status(404).json({
        ok: false,
        error: `Texto "${text}" no apareció en pantalla tras ${timeoutMs}ms`,
      });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'Error al esperar texto en pantalla',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.get('/api/adb/elements', async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    const adbBin = process.env.ADB_PATH || 'adb';
    const prefix = adbDevicePrefix(serial);
    try {
      await execFileAsync(adbBin, [
        ...prefix,
        'shell',
        'uiautomator',
        'dump',
        '/sdcard/uidump.xml',
      ]);
      const { stdout } = await execFileAsync(
        adbBin,
        [...prefix, 'shell', 'cat', '/sdcard/uidump.xml'],
        { maxBuffer: 15 * 1024 * 1024 }
      );
      const elements: unknown[] = [];
      const nodeRegex = /<node\s+([^>]+)>/g;
      let match: RegExpExecArray | null;
      while ((match = nodeRegex.exec(stdout)) !== null) {
        const attrStr = match[1];
        const attrs: Record<string, string> = {};
        const attrRegex = /([a-zA-Z0-9:]+)="([^"]*)"/g;
        let attrMatch: RegExpExecArray | null;
        while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
          attrs[attrMatch[1]] = attrMatch[2];
        }
        elements.push({
          className: attrs['class'] || '',
          resourceId: attrs['resource-id'] || '',
          text: attrs['text'] || '',
          contentDesc: attrs['content-desc'] || '',
          bounds: attrs['bounds'] || '[0,0][0,0]',
          checkable: attrs['checkable'] === 'true',
          checked: attrs['checked'] === 'true',
          clickable: attrs['clickable'] === 'true',
          enabled: attrs['enabled'] === 'true',
          focusable: attrs['focusable'] === 'true',
          focused: attrs['focused'] === 'true',
          scrollable: attrs['scrollable'] === 'true',
          selected: attrs['selected'] === 'true',
        });
      }
      return res.json({ ok: true, elements });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudieron extraer elementos por ADB (uiautomator)',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  return router;
}