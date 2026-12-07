import { Router } from 'express';
import type { LlmClient } from '../ai/llmClient';
import type { AiPlannerService } from '../ai/aiPlannerService';
import type { AiVerifyService } from '../ai/aiVerifyService';
import type { AppiumService } from '../appium/appiumService';
import type { AdbService } from '../adb/adbService';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';

const execFileAsync = promisify(execFile);

export function createAiRouter(
  llmClient: LlmClient,
  aiPlannerService: AiPlannerService,
  aiVerifyService: AiVerifyService,
  appiumService: AppiumService,
  adbService: AdbService,
  workspaceRoot: string
): Router {
  const router = Router();

  router.get('/api/ai/status', (_req, res) => {
    const status = llmClient.getConfig();
    return res.json({
      configured: status.configured,
      provider: status.provider,
      baseUrl: status.configured ? status.baseUrl : undefined,
      model: status.configured ? status.model : undefined,
    });
  });

  router.post('/api/ai/generate-case', async (req, res) => {
    const { prompt, appPackage, deviceTarget } = req.body ?? {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ ok: false, error: 'prompt es obligatorio' });
    }

    try {
      const result = await aiPlannerService.generateTestCase({
        prompt: prompt.trim(),
        appPackage: typeof appPackage === 'string' ? appPackage.trim() : undefined,
      });
      return res.json({ ok: true, generated: result });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo generar el caso de prueba con IA',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/ai/verify-screen', async (req, res) => {
    const { check, serial, sessionId, screenText: reqScreenText } = req.body ?? {};
    if (typeof check !== 'string' || !check.trim()) {
      return res.status(400).json({ ok: false, error: 'check es obligatorio' });
    }

    let screenText = typeof reqScreenText === 'string' ? reqScreenText : '';
    if (!screenText.trim()) {
      if (sessionId) {
        try {
          const snap = await appiumService.captureSnapshot(String(sessionId));
          if (snap.pageSourceXml) {
            screenText = snap.pageSourceXml;
          }
        } catch {
          // Fallback a ADB si falla Appium
        }
      }
      if (!screenText.trim()) {
        try {
          const adbBin = process.env.ADB_PATH || 'adb';
          const prefix = serial ? ['-s', String(serial).trim()] : [];
          await execFileAsync(adbBin, [...prefix, 'shell', 'uiautomator', 'dump', '/sdcard/uidump.xml']);
          const { stdout } = await execFileAsync(adbBin, [...prefix, 'shell', 'cat', '/sdcard/uidump.xml'], {
            maxBuffer: 15 * 1024 * 1024,
          });
          screenText = stdout;
        } catch {
          // Ignorar si ADB dump falla
        }
      }
    }

    try {
      const verification = await aiVerifyService.verifyScreen({
        check: check.trim(),
        screenText,
      });
      return res.json({ ok: true, verification });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo verificar la pantalla con IA',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  return router;
}