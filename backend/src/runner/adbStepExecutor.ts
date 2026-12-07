import { execFile } from 'child_process';
import { promisify } from 'util';
import type { RecordedStepDB } from '../repository/repoService';

const execFileAsync = promisify(execFile);

export interface AdbStepContext {
  adbBin: string;
  serial?: string;
  waitTimeoutMs?: number;
  screenSize?: { w: number; h: number };
}

export interface AdbStepOutcome {
  ok: boolean;
  detail?: string;
  error?: string;
}

interface UiNode {
  text: string;
  resourceId: string;
  contentDesc: string;
  className: string;
  bounds: string;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function devicePrefix(serial?: string): string[] {
  return serial ? ['-s', serial] : [];
}

async function adb(
  ctx: AdbStepContext,
  args: string[],
  timeout = 30000
): Promise<string> {
  const { stdout } = await execFileAsync(
    ctx.adbBin,
    [...devicePrefix(ctx.serial), ...args],
    { timeout, maxBuffer: 20 * 1024 * 1024 }
  );
  return stdout;
}

export async function getDeviceScreenSize(
  ctx: AdbStepContext
): Promise<{ w: number; h: number } | null> {
  try {
    const out = await adb(ctx, ['shell', 'wm', 'size']);
    const match =
      out.match(/Override size:\s*(\d+)x(\d+)/i) ??
      out.match(/Physical size:\s*(\d+)x(\d+)/i);
    if (match) {
      return { w: Number(match[1]), h: Number(match[2]) };
    }
  } catch {
    // Sin resolución: se usarán valores por defecto.
  }
  return null;
}

function parseCoordNote(note?: string): { x: number; y: number } | null {
  if (!note) return null;
  const match = note.match(/\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/);
  if (!match) return null;
  return { x: Number(match[1]), y: Number(match[2]) };
}

function parseSwipeNote(
  note?: string
): { x1: number; y1: number; x2: number; y2: number } | null {
  if (!note) return null;
  const match = note.match(
    /de\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*a\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/i
  );
  if (!match) return null;
  return {
    x1: Number(match[1]),
    y1: Number(match[2]),
    x2: Number(match[3]),
    y2: Number(match[4]),
  };
}

function parseBounds(bounds: string): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} | null {
  const match = bounds.match(
    /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/
  );
  if (!match) return null;
  return {
    x1: Number(match[1]),
    y1: Number(match[2]),
    x2: Number(match[3]),
    y2: Number(match[4]),
  };
}

function nodeCenter(bounds: string): { x: number; y: number } | null {
  const parsed = parseBounds(bounds);
  if (!parsed) return null;
  return {
    x: Math.round((parsed.x1 + parsed.x2) / 2),
    y: Math.round((parsed.y1 + parsed.y2) / 2),
  };
}

async function dumpUi(ctx: AdbStepContext): Promise<UiNode[]> {
  await adb(
    ctx,
    ['shell', 'uiautomator', 'dump', '/sdcard/uidump.xml'],
    30000
  );
  const xml = await adb(
    ctx,
    ['shell', 'cat', '/sdcard/uidump.xml'],
    30000
  );

  const nodes: UiNode[] = [];
  const nodeRegex = /<node\s+([^>]+)>/g;
  let match: RegExpExecArray | null;
  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs: Record<string, string> = {};
    const attrRegex = /([a-zA-Z0-9:]+)="([^"]*)"/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(match[1])) !== null) {
      attrs[attrMatch[1]] = attrMatch[2];
    }
    nodes.push({
      text: attrs['text'] || '',
      resourceId: attrs['resource-id'] || '',
      contentDesc: attrs['content-desc'] || '',
      className: attrs['class'] || '',
      bounds: attrs['bounds'] || '',
    });
  }
  return nodes;
}

function findNode(nodes: UiNode[], locator: string): UiNode | null {
  const wanted = locator.trim();
  if (!wanted) return null;

  const exact = nodes.find(
    (node) =>
      node.resourceId === wanted ||
      node.text === wanted ||
      node.contentDesc === wanted ||
      node.className === wanted
  );
  if (exact) return exact;

  const wantedLower = wanted.toLowerCase();
  return (
    nodes.find(
      (node) =>
        node.resourceId.toLowerCase().endsWith(wantedLower) ||
        node.text.toLowerCase().includes(wantedLower) ||
        node.contentDesc.toLowerCase().includes(wantedLower)
    ) ?? null
  );
}

async function tap(ctx: AdbStepContext, x: number, y: number): Promise<void> {
  await adb(ctx, [
    'shell',
    'input',
    'tap',
    String(Math.round(x)),
    String(Math.round(y)),
  ]);
}

async function tapLocator(
  ctx: AdbStepContext,
  locator: string
): Promise<{ x: number; y: number }> {
  const nodes = await dumpUi(ctx);
  const node = findNode(nodes, locator);
  if (!node) {
    throw new Error(`No se encontró el elemento "${locator}" en pantalla.`);
  }
  const center = nodeCenter(node.bounds);
  if (!center) {
    throw new Error(
      `El elemento "${locator}" no tiene bounds válidos (${node.bounds}).`
    );
  }
  await tap(ctx, center.x, center.y);
  return center;
}

function encodeInputText(text: string): string {
  return text
    .replace(/([\\()<>|;&*$`"'~!#])/g, '\\$1')
    .replace(/ /g, '%s');
}

async function swipeUp(
  ctx: AdbStepContext,
  screen: { w: number; h: number }
): Promise<void> {
  await adb(ctx, [
    'shell',
    'input',
    'swipe',
    String(Math.round(screen.w / 2)),
    String(Math.round(screen.h * 0.8)),
    String(Math.round(screen.w / 2)),
    String(Math.round(screen.h * 0.25)),
    '500',
  ]);
}

async function waitForText(
  ctx: AdbStepContext,
  text: string
): Promise<boolean> {
  const deadline = Date.now() + (ctx.waitTimeoutMs ?? 15000);
  const wanted = text.toLowerCase();

  while (Date.now() < deadline) {
    try {
      const nodes = await dumpUi(ctx);
      const found = nodes.some(
        (node) =>
          node.text.toLowerCase().includes(wanted) ||
          node.contentDesc.toLowerCase().includes(wanted)
      );
      if (found) return true;
    } catch {
      // Reintenta hasta el deadline.
    }
    await sleep(1000);
  }
  return false;
}

/**
 * Ejecuta un paso grabado realmente contra el dispositivo usando ADB.
 * Devuelve ok=false si la acción no se pudo completar, para que una corrida
 * nunca se marque como exitosa sin evidencia de ejecución.
 */
export async function executeRecordedStep(
  step: RecordedStepDB,
  ctx: AdbStepContext
): Promise<AdbStepOutcome> {
  const action = (step.action || '').trim();
  const screen =
    ctx.screenSize ??
    (await getDeviceScreenSize(ctx)) ?? { w: 540, h: 1200 };

  try {
    switch (action) {
      case 'tap': {
        const coords = parseCoordNote(step.naturalNote);
        if (coords) {
          await tap(ctx, coords.x, coords.y);
          return { ok: true, detail: `Tap en (${coords.x}, ${coords.y}).` };
        }

        const locator = step.targetObjectId || step.objectName;
        if (!locator) {
          return {
            ok: false,
            error: 'El paso tap no tiene coordenadas ni selector para ejecutarse.',
          };
        }
        const center = await tapLocator(ctx, locator);
        return {
          ok: true,
          detail: `Tap en "${locator}" (${center.x}, ${center.y}).`,
        };
      }

      case 'swipe': {
        const swipe = parseSwipeNote(step.naturalNote);
        if (!swipe) {
          return {
            ok: false,
            error: 'El paso swipe no contiene coordenadas de origen/destino.',
          };
        }
        await adb(ctx, [
          'shell',
          'input',
          'swipe',
          String(swipe.x1),
          String(swipe.y1),
          String(swipe.x2),
          String(swipe.y2),
          '600',
        ]);
        return {
          ok: true,
          detail: `Swipe de (${swipe.x1}, ${swipe.y1}) a (${swipe.x2}, ${swipe.y2}).`,
        };
      }

      case 'scrollDown': {
        await swipeUp(ctx, screen);
        return {
          ok: true,
          detail: `Scroll hacia abajo en ${screen.w}x${screen.h}.`,
        };
      }

      case 'scrollUntilTitle': {
        const title =
          step.titleCondition || step.expectedText || step.objectName;
        if (!title) {
          return {
            ok: false,
            error: 'scrollUntilTitle no tiene título/texto objetivo.',
          };
        }
        const wanted = title.toLowerCase();
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const nodes = await dumpUi(ctx);
          const found = nodes.some(
            (node) =>
              node.text.toLowerCase().includes(wanted) ||
              node.contentDesc.toLowerCase().includes(wanted)
          );
          if (found) {
            return {
              ok: true,
              detail: `"${title}" encontrado tras ${attempt} scroll(s).`,
            };
          }
          await swipeUp(ctx, screen);
          await sleep(700);
        }
        return {
          ok: false,
          error: `No se encontró "${title}" tras 5 scrolls.`,
        };
      }

      case 'input': {
        const text = step.inputText;
        if (!text) {
          return { ok: false, error: 'El paso input no tiene inputText.' };
        }
        const locator = step.targetObjectId || step.objectName;
        if (locator) {
          await tapLocator(ctx, locator);
          await sleep(350);
        }
        await adb(ctx, ['shell', 'input', 'text', encodeInputText(text)]);
        return { ok: true, detail: `Texto escrito: "${text}".` };
      }

      case 'waitForText': {
        const text =
          step.expectedText || step.titleCondition || step.objectName;
        if (!text) {
          return {
            ok: false,
            error: 'waitForText no tiene expectedText.',
          };
        }
        const found = await waitForText(ctx, text);
        return found
          ? { ok: true, detail: `Texto "${text}" visible.` }
          : {
              ok: false,
              error: `El texto "${text}" no apareció en pantalla a tiempo.`,
            };
      }

      case 'deeplink': {
        const url = step.deeplinkUrl;
        if (!url) {
          return { ok: false, error: 'deeplink no tiene deeplinkUrl.' };
        }
        const out = await adb(ctx, [
          'shell',
          'am',
          'start',
          '-a',
          'android.intent.action.VIEW',
          '-d',
          url,
        ]);
        if (/error|exception/i.test(out)) {
          return {
            ok: false,
            error: `El deeplink no se abrió: ${out.trim().slice(0, 300)}`,
          };
        }
        return { ok: true, detail: `Deeplink abierto: ${url}.` };
      }

      case 'aiVerify': {
        const check = step.aiCheck || step.expectedText;
        if (!check) {
          return {
            ok: false,
            error:
              'aiVerify no tiene texto verificable; no se puede confirmar la validación visual.',
          };
        }
        const found = await waitForText(ctx, check);
        return found
          ? { ok: true, detail: `Verificación en pantalla: "${check}" visible.` }
          : {
              ok: false,
              error: `No se encontró la evidencia visual "${check}".`,
            };
      }

      default:
        return {
          ok: false,
          error: `Acción "${action || 'desconocida'}" no soportada en ejecución ADB directa.`,
        };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
