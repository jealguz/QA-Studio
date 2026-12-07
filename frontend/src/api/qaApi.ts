export type DeviceTarget = 'physical' | 'emulator';

export type StepActionType =
  | 'tap'
  | 'swipe'
  | 'scrollDown'
  | 'scrollUntilTitle'
  | 'input'
  | 'wait'
  | 'waitForText'
  | 'assert'
  | 'deeplink'
  | 'aiVerify';

export type TargetType = 'auto' | 'id' | 'name' | 'xpath' | 'coords';

export interface RecordedStepInput {
  order: number;
  action: StepActionType;
  targetObjectId?: string;
  targetType?: TargetType;
  /** Logical name assigned by the user to an unnamed object. */
  objectName?: string;
  titleCondition?: string;
  expectedText?: string;
  inputText?: string;
  deeplinkUrl?: string;
  /** Natural-language check for AI screen verification. */
  aiCheck?: string;
  naturalNote?: string;
  /** Clasificación de producto (genérico vs específico) y nombre del producto */
  productScope?: 'generic' | 'specific';
  productName?: string;
  scrollMaxAttempts?: number;
}

export interface UiElementNode {
  id: number;
  resourceId: string;
  text: string;
  contentDesc: string;
  className: string;
  clickable: boolean;
  bounds: string;
}

export interface AppiumElement extends UiElementNode {
  accessibilityId?: string;
  index?: number;
}

interface BoundsRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function parseRect(bounds: string): BoundsRect | null {
  const match = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  return {
    x1: Number(match[1]),
    y1: Number(match[2]),
    x2: Number(match[3]),
    y2: Number(match[4]),
  };
}

function findSmallestAtPoint(
  elements: UiElementNode[],
  devX: number,
  devY: number
): UiElementNode | null {
  let best: { el: UiElementNode; area: number } | null = null;
  for (const el of elements) {
    const b = parseRect(el.bounds);
    if (!b) continue;
    if (devX >= b.x1 && devX <= b.x2 && devY >= b.y1 && devY <= b.y2) {
      const area = Math.max(1, (b.x2 - b.x1) * (b.y2 - b.y1));
      if (!best || area < best.area) {
        best = { el, area };
      }
    }
  }
  return best?.el ?? null;
}

export function resolveElementAtPoint(
  appiumElements: AppiumElement[],
  adbElements: UiElementNode[],
  devX: number,
  devY: number
): { element: UiElementNode | null; strategy: 'appium' | 'adb' | 'none' } {
  if (appiumElements.length > 0) {
    const hit = findSmallestAtPoint(appiumElements, devX, devY);
    if (hit) return { element: hit, strategy: 'appium' };
  }
  if (adbElements.length > 0) {
    const hit = findSmallestAtPoint(adbElements, devX, devY);
    if (hit) return { element: hit, strategy: 'adb' };
  }
  return { element: null, strategy: 'none' };
}

const API_BASE = 'http://localhost:3001';

export async function getHealth() {
  const res = await fetch(`${API_BASE}/health`);
  return res.json();
}

export async function getAdbDevices() {
  const res = await fetch(`${API_BASE}/api/adb/devices`);
  return res.json();
}

export async function getAppiumStatus() {
  const res = await fetch(`${API_BASE}/api/appium/status`);
  return res.json();
}

export async function getLocators() {
  const res = await fetch(`${API_BASE}/api/locators`);
  return res.json();
}

export async function saveLocator(payload: {
  name: string;
  strategy: 'accessibilityId' | 'resourceId' | 'text' | 'xpath';
  value: string;
  screen?: string;
}) {
  const res = await fetch(`${API_BASE}/api/locators`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function getKeywords() {
  const res = await fetch(`${API_BASE}/api/keywords`);
  return res.json();
}

export async function planTestCase(payload: {
  testName: string;
  deviceTarget: DeviceTarget;
  appPackage: string;
  steps: RecordedStepInput[];
}) {
  const res = await fetch(`${API_BASE}/api/ai/plan-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function saveTestPlan(payload: {
  testName: string;
  newKeywordClasses: { className: string; groovyCode: string }[];
  testGroovyCode: string;
  steps?: RecordedStepInput[];
}) {
  const res = await fetch(`${API_BASE}/api/tests/save-plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export interface GeneratedTestCase {
  testName: string;
  usedLlm: boolean;
  objective: string;
  preconditions: string[];
  steps: string[];
  expectedResult: string;
}

export async function generateTestCase(payload: {
  prompt: string;
  appPackage?: string;
  testName?: string;
}): Promise<GeneratedTestCase> {
  const res = await fetch(`${API_BASE}/api/ai/generate-case`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function saveTestCase(payload: {
  name: string;
  objective: string;
  preconditions: string[];
  steps: string[];
  expectedResult: string;
  appPackage?: string;
  deviceTarget?: string;
}): Promise<{ ok: boolean; saved?: GeneratedTestCase }> {
  const res = await fetch(`${API_BASE}/api/tests/save-case`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export type PendingUpdateStatus = 'pending' | 'approved' | 'rejected';

export interface PendingUpdate {
  id: string;
  testName: string;
  stepOrder?: number;
  locatorId?: string;
  objectName?: string;
  failingStrategy?: string;
  failingValue?: string;
  suggestedStrategy?: string;
  suggestedValue?: string;
  reason?: string;
  status: PendingUpdateStatus;
  createdAt: string;
}

export async function getPendingUpdates() {
  const res = await fetch(`${API_BASE}/api/pending-updates`);
  return res.json();
}

export async function resolvePendingUpdate(
  id: string,
  status: 'approved' | 'rejected'
) {
  const res = await fetch(
    `${API_BASE}/api/pending-updates/${encodeURIComponent(id)}/status`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }
  );
  return res.json();
}

export interface AiVerifyResult {
  ok?: boolean;
  usedLlm?: boolean;
  matches?: boolean;
  confidence?: number;
  reason?: string;
  evidence?: string[];
  source?: string;
  screenText?: string;
  error?: string;
  detail?: string;
}

export async function verifyScreenWithAi(payload: {
  check: string;
  serial?: string;
  sessionId?: string;
  screenText?: string;
}): Promise<AiVerifyResult> {
  const res = await fetch(`${API_BASE}/api/ai/verify-screen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function saveRecordedTest(payload: {
  testName: string;
  steps: RecordedStepInput[];
}) {
  const res = await fetch(`${API_BASE}/api/tests/save-recorded`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export interface ExecutionStepResult {
  order: number;
  action: string;
  status: 'passed' | 'failed';
  error?: string;
}

export interface ExecutionVideoPart {
  segment: number;
  file: string;
  url: string;
  bytes?: number;
}

export interface ExecutionRecord {
  testName: string;
  executedAt: string;
  ok: boolean;
  deviceSerial?: string;
  summary: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  steps?: ExecutionStepResult[];
  videoUrl?: string;
  videoFile?: string;
  videoError?: string;
  videoParts?: ExecutionVideoPart[];
}

export interface SavedTestDetails {
  id: string;
  name: string;
  createdAt: string;
  steps: RecordedStepInput[];
}

/**
 * Lee una respuesta HTTP como texto y solo parsea JSON si hay contenido.
 * Evita el error "Unexpected end of JSON input" cuando el backend responde
 * vacío, con un 204 o con un cuerpo no JSON.
 */
export async function readJsonSafe<T = unknown>(
  res: Response
): Promise<{ ok: boolean; data?: T; error?: string }> {
  let raw = '';
  try {
    raw = await res.text();
  } catch {
    raw = '';
  }

  const statusText = `HTTP ${res.status} ${res.statusText}`.trim();

  if (!raw.trim()) {
    return {
      ok: false,
      error: res.ok
        ? 'El servidor respondió vacío (sin JSON).'
        : `${statusText} sin cuerpo de respuesta.`,
    };
  }

  try {
    const data = JSON.parse(raw) as T;
    if (!res.ok) {
      const message =
        (data as { error?: string } | null)?.error ?? statusText;
      return { ok: false, data, error: message };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error: res.ok
        ? 'La respuesta del servidor no es JSON válido.'
        : `${statusText} con cuerpo no JSON.`,
    };
  }
}

/**
 * Carga los detalles y pasos guardados de un test. Intenta el endpoint
 * dedicado y, si no existe o responde vacío, usa el listado /api/tests/db.
 */
export async function getTestDetails(testName: string) {
  try {
    const res = await fetch(
      `${API_BASE}/api/tests/${encodeURIComponent(testName)}`
    );
    const parsed = await readJsonSafe<{
      ok?: boolean;
      test?: SavedTestDetails;
      hasDefinition?: boolean;
    }>(res);
    if (parsed.ok && parsed.data?.test) {
      return {
        ok: true as const,
        test: parsed.data.test,
        hasDefinition: parsed.data.hasDefinition,
      };
    }
  } catch {
    // Se intenta el listado completo como respaldo.
  }

  try {
    const res = await fetch(`${API_BASE}/api/tests/db`);
    const parsed = await readJsonSafe<SavedTestDetails[]>(res);
    if (!parsed.ok) {
      return {
        ok: false as const,
        error: parsed.error ?? 'No se pudo leer la base de tests.',
      };
    }
    const tests = Array.isArray(parsed.data) ? parsed.data : [];
    const test = tests.find(
      (item) => item.name === testName || item.id === testName
    );
    if (!test) {
      return {
        ok: false as const,
        error: `No hay pasos guardados para "${testName}".`,
      };
    }
    return { ok: true as const, test, hasDefinition: undefined };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function getExecutions() {
  const res = await fetch(`${API_BASE}/api/executions`);
  return res.json();
}

export async function getRunResult(stamp: string) {
  const res = await fetch(
    `${API_BASE}/api/runs/${encodeURIComponent(stamp)}/result`
  );
  if (!res.ok) {
    return null;
  }
  return res.json();
}

export async function runSavedTest(testName: string, deviceSerial?: string) {
  const res = await fetch(
    `${API_BASE}/api/tests/${encodeURIComponent(testName)}/run`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceSerial }),
    }
  );
  return res.json();
}

export async function launchScrcpy(serial?: string) {
  const res = await fetch(`${API_BASE}/api/scrcpy/launch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serial }),
  });
  return res.json();
}

export async function getAppiumSnapshot(sessionId: string) {
  const res = await fetch(
    `${API_BASE}/api/appium/snapshot/${encodeURIComponent(sessionId)}`
  );
  return res.json();
}

export async function getAdbScreen(
  serial?: string
): Promise<{ ok: boolean; dataUrl?: string; error?: string; detail?: string }> {
  const query = serial
    ? `?serial=${encodeURIComponent(serial)}&t=${Date.now()}`
    : `?t=${Date.now()}`;
  try {
    const res = await fetch(`${API_BASE}/api/adb/screen${query}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        ok: false,
        error: data?.error ?? `HTTP ${res.status}`,
        detail: data?.detail,
      };
    }
    // El backend devuelve el PNG crudo, no JSON: se convierte a data URL
    // para que el visor pueda refrescarse sin fugas de object URLs.
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) {
      return { ok: false, error: 'Captura vacía' };
    }
    return { ok: true, dataUrl };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'No se pudo capturar la pantalla por ADB',
    };
  }
}

export async function toggleScrcpy(serial?: string) {
  const res = await fetch(`${API_BASE}/api/scrcpy/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serial }),
  });
  return res.json();
}

export async function getAdbElements(serial?: string) {
  const query = serial ? `?serial=${encodeURIComponent(serial)}` : '';
  const res = await fetch(`${API_BASE}/api/adb/elements${query}`);
  return res.json();
}

export async function getAdbResolution(serial?: string) {
  const query = serial ? `?serial=${encodeURIComponent(serial)}` : '';
  const res = await fetch(`${API_BASE}/api/adb/resolution${query}`);
  return res.json();
}

export async function getAppiumElements(sessionId: string) {
  const res = await fetch(
    `${API_BASE}/api/appium/elements/${encodeURIComponent(sessionId)}`
  );
  return res.json();
}

export async function adbWake(serial?: string) {
  const res = await fetch(`${API_BASE}/api/adb/wake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serial }),
  });
  return res.json();
}

export async function adbTap(payload: {
  serial?: string;
  x: number;
  y: number;
}) {
  const res = await fetch(`${API_BASE}/api/adb/tap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function adbSwipe(payload: {
  serial?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  duration?: number;
}) {
  const res = await fetch(`${API_BASE}/api/adb/swipe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function adbInputText(payload: { serial?: string; text: string }) {
  const res = await fetch(`${API_BASE}/api/adb/input-text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function adbDeeplink(payload: { serial?: string; url: string }) {
  const res = await fetch(`${API_BASE}/api/adb/deeplink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function adbWaitText(payload: {
  serial?: string;
  text: string;
  timeoutMs?: number;
}) {
  const res = await fetch(`${API_BASE}/api/adb/wait-text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function getAdbPackages(serial?: string) {
  const query = serial ? `?serial=${encodeURIComponent(serial)}` : '';
  const res = await fetch(`${API_BASE}/api/adb/packages${query}`);
  return res.json();
}

export async function launchApp(payload: {
  serial?: string;
  packageName: string;
}) {
  const res = await fetch(`${API_BASE}/api/adb/launch-app`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function stopApp(payload: {
  serial?: string;
  packageName: string;
}) {
  const res = await fetch(`${API_BASE}/api/adb/stop-app`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}
