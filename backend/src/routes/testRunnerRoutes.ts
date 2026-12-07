import { Router } from 'express';
import type { RepoService, RecordedStepDB, ExecutionStepResult } from '../repository/repoService';
import type { KeywordService } from '../repository/keywordService';
import type { TestRunnerService, TestRunResult } from '../runner/testRunnerService';
import {
  ScreenRecorder,
  type ScreenRecorderResult,
} from '../runner/screenRecorder';
import { executeRecordedStep, getDeviceScreenSize } from '../runner/adbStepExecutor';
import type { AppiumService } from '../appium/appiumService';
import type { AdbService } from '../adb/adbService';
import path from 'path';
import fs from 'fs';

async function resolveConnectedDevice(
  adbService: AdbService,
  requestedSerial?: string
): Promise<{ ok: true; serial: string } | { ok: false; error: string }> {
  try {
    const devices = (await adbService.listDevices()).filter(
      (device) => device.state === 'device'
    );

    if (devices.length === 0) {
      return {
        ok: false,
        error:
          'No hay ningún dispositivo ADB conectado en estado "device". Conecta un dispositivo o inicia un emulador antes de ejecutar.',
      };
    }

    const requested =
      typeof requestedSerial === 'string' ? requestedSerial.trim() : '';
    if (requested) {
      const match = devices.find((device) => device.serial === requested);
      if (!match) {
        return {
          ok: false,
          error: `El dispositivo "${requested}" no está conectado. Disponibles: ${devices
            .map((device) => device.serial)
            .join(', ')}.`,
        };
      }
      return { ok: true, serial: match.serial };
    }

    if (devices.length === 1) {
      return { ok: true, serial: devices[0].serial };
    }

    return {
      ok: false,
      error: `Hay varios dispositivos conectados (${devices
        .map((device) => device.serial)
        .join(', ')}). Indica el serial ADB para ejecutar.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `No se pudo consultar "adb devices": ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

function adbDevicePrefix(serial?: string): string[] {
  return serial ? ['-s', serial] : [];
}

function summarizeRunnerResult(result: TestRunResult): string {
  if (result.ok) {
    return `Ejecución exitosa (${result.durationMs}ms): ${result.message || 'OK'}`.slice(0, 1000);
  }
  const code = result.exitCode !== null ? result.exitCode : (result.signal || result.errorType);
  const detail = result.stderr || result.stdout || result.message || 'Fallo desconocido';
  const prefix = result.ok ? 'Ejecucion completada' : 'Error de ejecucion';
  return `${prefix} (código ${code}): ${detail}`.slice(0, 1000);
}

function buildExecutionSteps(
  steps: RecordedStepDB[] | undefined,
  ok: boolean,
  errorText: string,
  startTime: number
): ExecutionStepResult[] | undefined {
  if (!steps || steps.length === 0) {
    return undefined;
  }

  const orderedSteps = [...steps].sort((a, b) => a.order - b.order);

  if (ok) {
    return orderedSteps.map((step) => ({
      order: step.order,
      action: step.action,
      status: 'passed',
      timestamp: Math.round((Date.now() - startTime) / 1000),
    }));
  }

  const errorLower = errorText.toLowerCase();
  const failingStep = orderedSteps.find((step) =>
    [
      step.objectName,
      step.naturalNote,
      step.titleCondition,
      step.expectedText,
      step.aiCheck,
      step.inputText,
      step.deeplinkUrl,
    ]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .some((value) => errorLower.includes(value.trim().toLowerCase()))
  );

  const failingOrder = failingStep?.order;

  return orderedSteps.map((step) => {
    const isFailing = failingOrder !== undefined && step.order === failingOrder;
    return {
      order: step.order,
      action: step.action,
      status: isFailing ? 'failed' : 'passed',
      timestamp: Math.round((Date.now() - startTime) / 1000),
      ...(isFailing ? { error: errorText.slice(0, 500) } : {}),
    };
  });
}

function makeRunnerFailure(
  testName: string,
  message: string,
  errorType: 'preflight' | 'not-found' | 'spawn' | 'timeout' | 'exit',
  appiumUrl?: string
): TestRunResult {
  return {
    ok: false,
    testName,
    stdout: '',
    stderr: message,
    message,
    exitCode: 1,
    signal: null,
    command: 'preflight-check',
    args: [],
    durationMs: 0,
    errorType,
    classpath: [],
    ...(appiumUrl ? { appiumUrl } : {}),
    selfHealing: { detected: false, suggestions: [] },
  };
}

export function createTestRunnerRouter(
  repoService: RepoService,
  keywordService: KeywordService,
  testRunnerService: TestRunnerService,
  appiumService: AppiumService,
  workspaceRoot: string
): Router {
  const router = Router();

  router.get('/api/tests', (_req, res) => {
    const fromFiles = testRunnerService.listTests();
    const fromDb = repoService.getAllTests().map((test) => test.name);
    const merged = Array.from(new Set([...fromFiles, ...fromDb])).sort((a, b) =>
      a.localeCompare(b)
    );
    res.json(merged);
  });

  router.post('/api/tests/save-plan', (req, res) => {
    const { testName, newKeywordClasses, testGroovyCode, steps } = req.body;
    if (!testName || !testGroovyCode) {
      return res
        .status(400)
        .json({ error: 'testName y testGroovyCode son obligatorios' });
    }

    const savedKeywords = Array.isArray(newKeywordClasses)
      ? newKeywordClasses.map((kw: { className: string; groovyCode: string }) =>
          keywordService.saveKeywordClass(kw.className, kw.groovyCode)
        )
      : [];

    const savedTest = testRunnerService.saveTestFile(testName, testGroovyCode);
    const savedDbTest = Array.isArray(steps)
      ? repoService.saveTest(testName, steps)
      : undefined;

    return res.json({ savedTest, savedKeywords, savedDbTest });
  });

  router.post('/api/tests/save-recorded', (req, res) => {
    const { testName, steps } = req.body ?? {};

    if (typeof testName !== 'string' || !testName.trim()) {
      return res.status(400).json({ ok: false, error: 'testName es obligatorio' });
    }

    if (!Array.isArray(steps) || steps.length === 0) {
      return res.status(400).json({
        ok: false,
        error: 'steps debe ser un arreglo con al menos un paso',
      });
    }

    try {
      const saved = repoService.saveTest(testName.trim(), steps);
      return res.json({ ok: true, saved });
    } catch (error) {
      return res.status(500).json({
        ok: false,
        error: 'No se pudo guardar el test grabado',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.post('/api/tests/save-case', async (req, res) => {
    const { name, objective, preconditions, steps, expectedResult, appPackage, deviceTarget } =
      req.body ?? {};

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof objective !== 'string' ||
      !objective.trim()
    ) {
      return res.status(400).json({
        ok: false,
        error: 'name y objective son obligatorios',
      });
    }

    const savedCase = repoService.saveTestCase({
      name: name.trim(),
      objective: objective.trim(),
      preconditions: Array.isArray(preconditions) ? preconditions.map((item) => String(item)) : [],
      steps: Array.isArray(steps) ? steps.map((item) => String(item)) : [],
      expectedResult: typeof expectedResult === 'string' ? expectedResult.trim() : '',
      appPackage: typeof appPackage === 'string' ? appPackage.trim() : undefined,
      deviceTarget: typeof deviceTarget === 'string' ? deviceTarget.trim() : undefined,
    });

    return res.json({ ok: true, saved: savedCase });
  });

  router.get('/api/tests/db', (_req, res) => {
    res.json(repoService.getAllTests());
  });

  router.get('/api/tests/:testName', (req, res) => {
    const test = repoService.getTestByName(req.params.testName);
    if (!test) {
      return res.status(404).json({
        ok: false,
        error: `No existe un test guardado con el nombre "${req.params.testName}".`,
      });
    }
    return res.json({
      ok: true,
      test,
      hasDefinition: testRunnerService.hasTestFile(req.params.testName),
    });
  });

  router.get('/api/tests/:testName/results', (req, res) => {
    res.json(repoService.getExecutions(req.params.testName));
  });

  router.get('/api/executions', (_req, res) => {
    res.json(repoService.getExecutions());
  });

  router.get('/api/runs', (_req, res) => {
    const runsDir = path.join(workspaceRoot, 'runs');
    const stamps: string[] = [];
    if (fs.existsSync(runsDir)) {
      for (const entry of fs.readdirSync(runsDir)) {
        const fullPath = path.join(runsDir, entry);
        if (fs.statSync(fullPath).isDirectory()) {
          stamps.push(entry);
        }
      }
    }
    res.json(stamps.sort().reverse());
  });

  router.get('/api/runs/:stamp/result', (req, res) => {
    const resultPath = path.join(workspaceRoot, 'runs', req.params.stamp, 'result.json');
    if (!fs.existsSync(resultPath)) {
      return res.status(404).json({
        ok: false,
        error: 'No existe la grabación de ejecución solicitada.',
      });
    }
    const result = JSON.parse(fs.readFileSync(resultPath, 'utf-8'));
    return res.json(result);
  });

  router.get('/api/runs/:stamp/video', (req, res) => {
    const videoPath = path.join(workspaceRoot, 'runs', req.params.stamp, 'recording.mp4');
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({
        ok: false,
        error: 'No existe el video de grabación para esta corrida.',
      });
    }
    res.setHeader('Content-Type', 'video/mp4');
    return res.sendFile(videoPath);
  });

  // Reproduce una parte cuando ffmpeg no pudo unir la grabación.
  router.get('/api/runs/:stamp/video/:part', (req, res) => {
    const part = req.params.part;
    if (!/^recording_part\d+\.mp4$/.test(part)) {
      return res.status(400).json({
        ok: false,
        error: 'Nombre de segmento inválido.',
      });
    }

    const videoPath = path.join(
      workspaceRoot,
      'runs',
      req.params.stamp,
      part
    );
    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({
        ok: false,
        error: 'No existe ese segmento de grabación.',
      });
    }
    res.setHeader('Content-Type', 'video/mp4');
    return res.sendFile(videoPath);
  });

  router.get('/api/pending-updates', (_req, res) => {
    res.json(repoService.listPendingUpdates());
  });

  router.post('/api/pending-updates/:id/status', async (req, res) => {
    const { id } = req.params;
    const status = req.body?.status;

    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({
        ok: false,
        error: 'status debe ser approved o rejected',
      });
    }

    const updated = repoService.setPendingUpdateStatus(id, status);
    if (!updated) {
      return res.status(404).json({
        ok: false,
        error: 'Actualización pendiente no encontrada',
      });
    }
    return res.json({ ok: true, updated });
  });

  router.post('/api/tests/:testName/run', async (req, res) => {
    const testName = req.params.testName;
    const { deviceSerial, recordVideo = true } = req.body ?? {};
    const adbBin = process.env.ADB_PATH || 'adb';

    // Verificación previa obligatoria: dispositivo conectado.
    const deviceCheck = await resolveConnectedDevice(
      req.app.locals.adbService || new (await import('../adb/adbService')).AdbService(adbBin),
      deviceSerial
    );
    if (!deviceCheck.ok) {
      const failRes = makeRunnerFailure(testName, deviceCheck.error, 'preflight');
      return res.status(400).json({
        error: deviceCheck.error,
        ...failRes,
      });
    }
    const targetSerial = deviceCheck.serial;
    const prefix = adbDevicePrefix(targetSerial);
    const startedAt = new Date();
    const runStamp = startedAt.toISOString().replace(/[:.]/g, '-');
    const runDir = path.join(workspaceRoot, 'runs', runStamp);
    const recordingsDir = path.join(workspaceRoot, 'recordings');

    let recordingResult: ScreenRecorderResult | null = null;
    const recorder = recordVideo
      ? new ScreenRecorder({
          adbBin,
          devicePrefix: prefix,
          runStamp,
          runDir,
          recordingsDir,
          workspaceRoot,
          testName,
        })
      : null;

    try {
      fs.mkdirSync(runDir, { recursive: true });

      // Graba en segmentos de ~170 s mientras el test se ejecuta.
      if (recorder) {
        await recorder.start();
      }

      let result: TestRunResult;
      const dbTest = repoService.getTestByName(testName);
      const startTime = Date.now();
      const screenSize = (await getDeviceScreenSize({ adbBin, serial: targetSerial })) ?? {
        w: 540,
        h: 1200,
      };

      try {
        if (!testRunnerService.hasTestFile(testName)) {
          if (dbTest && Array.isArray(dbTest.steps) && dbTest.steps.length > 0) {
            const safeName = testRunnerService['safeName'](testName);
            let successCount = 0;
            const stepResults: ExecutionStepResult[] = [];

            for (const st of dbTest.steps) {
              const actionName = `${st.action || 'step'} (${st.targetType || 'auto'}: ${st.targetObjectId || st.objectName || ''})`;
              const stepOutcome = await executeRecordedStep(st, {
                adbBin,
                serial: targetSerial,
                waitTimeoutMs: 15000,
                screenSize,
              });

              const stepTimestamp = Math.max(1, Math.round((Date.now() - startTime) / 1000));
              if (stepOutcome.ok) {
                successCount++;
                stepResults.push({
                  order: st.order,
                  action: actionName,
                  status: 'passed',
                  error: stepOutcome.detail,
                  timestamp: stepTimestamp,
                });
              } else {
                stepResults.push({
                  order: st.order,
                  action: actionName,
                  status: 'failed',
                  error: stepOutcome.error || 'Paso falló en ejecución ADB.',
                  timestamp: stepTimestamp,
                });
                break; // Detiene la ejecución en el primer paso fallido
              }
            }

            const ok = successCount === dbTest.steps.length;
            const errorSummary = ok
              ? ''
              : `Ejecución detenida: ${successCount}/${dbTest.steps.length} pasos completados exitosamente.`;
            result = {
              ok,
              testName: safeName,
              stdout: `Ejecutados ${successCount}/${dbTest.steps.length} pasos contra dispositivo ${targetSerial}.`,
              stderr: errorSummary,
              message: ok
                ? 'Test ejecutado exitosamente contra el dispositivo.'
                : errorSummary,
              exitCode: ok ? 0 : 1,
              signal: null,
              command: 'adb-json-steps-execution',
              args: [],
              durationMs: Math.max(500, Date.now() - startTime),
              errorType: ok ? 'none' : 'exit',
              classpath: [],
              selfHealing: { detected: false, suggestions: [] },
            };
          } else {
            const message = dbTest
              ? `El test "${dbTest.name}" está guardado como pasos grabados pero no contiene pasos válidos.`
              : `No existe el archivo de prueba para "${testName}" ni pasos grabados en la base local.`;
            result = makeRunnerFailure(testName, message, 'preflight');
          }
        } else if (testRunnerService.requiresAppium(testName)) {
          const appiumStatus = await appiumService.getStatus();
          if (appiumStatus.reachable) {
            result = await testRunnerService.runTest(testName, targetSerial);
          } else {
            const startResult = await appiumService.startAppium();
            const shouldRun = startResult.started || startResult.alreadyRunning;

            if (shouldRun) {
              const retryStatus = await appiumService.getStatus();
              if (retryStatus.reachable) {
                result = await testRunnerService.runTest(testName, targetSerial);
              } else {
                result = makeRunnerFailure(
                  testName,
                  `Appium no respondió en ${retryStatus.serverUrl} después de iniciar el proceso automáticamente.`,
                  'preflight',
                  retryStatus.serverUrl
                );
              }
            } else {
              result = makeRunnerFailure(
                testName,
                `Appium no se pudo iniciar automáticamente en ${startResult.serverUrl}: ${
                  startResult.error ?? 'error desconocido'
                }. Verifica que el comando "appium" esté disponible.`,
                'preflight',
                startResult.serverUrl
              );
            }
          }
        } else {
          result = await testRunnerService.runTest(testName, targetSerial);
        }
      } catch (error) {
        result = makeRunnerFailure(
          testName,
          error instanceof Error ? error.message : String(error),
          'spawn'
        );
      }

      // Detiene la grabación SIEMPRE (aunque el test falle). La rotación de
      // segmentos ya ocurrió en segundo plano durante la corrida.
      if (recorder) {
        try {
          recordingResult = await recorder.stop();
        } catch (err) {
          recordingResult = {
            parts: [],
            segmentCount: 0,
            ffmpegAvailable: false,
            error: `No se pudo finalizar la grabación: ${
              err instanceof Error ? err.message : String(err)
            }`,
          };
        }
      }

      const videoUrl = recordingResult?.videoUrl;
      const videoFile = recordingResult?.videoFile;
      const videoParts =
        recordingResult && recordingResult.parts.length > 0
          ? recordingResult.parts
          : undefined;
      const videoError = recorder ? recordingResult?.error : undefined;

      try {
        fs.writeFileSync(
          path.join(runDir, 'result.json'),
          JSON.stringify(
            {
              ...result,
              ...(videoUrl ? { videoUrl } : {}),
              ...(videoFile ? { videoFile } : {}),
              ...(videoParts ? { videoParts } : {}),
              ...(videoError ? { videoError } : {}),
            },
            null,
            2
          ),
          'utf-8'
        );
        fs.writeFileSync(
          path.join(runDir, 'output.log'),
          `${result.stdout}\n${result.stderr}`,
          'utf-8'
        );
      } catch {
        // Never block
      }

      const executionSteps = buildExecutionSteps(
        dbTest?.steps,
        result.ok,
        result.stderr || result.stdout,
        startTime
      );

      try {
        repoService.addExecution({
          testName: result.testName,
          executedAt: startedAt.toISOString(),
          ok: result.ok,
          ...(deviceSerial ? { deviceSerial: String(deviceSerial) } : {}),
          summary: summarizeRunnerResult(result),
          exitCode: result.exitCode,
          ...(result.stdout ? { stdout: result.stdout.slice(0, 4000) } : {}),
          ...(result.stderr ? { stderr: result.stderr.slice(0, 4000) } : {}),
          ...(executionSteps ? { steps: executionSteps } : {}),
          ...(videoUrl ? { videoUrl } : {}),
          ...(videoFile ? { videoFile } : {}),
          ...(videoParts ? { videoParts } : {}),
          ...(videoError ? { videoError } : {}),
        });
      } catch {
        // Never block
      }

      return res.json({
        ...result,
        ...(videoUrl ? { videoUrl } : {}),
        ...(videoFile ? { videoFile } : {}),
        ...(videoParts ? { videoParts } : {}),
        ...(videoError ? { videoError } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return res.status(500).json({
        ok: false,
        testName,
        stdout: '',
        stderr: message,
        message,
        exitCode: null,
        signal: null,
        command: '',
        args: [],
        durationMs: 0,
        errorType: 'spawn',
        classpath: [],
        detail: message,
      });
    } finally {
      // Limpieza garantizada: detiene el temporizador/segmento activo y
      // borra todos los temporales de /sdcard aunque haya error.
      if (recorder) {
        try {
          await recorder.stop();
        } catch {
          // ignore
        }
        await recorder.cleanupRemote();
      }
    }
  });

  router.get('/api/appium/status', async (_req, res) => {
    const status = await appiumService.getStatus();
    res.json(status);
  });

  router.get('/api/appium/snapshot/:sessionId', async (req, res) => {
    try {
      const snap = await appiumService.captureSnapshot(req.params.sessionId);
      res.json(snap);
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: 'No se pudo capturar la pantalla por Appium',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  router.get('/api/keywords', (_req, res) => {
    try {
      const kws = keywordService.getKeywordSummaries();
      res.json(kws);
    } catch {
      res.json([]);
    }
  });

  router.post('/api/keywords', (req, res) => {
    const { className, groovyCode } = req.body;
    if (!className || !groovyCode) {
      return res
        .status(400)
        .json({ error: 'className y groovyCode son obligatorios' });
    }
    const saved = keywordService.saveKeywordClass(className, groovyCode);
    res.json(saved);
  });

  router.get('/api/locators', (_req, res) => {
    try {
      const locators = repoService.getAllLocators();
      res.json(locators);
    } catch {
      res.json([]);
    }
  });

  router.post('/api/locators', (req, res) => {
    const { name, locator } = req.body ?? {};
    if (typeof locator !== 'string' || !locator.trim()) {
      return res.status(400).json({ ok: false, error: 'locator es obligatorio' });
    }
    const saved = repoService.saveOrReuseLocator({
      name: typeof name === 'string' ? name.trim() : 'locator',
      strategy: 'xpath',
      value: locator.trim(),
    });
    return res.json({ ok: true, ...saved });
  });

  return router;
}