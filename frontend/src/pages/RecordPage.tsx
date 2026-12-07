import { useEffect, useMemo, useRef, useState } from 'react';
import JMuxer from 'jmuxer';
import {
  getAdbElements,
  getAdbResolution,
  getAppiumElements,
  adbDeeplink,
  adbInputText,
  adbSwipe,
  adbTap,
  adbWaitText,
  adbWake,
  getAdbPackages,
  getAdbScreen,
  launchApp,
  stopApp,
  saveRecordedTest,
  saveLocator,
  verifyScreenWithAi,
  getTestDetails,
  type AiVerifyResult,
  type UiElementNode,
  type AppiumElement,
  type RecordedStepInput,
  resolveElementAtPoint,
} from '../api/qaApi';
import { API_BASE, parseBounds, useStudio } from '../context/StudioContext';

const KNOWN_APPS: Array<{ label: string; packageName: string }> = [
  { label: 'Rappi', packageName: 'com.grability.rappi' },
];

function packageLabel(pkg: string): string {
  const known = KNOWN_APPS.find((app) => app.packageName === pkg);
  return known ? `${known.label} (${pkg})` : pkg;
}

const ALIAS_STORAGE_KEY = 'qa.objectAliases';

function elementAliasKey(el: UiElementNode): string {
  if (el.resourceId) return `id:${el.resourceId}`;
  if (el.contentDesc) return `desc:${el.contentDesc}`;
  if (el.text) return `text:${el.text}`;
  return `class:${el.className}:${el.bounds}`;
}

function loadAliases(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(ALIAS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
      )
    );
  } catch {
    return {};
  }
}

export function RecordPage() {
  const {
    navigate,
    testName,
    setTestName,
    selectedSerial,
    setSelectedSerial,
    appPackage,
    setAppPackage,
    sessionId,
    setSessionId,
    screenshotSrc,
    setScreenshotSrc,
    steps,
    setSteps,
    pushStep,
    removeStep,
    clearSteps,
    uiElements,
    setUiElements,
    hoveredElement,
    setHoveredElement,
    selectedElement,
    setSelectedElement,
    screenSize,
    setScreenSize,
    setOutputLog,
    busy,
    setBusy,
    refreshStatus,
    savedTests,
  } = useStudio();

  const [liveStream, setLiveStream] = useState(false);
  const [expectedText, setExpectedText] = useState('');
  const [inputText, setInputText] = useState('');
  const [deeplinkUrl, setDeeplinkUrl] = useState('miapp://promociones');
  const [isRecording, setIsRecording] = useState(true);
  const [isReplaying, setIsReplaying] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [activeReplayIndex, setActiveReplayIndex] = useState<number | null>(
    null
  );

  const [captureMode, setCaptureMode] = useState<'auto' | 'id' | 'name'>('auto');
  const [packages, setPackages] = useState<string[]>([]);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(
    null
  );
  const [contentBox, setContentBox] = useState<{
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  } | null>(null);
  const [objectAliases, setObjectAliases] =
    useState<Record<string, string>>(loadAliases);
  const [aliasDraft, setAliasDraft] = useState('');
  const [aiCheck, setAiCheck] = useState('');
  const [aiVerifyResult, setAiVerifyResult] = useState<AiVerifyResult | null>(
    null
  );
  const [productScope, setProductScope] = useState<'generic' | 'specific'>('specific');
  const [productNameInput, setProductNameInput] = useState('');
  const [scrollMaxAttemptsInput, setScrollMaxAttemptsInput] = useState('5');
  const [scrollMode, setScrollMode] = useState<'wait' | 'scroll'>('scroll');
  const [showUiElements, setShowUiElements] = useState<boolean>(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        ALIAS_STORAGE_KEY,
        JSON.stringify(objectAliases)
      );
    } catch {
      // Si el almacenamiento no está disponible, los nombres viven en memoria.
    }
  }, [objectAliases]);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const jmuxerRef = useRef<JMuxer | null>(null);
  const lastHoverRef = useRef<UiElementNode | null>(null);
  const deviceResolvedRef = useRef(false);
  const liveStreamRef = useRef(false);
  const screenshotSeqRef = useRef(0);
  const restartStreamRef = useRef<(() => void) | null>(null);
  const lastVideoSizeRef = useRef<{ w: number; h: number } | null>(null);

  function recordStep(step: Parameters<typeof pushStep>[0]) {
    if (!isRecording) {
      setOutputLog(
        `Grabación en pausa (no se agregó "${step.action}"). Activa "Grabar test" para registrar pasos.`
      );
      return;
    }
    pushStep(step);
  }

  function aliasFor(el: UiElementNode | null | undefined): string | undefined {
    if (!el) return undefined;
    return objectAliases[elementAliasKey(el)] || undefined;
  }

  async function handleSaveAlias(el: UiElementNode | null) {
    if (!el) return;

    const name = aliasDraft.trim();
    const key = elementAliasKey(el);

    setObjectAliases((prev) => {
      const next = { ...prev };
      if (name) {
        next[key] = name;
      } else {
        delete next[key];
      }
      return next;
    });

    if (!name) {
      setOutputLog('Nombre lógico del objeto eliminado.');
      return;
    }

    const strategy = el.resourceId
      ? 'resourceId'
      : el.contentDesc
        ? 'accessibilityId'
        : el.text
          ? 'text'
          : null;
    const value = el.resourceId || el.contentDesc || el.text;

    if (!strategy || !value) {
      setOutputLog(
        `Nombre "${name}" asignado localmente. El objeto no tiene selector textual para el catálogo.`
      );
      return;
    }

    try {
      const res = await saveLocator({
        name,
        strategy,
        value,
        ...(appPackage.trim() ? { screen: appPackage.trim() } : {}),
      });
      setOutputLog(
        res?.reused
          ? `Nombre "${name}" actualizado en el catálogo de objetos.`
          : `Nombre "${name}" asignado y guardado en el catálogo de objetos.`
      );
    } catch (err) {
      setOutputLog(
        `Nombre "${name}" asignado localmente. No se pudo guardar en el catálogo: ${err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  async function handleAiVerify() {
    const check = aiCheck.trim();
    if (!check) return;

    recordStep({
      action: 'aiVerify',
      aiCheck: check,
      naturalNote: `verificar con IA: ${check}`,
    });

    setBusy(true);
    setAiVerifyResult(null);
    try {
      const res = await verifyScreenWithAi({
        check,
        serial: selectedSerial || undefined,
        sessionId: sessionId.trim() || undefined,
      });
      setAiVerifyResult(res);
      if (res?.ok) {
        setOutputLog(
          `Verificación IA: ${res.matches ? 'CUMPLE' : 'NO CUMPLE'
          } · ${res.reason ?? 'sin detalle'}${res.usedLlm === false ? ' (verificación local, LLM no configurado)' : ''
          }`
        );
      } else {
        setOutputLog(
          `No se pudo verificar con IA: ${res?.error ?? 'error desconocido'}${res?.detail ? ` (${res.detail})` : ''
          }`
        );
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadSavedTest(nameToLoad: string) {
    if (!nameToLoad) return;
    setBusy(true);
    try {
      const details = await getTestDetails(nameToLoad);
      if (!details.ok || !details.test) {
        setOutputLog(details.error || `No se pudo cargar el test "${nameToLoad}".`);
        return;
      }
      setTestName(details.test.name);
      const loadedSteps: RecordedStepInput[] = (details.test.steps ?? []).map((s, idx) => ({
        order: typeof s.order === 'number' ? s.order : idx + 1,
        action: (s.action as RecordedStepInput['action']) || 'tap',
        targetObjectId: s.targetObjectId,
        targetType: s.targetType,
        objectName: s.objectName,
        titleCondition: s.titleCondition,
        expectedText: s.expectedText,
        inputText: s.inputText,
        deeplinkUrl: s.deeplinkUrl,
        aiCheck: s.aiCheck,
        naturalNote: s.naturalNote,
        productScope: s.productScope,
        productName: s.productName,
        scrollMaxAttempts: s.scrollMaxAttempts,
      }));
      setSteps(loadedSteps);
      setLastSaved(null);
      setOutputLog(`Test "${details.test.name}" cargado con éxito (${loadedSteps.length} pasos).`);
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleFinishTest() {
    const name = testName.trim();
    if (!name) {
      setOutputLog('Indica un nombre para el test antes de guardarlo.');
      return;
    }
    if (steps.length === 0) {
      setOutputLog('No hay pasos grabados para guardar.');
      return;
    }

    setBusy(true);
    try {
      const res = await saveRecordedTest({ testName: name, steps });

      if (!res?.ok || !res.saved) {
        setOutputLog(
          `No se pudo guardar el test: ${res?.error ?? 'error desconocido'
          }${res?.detail ? ` (${res.detail})` : ''}`
        );
        return;
      }

      setIsRecording(false);
      setLastSaved(
        `${res.saved.name} · ${steps.length} paso(s) · ${new Date().toLocaleTimeString()}`
      );

      let closeMessage = '';
      const pkg = appPackage.trim();
      if (pkg) {
        try {
          const stopRes = await stopApp({
            serial: selectedSerial || undefined,
            packageName: pkg,
          });
          closeMessage = stopRes?.ok
            ? ` Aplicación cerrada: ${pkg}.`
            : ` No se pudo cerrar ${pkg}: ${stopRes?.error ?? 'error desconocido'
            }.`;
        } catch (err) {
          closeMessage = ` No se pudo cerrar ${pkg}: ${err instanceof Error ? err.message : String(err)
            }.`;
        }
      }

      setOutputLog(
        `Test "${res.saved.name}" guardado en la base local con ${steps.length} paso(s).${closeMessage}`
      );

      // Refresh the shared catalog so the new test shows up in "Tests y Keys"
      // and in the run selector without reloading the page.
      await refreshStatus();
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleDiscardSession() {
    const hasPendingChanges =
      steps.length > 0 ||
      uiElements.length > 0 ||
      Boolean(screenshotSrc) ||
      Boolean(selectedElement) ||
      Boolean(hoveredElement) ||
      aliasDraft.trim().length > 0 ||
      inputText.trim().length > 0 ||
      expectedText.trim().length > 0 ||
      deeplinkUrl.trim().length > 0 ||
      aiCheck.trim().length > 0;

    if (hasPendingChanges) {
      const confirmed = window.confirm(
        'Hay pasos o cambios pendientes en esta sesión. ¿Terminar sin guardar y descartar?'
      );
      if (!confirmed) {
        setOutputLog('Descarte cancelado: la sesión se mantiene activa.');
        return;
      }
    }

    clearSteps();
    setUiElements([]);
    setScreenshotSrc('');
    screenshotSeqRef.current += 1;
    setAiVerifyResult(null);
    setSelectedElement(null);
    setHoveredElement(null);
    setPointerPos(null);
    lastHoverRef.current = null;
    setAliasDraft('');
    setInputText('');
    setExpectedText('');
    setDeeplinkUrl('');
    setAiCheck('');
    setIsRecording(false);
    setActiveReplayIndex(null);
    setLastSaved(null);
    setContentBox(null);
    setShowUiElements(false);
    deviceResolvedRef.current = false;

    setOutputLog(
      'Sesión terminada sin guardar. Se descartaron pasos, selección y borradores temporales sin tocar tests, keywords ni datos guardados.'
    );
  }

  function resolveLocator(
    el: UiElementNode,
    mode: 'auto' | 'id' | 'name'
  ): string {
    if (mode === 'id') {
      return el.resourceId || el.contentDesc || el.text || el.className;
    }
    if (mode === 'name') {
      return el.text || el.contentDesc || el.resourceId || el.className;
    }
    return el.resourceId || el.contentDesc || el.text || el.className;
  }

  function mediaDimensions(el: HTMLVideoElement | HTMLImageElement) {
    if (el instanceof HTMLVideoElement) {
      return { w: el.videoWidth, h: el.videoHeight };
    }
    return { w: el.naturalWidth, h: el.naturalHeight };
  }

  function syncContentBox(el: HTMLVideoElement | HTMLImageElement) {
    const rect = el.getBoundingClientRect();
    const { w: vw, h: vh } = mediaDimensions(el);
    if (!rect.width || !rect.height || !vw || !vh) return;

    // Sin resolución ADB confirmada, el frame real es la mejor referencia
    // para que overlay y taps no queden desfasados.
    if (!deviceResolvedRef.current && (screenSize.w !== vw || screenSize.h !== vh)) {
      setScreenSize({ w: vw, h: vh });
    }

    const scale = Math.min(rect.width / vw, rect.height / vh);
    const width = vw * scale;
    const height = vh * scale;
    const next = {
      offsetX: (rect.width - width) / 2,
      offsetY: (rect.height - height) / 2,
      width,
      height,
    };

    setContentBox((prev) => {
      if (
        prev &&
        Math.abs(prev.offsetX - next.offsetX) < 0.5 &&
        Math.abs(prev.offsetY - next.offsetY) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        Math.abs(prev.height - next.height) < 0.5
      ) {
        return prev;
      }
      return next;
    });
  }

  function pointToDevice(
    el: HTMLVideoElement | HTMLImageElement,
    clientX: number,
    clientY: number
  ): { x: number; y: number; relX: number; relY: number } | null {
    const rect = el.getBoundingClientRect();
    const { w: vw, h: vh } = mediaDimensions(el);
    if (!rect.width || !rect.height || !vw || !vh) return null;

    // Area real del medio con object-fit: contain (descuenta barras negras).
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const contentW = vw * scale;
    const contentH = vh * scale;
    const contentLeft = rect.left + (rect.width - contentW) / 2;
    const contentTop = rect.top + (rect.height - contentH) / 2;

    const relX = (clientX - contentLeft) / contentW;
    const relY = (clientY - contentTop) / contentH;
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null;

    return {
      x: Math.round(relX * screenSize.w),
      y: Math.round(relY * screenSize.h),
      relX,
      relY,
    };
  }

  async function refreshResolution() {
    try {
      const res = await getAdbResolution(selectedSerial || undefined);
      if (res?.ok && res.width > 0 && res.height > 0) {
        deviceResolvedRef.current = true;
        setScreenSize({ w: Number(res.width), h: Number(res.height) });
      }
    } catch {
      // Se conserva el tamano por defecto.
    }
  }

  const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  /**
   * Refresca la captura estática del visor tras una acción que puede cambiar
   * la pantalla. Se ignora si la vista en vivo está activa (el WebSocket ya
   * actualiza el video). Usa un contador para que una captura lenta no pise
   * a una más reciente.
   */
  async function refreshScreenshot(
    delayMs = 350,
    reason?: string,
    force = false
  ): Promise<void> {
    if (!force && liveStreamRef.current) return;

    const seq = ++screenshotSeqRef.current;
    if (delayMs > 0) {
      await wait(delayMs);
    }
    if (!force && liveStreamRef.current) return;
    if (seq !== screenshotSeqRef.current) return;

    const res = await getAdbScreen(selectedSerial || undefined).catch(
      (err: unknown): { ok: false; error: string } => ({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    );

    if (seq !== screenshotSeqRef.current) return;

    if (res?.ok && res.dataUrl) {
      setScreenshotSrc(res.dataUrl);
    } else {
      setOutputLog(
        `No se pudo actualizar la captura${reason ? ` (${reason})` : ''}: ${res?.error ?? 'error desconocido'
        }`
      );
    }

    // La orientación o el tamaño lógico pueden haber cambiado al navegar.
    void refreshResolution();
  }

  useEffect(() => {
    liveStreamRef.current = liveStream;
    if (liveStream) {
      // Evita reiniciar en el primer frame al abrir la vista en vivo.
      lastVideoSizeRef.current = null;
    }
  }, [liveStream]);

  function handleVideoResize(el: HTMLVideoElement) {
    const next = { w: el.videoWidth, h: el.videoHeight };
    const prev = lastVideoSizeRef.current;
    lastVideoSizeRef.current = next;
    syncContentBox(el);

    if (!liveStreamRef.current) return;
    if (
      prev &&
      prev.w > 0 &&
      prev.h > 0 &&
      next.w > 0 &&
      next.h > 0 &&
      (prev.w !== next.w || prev.h !== next.h)
    ) {
      setOutputLog(
        `Resolución del stream cambió a ${next.w}x${next.h}; reiniciando vista en vivo...`
      );
      void refreshResolution();
      restartStreamRef.current?.();
    }
  }

  async function handleReplaySteps() {
    if (steps.length === 0 || isReplaying) return;

    setIsReplaying(true);
    setActiveReplayIndex(0);
    setOutputLog(`Iniciando reproducción de ${steps.length} paso(s)...`);

    const sleep = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));

    try {
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        setActiveReplayIndex(i);
        setOutputLog(`Reproduciendo paso #${step.order} (${step.action})...`);

        const coordsMatch = step.naturalNote?.match(
          /\((\d+),\s*(\d+)\)(?:\s+a\s+\((\d+),\s*(\d+)\))?/i
        );

        if (step.action === 'tap' && coordsMatch) {
          await fetch(`${API_BASE}/api/adb/tap`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serial: selectedSerial || undefined,
              x: Number(coordsMatch[1]),
              y: Number(coordsMatch[2]),
            }),
          });
        } else if (
          step.action === 'swipe' &&
          coordsMatch &&
          coordsMatch[3] &&
          coordsMatch[4]
        ) {
          await fetch(`${API_BASE}/api/adb/swipe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serial: selectedSerial || undefined,
              x1: Number(coordsMatch[1]),
              y1: Number(coordsMatch[2]),
              x2: Number(coordsMatch[3]),
              y2: Number(coordsMatch[4]),
              duration: 600,
            }),
          });
        } else if (step.action === 'scrollDown') {
          const w = screenSize.w || videoRef.current?.videoWidth || 540;
          const h = screenSize.h || videoRef.current?.videoHeight || 1200;
          await fetch(`${API_BASE}/api/adb/swipe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serial: selectedSerial || undefined,
              x1: Math.round(w / 2),
              y1: Math.round(h * 0.72),
              x2: Math.round(w / 2),
              y2: Math.round(h * 0.28),
              duration: 600,
            }),
          });
        }

        await sleep(750);
        if (!liveStreamRef.current) {
          await refreshScreenshot(200);
        }
      }

      setOutputLog('Reproducción finalizada.');
    } catch (err) {
      setOutputLog(
        `Error durante reproducción: ${err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setActiveReplayIndex(null);
      setIsReplaying(false);
    }
  }

  useEffect(() => {
    if (!liveStream) return;

    const videoEl = videoRef.current;
    if (!videoEl) return;

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastFrameAt = Date.now();

    const destroyJmuxer = () => {
      try {
        jmuxerRef.current?.destroy();
      } catch {
        // ignore
      }
      jmuxerRef.current = null;
    };

    const connect = () => {
      if (disposed) return;
      destroyJmuxer();

      try {
        const jmuxer = new JMuxer({
          node: videoEl,
          mode: 'video',
          flushingTime: 0,
          fps: 24,
          debug: false,
        });
        jmuxerRef.current = jmuxer;
      } catch (err) {
        setOutputLog(
          `No se pudo inicializar el reproductor H.264: ${err instanceof Error ? err.message : String(err)
          }`
        );
      }

      const wsUrl = `${API_BASE.replace(/^http/i, 'ws')}/ws/screen`;
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        attempt = 0;
        lastFrameAt = Date.now();
        ws?.send(
          JSON.stringify({
            type: 'start',
            serial: selectedSerial || undefined,
          })
        );
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          lastFrameAt = Date.now();
          try {
            jmuxerRef.current?.feed({ video: new Uint8Array(event.data) });
          } catch (err) {
            setOutputLog(
              `Fallo al decodificar el stream: ${err instanceof Error ? err.message : String(err)
              }`
            );
          }
          return;
        }

        try {
          const data = JSON.parse(String(event.data));
          if (data?.type === 'error') {
            setOutputLog(`Error stream H.264: ${data.error}`);
          }
        } catch {
          // Ignora mensajes no estructurados
        }
      };

      ws.onerror = () => {
        setOutputLog('No se pudo conectar al WebSocket de pantalla en :3001');
      };

      ws.onclose = () => {
        if (disposed) return;
        attempt += 1;
        const delay = Math.min(1000 * attempt, 5000);
        setOutputLog(
          `Vista en vivo desconectada. Reintentando en ${Math.max(
            1,
            Math.round(delay / 1000)
          )}s...`
        );
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    // Permite reiniciar la transmisión si cambia la resolución/orientación.
    restartStreamRef.current = () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };

    // Watchdog: si el stream deja de emitir frames (p. ej. screenrecord
    // alcanza su límite o la app cambia de resolución), reconecta en vez de
    // quedarse congelado indefinidamente.
    const watchdog = setInterval(() => {
      if (disposed) return;
      if (ws?.readyState === WebSocket.OPEN && Date.now() - lastFrameAt > 6000) {
        setOutputLog('Vista en vivo sin datos; reiniciando transmisión...');
        ws.close();
      }
    }, 3000);

    const handleResize = () => {
      if (videoRef.current) syncContentBox(videoRef.current);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      restartStreamRef.current = null;
      clearInterval(watchdog);
      window.removeEventListener('resize', handleResize);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'stop' }));
        } catch {
          // ignore
        }
      }
      try {
        ws?.close();
      } catch {
        // ignore
      }
      destroyJmuxer();
    };
  }, [liveStream, selectedSerial, setOutputLog]);

  useEffect(() => {
    if (!liveStream && !screenshotSrc) {
      setContentBox(null);
    }
  }, [liveStream, screenshotSrc]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [pkgResult, resResult] = await Promise.allSettled([
          getAdbPackages(selectedSerial || undefined),
          getAdbResolution(selectedSerial || undefined),
        ]);

        if (!cancelled && pkgResult.status === 'fulfilled') {
          const res = pkgResult.value;
          if (res?.ok && Array.isArray(res.packages)) {
            setPackages(res.packages as string[]);
          }
        }

        if (!cancelled && resResult.status === 'fulfilled') {
          const res = resResult.value;
          if (res?.ok && res.width > 0 && res.height > 0) {
            deviceResolvedRef.current = true;
            setScreenSize({ w: Number(res.width), h: Number(res.height) });
          }
        }
      } catch {
        // Silencioso: la lista se puede refrescar con el botón.
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedSerial]);

  async function loadPackages() {
    try {
      const res = await getAdbPackages(selectedSerial || undefined);
      if (res?.ok && Array.isArray(res.packages)) {
        setPackages(res.packages as string[]);
        setOutputLog(`Aplicaciones instaladas: ${res.packages.length}`);
      } else {
        setOutputLog(
          `No se pudieron listar apps: ${res?.error ?? 'error desconocido'}${res?.detail ? ` (${res.detail})` : ''
          }`
        );
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleLaunchApp() {
    const pkg = appPackage.trim();
    if (!pkg) {
      setOutputLog('Indica el package de la aplicación a iniciar.');
      return;
    }
    setBusy(true);
    try {
      const res = await launchApp({
        serial: selectedSerial || undefined,
        packageName: pkg,
      });
      setOutputLog(
        res?.ok
          ? `Aplicación iniciada: ${pkg}`
          : `No se pudo iniciar ${pkg}: ${res?.error ?? 'desconocido'}${res?.detail ? ` (${res.detail})` : ''
          }`
      );
      if (res?.ok) {
        await refreshScreenshot(1200, 'app iniciada');
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleInspectElements() {
    setBusy(true);
    try {
      const sid = sessionId.trim();

      if (sid) {
        const appiumRes = await getAppiumElements(sid);
        if (appiumRes?.screenshotBase64) {
          setScreenshotSrc(
            `data:image/png;base64,${appiumRes.screenshotBase64}`
          );
        }
        if (
          appiumRes?.ok &&
          Array.isArray(appiumRes.elements) &&
          appiumRes.elements.length > 0
        ) {
          setUiElements(appiumRes.elements);
          setShowUiElements(true);
          setOutputLog(
            `Objetos capturados por Appium: ${appiumRes.elements.length}`
          );
          if (!appiumRes.screenshotBase64) {
            await refreshScreenshot(200, 'spy Appium');
          }
          return;
        }
        setOutputLog(
          `Appium no devolvió objetos (${appiumRes?.error ?? 'sin datos'
          }); usando ADB como respaldo...`
        );
      }

      const res = await getAdbElements(selectedSerial || undefined);
      if (res?.ok && Array.isArray(res.elements)) {
        setUiElements(res.elements);
        setShowUiElements(true);
        setOutputLog(`Objetos capturados por ADB: ${res.elements.length}`);
        await refreshScreenshot(200, 'spy ADB');
      } else {
        setOutputLog(
          `No se pudieron leer objetos: ${res?.error ?? 'error desconocido'} ${res?.detail ? `(${res.detail})` : ''
          }`
        );
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      void refreshResolution();
    }
  }

  function handleSelectElement(el: UiElementNode) {
    setSelectedElement(el);
    const locator = resolveLocator(el, captureMode);
    const alias = aliasFor(el);
    if (el.text) {
      setExpectedText(el.text);
    }
    setOutputLog(
      `Elemento seleccionado: ${alias || locator || el.className} | bounds: ${el.bounds}`
    );
  }

  async function handleAddSelectedStep(
    action: 'tap' | 'scrollUntilTitle' | 'input' | 'aiVerify' | 'deeplink'
  ) {
    const el = selectedElement;
    if (!el) {
      setOutputLog('Selecciona un objeto antes de añadir el paso.');
      return;
    }

    const locator = resolveLocator(el, captureMode);
    const alias = aliasFor(el);

    if (action === 'tap') {
      recordStep({
        action: 'tap',
        ...(locator ? { targetObjectId: locator } : {}),
        ...(alias ? { objectName: alias } : {}),
        targetType: locator ? captureMode : 'coords',
        naturalNote: locator ? `tap en ${locator}` : 'tap en (coords)',
      });
      setOutputLog(`Paso de tap agregado: ${locator || 'coordenada'}.`);

      const center = elementCenter(el);
      if (center) {
        try {
          const resp = await fetch(`${API_BASE}/api/adb/tap`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serial: selectedSerial || undefined,
              x: center.x,
              y: center.y,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data?.ok) {
            await refreshScreenshot(450, 'tap');
          }
        } catch {
          // ignore
        }
      }
      return;
    }

    if (action === 'scrollUntilTitle') {
      const title = el.text || el.contentDesc || alias || 'Elemento';
      const maxAttempts = Math.max(1, Math.min(Number(scrollMaxAttemptsInput) || 5, 20));
      recordStep({
        action: 'scrollUntilTitle',
        ...(locator ? { targetObjectId: locator } : {}),
        ...(alias ? { objectName: alias } : {}),
        targetType: locator ? captureMode : 'coords',
        titleCondition: title,
        scrollMaxAttempts: maxAttempts,
        naturalNote: `scroll hasta "${title}" (máx ${maxAttempts} intentos)`,
      });
      setOutputLog(`Paso de scroll agregado: "${title}" (máx ${maxAttempts}).`);
      return;
    }

    if (action === 'input') {
      const text = inputText.trim();
      if (!text) {
        setOutputLog('Escribe un texto antes de añadir el paso de escritura.');
        return;
      }
      recordStep({
        action: 'input',
        ...(locator ? { targetObjectId: locator } : {}),
        ...(alias ? { objectName: alias } : {}),
        targetType: locator ? captureMode : 'coords',
        inputText: text,
        naturalNote: `escribir "${text}"`,
      });
      setOutputLog(`Paso de escritura agregado: "${text}".`);
      return;
    }

    if (action === 'aiVerify') {
      const check = aiCheck.trim() || el.text || el.contentDesc;
      if (!check) {
        setOutputLog('Define una verificación para añadir el paso de validación.');
        return;
      }
      recordStep({
        action: 'aiVerify',
        ...(locator ? { targetObjectId: locator } : {}),
        ...(alias ? { objectName: alias } : {}),
        targetType: locator ? captureMode : 'coords',
        aiCheck: check,
        naturalNote: `validar con IA: ${check}`,
      });
      setOutputLog(`Paso de validación con IA agregado: "${check}".`);
      return;
    }

    if (action === 'deeplink') {
      const url = deeplinkUrl.trim();
      if (!url) {
        setOutputLog('Define un deeplink antes de añadir el paso.');
        return;
      }
      recordStep({
        action: 'deeplink',
        deeplinkUrl: url,
        naturalNote: `abrir deeplink ${url}`,
      });
      setOutputLog(`Paso de deeplink agregado: ${url}.`);
    }
  }

  async function handleAddSelectedProductStep(actionType: 'tap' | 'scrollUntilTitle') {
    const el = selectedElement;
    if (!el) {
      setOutputLog('Selecciona un producto en pantalla antes de añadir el paso.');
      return;
    }
    const locator = resolveLocator(el, captureMode);
    const alias = aliasFor(el);
    const prodName = productNameInput.trim() || el.text || alias || 'Producto';
    const scope = productScope;

    if (actionType === 'scrollUntilTitle') {
      const maxAttempts = Math.max(1, Math.min(Number(scrollMaxAttemptsInput) || 5, 20));
      recordStep({
        action: 'scrollUntilTitle',
        ...(locator ? { targetObjectId: locator } : {}),
        ...(alias ? { objectName: alias } : {}),
        targetType: locator ? captureMode : 'coords',
        titleCondition: prodName,
        productScope: scope,
        productName: prodName,
        scrollMaxAttempts: maxAttempts,
        naturalNote: `scroll hasta ${scope} producto "${prodName}" (máx ${maxAttempts} intentos)`,
      });
      setOutputLog(`Paso de scroll agregado para producto ${scope}: "${prodName}".`);
      return;
    }

    recordStep({
      action: 'tap',
      ...(locator ? { targetObjectId: locator } : {}),
      ...(alias ? { objectName: alias } : {}),
      targetType: locator ? captureMode : 'coords',
      productScope: scope,
      productName: prodName,
      naturalNote: `seleccionar ${scope} producto "${prodName}"`,
    });
    setOutputLog(`Paso de selección agregado para producto ${scope}: "${prodName}".`);

    const center = elementCenter(el);
    if (center) {
      try {
        await fetch(`${API_BASE}/api/adb/tap`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serial: selectedSerial || undefined,
            x: center.x,
            y: center.y,
          }),
        });
      } catch {
        // ignore
      }
    }
  }

  function elementCenter(el: UiElementNode): { x: number; y: number } | null {
    const parsed = parseBounds(el.bounds);
    if (!parsed) return null;
    return {
      x: Math.round((parsed.x1 + parsed.x2) / 2),
      y: Math.round((parsed.y1 + parsed.y2) / 2),
    };
  }

  async function handleToggleLive() {
    const next = !liveStream;
    setLiveStream(next);
    if (next) {
      void refreshResolution();
      setOutputLog('Iniciando vista en vivo (manteniendo pantalla encendida)...');
      try {
        const res = await adbWake(selectedSerial || undefined);
        if (res?.ok === false) {
          setOutputLog(
            `No se pudo mantener la pantalla activa: ${res.error ?? 'desconocido'
            }`
          );
        }
      } catch {
        // La vista en vivo sigue funcionando aunque falle el wake.
      }
    } else {
      setOutputLog('Vista en vivo detenida. Actualizando captura...');
      // Deja que el efecto cierre el WebSocket/JMuxer antes de capturar.
      await wait(300);
      await refreshScreenshot(0, 'vista en vivo detenida', true);
    }
  }

  async function handleQuickScrollDown() {
    const w = screenSize.w || videoRef.current?.videoWidth || 540;
    const h = screenSize.h || videoRef.current?.videoHeight || 1200;
    setBusy(true);
    try {
      const res = await adbSwipe({
        serial: selectedSerial || undefined,
        x1: Math.round(w / 2),
        y1: Math.round(h * 0.72),
        x2: Math.round(w / 2),
        y2: Math.round(h * 0.28),
        duration: 600,
      });
      recordStep({
        action: 'scrollDown',
        naturalNote: 'deslizar pantalla hacia abajo',
      });
      setOutputLog(
        res?.ok
          ? 'Desliz hacia abajo ejecutado en el dispositivo.'
          : `Error al deslizar: ${res?.error ?? 'desconocido'}`
      );
      if (res?.ok) {
        await refreshScreenshot(500, 'scroll');
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickWaitText() {
    const text = expectedText.trim();
    if (!text) return;
    setBusy(true);
    try {
      recordStep({
        action: 'waitForText',
        expectedText: text,
        naturalNote: `esperar texto "${text}"`,
      });
      setOutputLog(`Esperando texto "${text}" en el dispositivo...`);
      const res = await adbWaitText({
        serial: selectedSerial || undefined,
        text,
        timeoutMs: 15000,
      });
      setOutputLog(
        res?.found
          ? `Texto "${text}" encontrado en pantalla.`
          : `No se encontró "${text}": ${res?.error ?? 'tiempo agotado'}`
      );
      await refreshScreenshot(250, 'esperar texto');
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickInputText() {
    const text = inputText.trim();
    if (!text) return;
    setBusy(true);
    try {
      const target = selectedElement
        ? resolveLocator(selectedElement, captureMode)
        : undefined;
      const targetAlias = aliasFor(selectedElement);
      if (selectedElement) {
        const center = elementCenter(selectedElement);
        if (center) {
          await adbTap({
            serial: selectedSerial || undefined,
            x: center.x,
            y: center.y,
          });
          // Deja tiempo a que el campo tome el foco antes de escribir.
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
      }
      const res = await adbInputText({
        serial: selectedSerial || undefined,
        text,
      });
      recordStep({
        action: 'input',
        ...(target ? { targetObjectId: target } : {}),
        ...(target ? { targetType: captureMode } : {}),
        ...(targetAlias ? { objectName: targetAlias } : {}),
        inputText: text,
        naturalNote: `escribir "${text}"`,
      });
      setOutputLog(
        res?.ok
          ? `Texto escrito en el dispositivo: "${text}".`
          : `Error al escribir: ${res?.error ?? 'desconocido'}`
      );
      await refreshScreenshot(400, 'escribir');
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickDeeplink() {
    const url = deeplinkUrl.trim();
    if (!url) return;
    setBusy(true);
    try {
      const res = await adbDeeplink({
        serial: selectedSerial || undefined,
        url,
      });
      recordStep({
        action: 'deeplink',
        deeplinkUrl: url,
        naturalNote: `abrir deeplink ${url}`,
      });
      setOutputLog(
        res?.ok
          ? `Deeplink abierto: ${url}`
          : `Error al abrir deeplink: ${res?.error ?? 'desconocido'}`
      );
      if (res?.ok) {
        await refreshScreenshot(1200, 'deeplink');
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const activeHover = hoveredElement ?? selectedElement;
  // The panel keeps the last pointed object so the user can move to the
  // name input without losing the target.
  const panelElement = activeHover ?? lastHoverRef.current;
  const activeSelector = panelElement
    ? resolveLocator(panelElement, captureMode)
    : '';
  const activeAlias = aliasFor(panelElement);

  useEffect(() => {
    if (!panelElement) return;
    setAliasDraft(objectAliases[elementAliasKey(panelElement)] ?? '');
  }, [panelElement, objectAliases]);
  const [tooltipStrategy, setTooltipStrategy] = useState<'appium' | 'adb' | 'none'>('none');

  const hoverBox = useMemo(() => {
    if (!activeHover || !contentBox) return null;
    const parsed = parseBounds(activeHover.bounds);
    if (!parsed || screenSize.w <= 0 || screenSize.h <= 0) return null;
    // contentBox es el área del medio dentro del marco; screenSize es la
    // resolución del dispositivo que usan los bounds y los taps ADB/Appium.
    return {
      left: contentBox.offsetX + (parsed.x1 / screenSize.w) * contentBox.width,
      top: contentBox.offsetY + (parsed.y1 / screenSize.h) * contentBox.height,
      width: Math.max(
        1,
        ((parsed.x2 - parsed.x1) / screenSize.w) * contentBox.width
      ),
      height: Math.max(
        1,
        ((parsed.y2 - parsed.y1) / screenSize.h) * contentBox.height
      ),
    };
  }, [activeHover, contentBox, screenSize]);

  return (
    <section className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 6,
        }}
      >
        <h3 style={{ margin: 0 }}>Grabación en vivo y Spy de objetos</h3>
        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
          }}
        >
          <select
            style={{ minWidth: 180 }}
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (val) {
                void handleLoadSavedTest(val);
                e.target.value = '';
              }
            }}
            disabled={busy}
            title="Cargar test guardado para editar o continuar grabando"
          >
            <option value="">-- Cargar test guardado --</option>
            {savedTests.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input
            style={{ minWidth: 220 }}
            placeholder="Nombre del test"
            value={testName}
            onChange={(e) => {
              setTestName(e.target.value);
              setLastSaved(null);
            }}
            disabled={busy}
          />
          <button
            type="button"
            className="primary"
            onClick={handleFinishTest}
            disabled={busy || steps.length === 0}
            title="Guarda los pasos grabados en la base local"
          >
            ✓ Terminar test y guardar
          </button>
          <button
            type="button"
            onClick={handleDiscardSession}
            disabled={busy}
            title="Descarta la sesión actual sin guardar"
          >
            ⏹ Terminar sin guardar
          </button>
          <button
            type="button"
            onClick={() => navigate('/formular')}
          >
            Ir a Formular con IA ({steps.length} pasos) →
          </button>
        </div>
      </div>

      {lastSaved && (
        <p className="app-subtitle" style={{ margin: '0 0 6px' }}>
          Test guardado: {lastSaved}
        </p>
      )}

      <div
        style={{
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: '4px 8px',
          marginBottom: 6,
          borderRadius: 8,
          border: '1px solid var(--border)',
          backgroundColor: 'var(--panel-2)',
        }}
      >
        <strong style={{ fontSize: 12 }}>App:</strong>
        <select
          value={appPackage}
          onChange={(e) => setAppPackage(e.target.value)}
          style={{ minWidth: 200, fontSize: 12, padding: '3px 6px' }}
          disabled={busy}
        >
          {!appPackage || !packages.includes(appPackage) ? (
            <option value={appPackage}>
              {appPackage ? packageLabel(appPackage) : '-- Selecciona app --'}
            </option>
          ) : null}
          {packages.map((pkg) => (
            <option key={pkg} value={pkg}>
              {packageLabel(pkg)}
            </option>
          ))}
        </select>
        <button type="button" onClick={loadPackages} disabled={busy} style={{ padding: '3px 8px', fontSize: 12 }}>
          Actualizar
        </button>
        <button
          type="button"
          className="primary"
          onClick={handleLaunchApp}
          disabled={busy || !appPackage.trim()}
          style={{ padding: '3px 10px', fontSize: 12 }}
        >
          Iniciar app
        </button>
      </div>

      <div
        className="step-toolbar"
        style={{ marginBottom: 10, gap: 8 }}
      >
        <button
          type="button"
          onClick={() => setIsRecording((prev) => !prev)}
          disabled={busy || isReplaying}
        >
          {isRecording ? '● Grabando test (Pausar)' : '○ Grabar test'}
        </button>

        <button
          type="button"
          onClick={handleReplaySteps}
          disabled={busy || isReplaying || steps.length === 0}
        >
          {isReplaying
            ? 'Reproduciendo...'
            : `▶ Reproducir test (${steps.length})`}
        </button>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12,
          }}
        >
          Capturar:
          <select
            value={captureMode}
            onChange={(e) =>
              setCaptureMode(e.target.value as 'auto' | 'id' | 'name')
            }
            disabled={busy}
          >
            <option value="auto">Auto</option>
            <option value="id">Por ID</option>
            <option value="name">Por Nombre</option>
          </select>
        </label>

        <button type="button" onClick={handleToggleLive} disabled={busy}>
          {liveStream ? 'Detener vista en vivo' : 'Ver en vivo en la web'}
        </button>

        <button type="button" onClick={handleInspectElements} disabled={busy}>
          Capturar objetos (Spy)
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 6,
          padding: '6px 8px',
          marginBottom: 8,
          borderRadius: 8,
          border: '1px solid var(--border)',
          backgroundColor: 'var(--panel-2)',
        }}
      >
        <strong style={{ fontSize: 12, color: 'var(--muted)' }}>
          Conexión:
        </strong>
        <input
          style={{ minWidth: 160, fontSize: 12, padding: '3px 6px' }}
          placeholder="Serial ADB"
          value={selectedSerial}
          onChange={(e) => setSelectedSerial(e.target.value)}
        />
        <input
          style={{ minWidth: 180, fontSize: 12, padding: '3px 6px' }}
          placeholder="Appium Session ID"
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value)}
        />
        <span className="app-subtitle" style={{ fontSize: 11, margin: 0 }}>
          Spy usa Appium o ADB.
        </span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '300px 1fr',
          gap: 16,
          marginTop: 10,
          alignItems: 'start',
        }}
      >
        <div style={{ gridColumn: 1, gridRow: 1, minWidth: 0 }}>
          <div
            style={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: 280,
              height: 520,
              flexShrink: 0,
              borderRadius: 8,
              overflow: 'hidden',
              boxShadow: 'inset 0 0 0 1px var(--border)',
              backgroundColor: '#000',
            }}
          >
              {liveStream ? (
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  style={{
                    display: 'block',
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    background: '#000',
                    cursor: 'crosshair',
                  }}
                  onMouseMove={(e) => {
                    const video = e.currentTarget;
                    const rect = video.getBoundingClientRect();
                    syncContentBox(video);

                    setPointerPos({
                      x: Math.max(
                        8,
                        Math.min(rect.width - 140, e.clientX - rect.left + 12)
                      ),
                      y: Math.max(
                        8,
                        Math.min(rect.height - 60, e.clientY - rect.top + 12)
                      ),
                    });

                    const point = pointToDevice(
                      video,
                      e.clientX,
                      e.clientY
                    );
                    if (!point) {
                      setHoveredElement(null);
                      setTooltipStrategy('none');
                      return;
                    }

                    const { element, strategy } = resolveElementAtPoint(
                      [] as AppiumElement[],
                      uiElements,
                      point.x,
                      point.y
                    );
                    lastHoverRef.current = element;
                    setHoveredElement(element);
                    setTooltipStrategy(strategy);
                  }}
                  onMouseEnter={(e) => syncContentBox(e.currentTarget)}
                  onLoadedMetadata={(e) => syncContentBox(e.currentTarget)}
                  onResize={(e) => handleVideoResize(e.currentTarget)}
                  onMouseLeave={() => {
                    setHoveredElement(null);
                    setPointerPos(null);
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const point = pointToDevice(
                      e.currentTarget,
                      e.clientX,
                      e.clientY
                    );
                    dragStartRef.current = point
                      ? { x: point.x, y: point.y }
                      : null;
                  }}
                  onMouseUp={async (e) => {
                    const start = dragStartRef.current;
                    dragStartRef.current = null;
                    if (!start) return;

                    const point = pointToDevice(
                      e.currentTarget,
                      e.clientX,
                      e.clientY
                    );
                    if (!point) return;

                    const endX = point.x;
                    const endY = point.y;
                    const dist = Math.hypot(endX - start.x, endY - start.y);

                    try {
                      if (dist < 15) {
                        const hit =
                          resolveElementAtPoint(
                            [] as AppiumElement[],
                            uiElements,
                            endX,
                            endY
                          ).element ?? hoveredElement;
                        const locator = hit
                          ? resolveLocator(hit, captureMode)
                          : undefined;
                        const alias = aliasFor(hit);

                        if (hit) {
                          setSelectedElement(hit);
                          if (hit.text) setExpectedText(hit.text);
                        }

                        recordStep({
                          action: 'tap',
                          ...(locator ? { targetObjectId: locator } : {}),
                          ...(alias ? { objectName: alias } : {}),
                          targetType: locator ? captureMode : 'coords',
                          naturalNote: locator
                            ? `tap en ${locator} (${endX}, ${endY})`
                            : `tap en (${endX}, ${endY})`,
                        });

                        const resp = await fetch(`${API_BASE}/api/adb/tap`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            serial: selectedSerial || undefined,
                            x: endX,
                            y: endY,
                          }),
                        });
                        const data = await resp.json().catch(() => ({}));
                        setOutputLog(
                          resp.ok && data?.ok
                            ? `Tap (${locator || 'coord'
                            }) grabado y enviado a (${endX}, ${endY})`
                            : `Error tap: ${data?.error ?? resp.statusText}`
                        );
                        if (resp.ok && data?.ok) {
                          await refreshScreenshot(450, 'tap en pantalla');
                        }
                        return;
                      }

                      recordStep({
                        action: 'swipe',
                        naturalNote: `swipe de (${start.x}, ${start.y}) a (${endX}, ${endY})`,
                      });
                      const resp = await fetch(`${API_BASE}/api/adb/swipe`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          serial: selectedSerial || undefined,
                          x1: start.x,
                          y1: start.y,
                          x2: endX,
                          y2: endY,
                          duration: 600,
                        }),
                      });
                      const data = await resp.json().catch(() => ({}));
                      setOutputLog(
                        resp.ok && data?.ok
                          ? `Swipe grabado y enviado de (${start.x}, ${start.y}) a (${endX}, ${endY})`
                          : `Error swipe: ${data?.error ?? resp.statusText}`
                      );
                      if (resp.ok && data?.ok) {
                        await refreshScreenshot(500, 'swipe en pantalla');
                      }
                    } catch (err) {
                      setOutputLog(
                        `Error en gesto: ${err instanceof Error ? err.message : String(err)
                        }`
                      );
                    }
                  }}
                />
              ) : screenshotSrc ? (
                <img
                  src={screenshotSrc}
                  alt="Dispositivo"
                  style={{
                    display: 'block',
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    cursor: 'crosshair',
                  }}
                  onLoad={(e) => syncContentBox(e.currentTarget)}
                  onMouseEnter={(e) => syncContentBox(e.currentTarget)}
                  onMouseLeave={() => {
                    setHoveredElement(null);
                    setPointerPos(null);
                  }}
                  onMouseMove={(e) => {
                    const el = e.currentTarget;
                    const rect = el.getBoundingClientRect();
                    syncContentBox(el);
                    setPointerPos({
                      x: Math.max(
                        8,
                        Math.min(rect.width - 140, e.clientX - rect.left + 12)
                      ),
                      y: Math.max(
                        8,
                        Math.min(rect.height - 60, e.clientY - rect.top + 12)
                      ),
                    });

                    const point = pointToDevice(
                      el,
                      e.clientX,
                      e.clientY
                    );
                    if (!point) {
                      setHoveredElement(null);
                      setTooltipStrategy('none');
                      return;
                    }

                    const { element, strategy } = resolveElementAtPoint(
                      [] as AppiumElement[],
                      uiElements,
                      point.x,
                      point.y
                    );
                    lastHoverRef.current = element;
                    setHoveredElement(element);
                    setTooltipStrategy(strategy);
                  }}
                  onClick={async (e) => {
                    const point = pointToDevice(
                      e.currentTarget,
                      e.clientX,
                      e.clientY
                    );
                    if (!point) return;

                    const hit = resolveElementAtPoint(
                      [] as AppiumElement[],
                      uiElements,
                      point.x,
                      point.y
                    ).element;
                    const locator = hit
                      ? resolveLocator(hit, captureMode)
                      : undefined;
                    const alias = aliasFor(hit);

                    if (hit) {
                      setSelectedElement(hit);
                      if (hit.text) setExpectedText(hit.text);
                    }

                    setOutputLog(
                      hit
                        ? `Elemento seleccionado: ${alias || locator || hit.className} | bounds: ${hit.bounds}`
                        : `Sin elemento seleccionado en (${point.x}, ${point.y}).`
                    );
                  }}
                />
              ) : (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: 16,
                    textAlign: 'center',
                    color: 'var(--muted)',
                    fontSize: 12,
                  }}
                >
                  <span>Sin señal o transmisión activa</span>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>
                    Pulsa "Ver en vivo en la web" o "Capturar objetos (Spy)"
                  </span>
                </div>
              )}

              {hoveredElement && pointerPos && (
                <div
                  style={{
                    position: 'absolute',
                    left: pointerPos.x + 14,
                    top: pointerPos.y - 28,
                    zIndex: 10,
                    maxWidth: 180,
                    padding: '4px 6px',
                    borderRadius: 4,
                    backgroundColor: '#0f172a',
                    border: '1px solid #64748b',
                    color: '#cbd5e1',
                    fontSize: 10,
                    lineHeight: 1.2,
                    pointerEvents: 'none',
                    // Discreto tooltip sin degradados
                  }}
                >
                  <div style={{ fontSize: 9, marginBottom: 2 }}>
                    {tooltipStrategy === 'appium'
                      ? '📱 Appium'
                      : tooltipStrategy === 'adb'
                        ? '📟 ADB'
                        : '🔍 Auto'}
                  </div>
                  <div style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    {hoveredElement.resourceId || '—'}
                  </div>
                  <div style={{ fontSize: 9, marginTop: 2 }}>
                    {hoveredElement.text || hoveredElement.contentDesc || '—'}
                  </div>
                </div>
              )}

              {hoverBox && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${hoverBox.left}px`,
                    top: `${hoverBox.top}px`,
                    width: `${hoverBox.width}px`,
                    height: `${hoverBox.height}px`,
                    border: '2px solid #38bdf8',
                    backgroundColor: 'rgba(56, 189, 248, 0.22)',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>
        </div>

        <div
          style={{
            gridColumn: '1 / -1',
            gridRow: 2,
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 12,
          }}
        >
          <div
            style={{
              padding: 10,
              borderRadius: 8,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--panel-2)',
              fontSize: 12,
              minWidth: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 6,
              }}
            >
              <strong style={{ fontSize: 13 }}>Selector del objeto</strong>
              {activeSelector && (
                <button
                  type="button"
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => {
                    if (navigator.clipboard) {
                      void navigator.clipboard
                        .writeText(activeSelector)
                        .catch(() => undefined);
                    }
                    setOutputLog(`Selector copiado: ${activeSelector}`);
                  }}
                >
                  Copiar
                </button>
              )}
            </div>

            {panelElement ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div>
                  <span style={{ color: 'var(--muted)' }}>ID: </span>
                  <code style={{ color: 'var(--accent)' }}>
                    {panelElement.resourceId || '(sin id)'}
                  </code>
                </div>
                <div>
                  <span style={{ color: 'var(--muted)' }}>Nombre: </span>
                  <span>
                    {panelElement.text ||
                      panelElement.contentDesc ||
                      '(sin nombre)'}
                  </span>
                </div>
                <div>
                  <span style={{ color: 'var(--muted)' }}>Selector: </span>
                  <code style={{ color: 'var(--accent)' }}>
                    {activeSelector || '(sin selector)'}
                  </code>
                </div>
                <div>
                  <span style={{ color: 'var(--muted)' }}>Clase: </span>
                  <span>{panelElement.className || '-'}</span>
                </div>
                <div style={{ color: 'var(--muted)' }}>
                  Bounds: {panelElement.bounds}
                </div>

                <div
                  style={{
                    marginTop: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <strong style={{ fontSize: 13 }}>Acción sobre el objeto seleccionado</strong>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={busy || !selectedElement}
                      onClick={() => void handleAddSelectedStep('tap')}
                    >
                      Añadir tap
                    </button>
                    <button
                      type="button"
                      disabled={busy || !selectedElement}
                      onClick={() => void handleAddSelectedStep('scrollUntilTitle')}
                    >
                      Añadir scroll
                    </button>
                    <button
                      type="button"
                      disabled={busy || !selectedElement || !inputText.trim()}
                      onClick={() => void handleAddSelectedStep('input')}
                    >
                      Añadir escribir
                    </button>
                    <button
                      type="button"
                      disabled={busy || !selectedElement || !aiCheck.trim()}
                      onClick={() => void handleAddSelectedStep('aiVerify')}
                    >
                      Añadir validar (IA)
                    </button>
                    <button
                      type="button"
                      disabled={busy || !selectedElement || !deeplinkUrl.trim()}
                      onClick={() => void handleAddSelectedStep('deeplink')}
                    >
                      Añadir deeplink
                    </button>
                  </div>
                  <span className="app-subtitle" style={{ fontSize: 11, margin: 0 }}>
                    Los clics en pantalla o en la lista solo seleccionan; la acción se agrega con estos botones explícitos.
                  </span>
                </div>

                <div
                  style={{
                    marginTop: 6,
                    paddingTop: 8,
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div>
                    <span style={{ color: 'var(--muted)' }}>
                      Nombre lógico:{' '}
                    </span>
                    <strong style={{ color: 'var(--accent)' }}>
                      {activeAlias || '(sin nombre lógico)'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      placeholder="Asignar nombre (ej. boton_promociones)"
                      value={aliasDraft}
                      onChange={(e) => setAliasDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          void handleSaveAlias(panelElement);
                        }
                      }}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      disabled={busy || !aliasDraft.trim()}
                      onClick={() => void handleSaveAlias(panelElement)}
                    >
                      Guardar nombre
                    </button>
                    {activeAlias && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const key = elementAliasKey(panelElement);
                          setAliasDraft('');
                          setObjectAliases((prev) => {
                            const next = { ...prev };
                            delete next[key];
                            return next;
                          });
                          setOutputLog('Nombre lógico del objeto eliminado.');
                        }}
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                  <span className="app-subtitle" style={{ fontSize: 11 }}>
                    El nombre lógico se usa al grabar el objeto y la IA lo
                    reconoce al formular el test.
                  </span>
                </div>
              </div>
            ) : (
              <p className="app-subtitle" style={{ margin: 0 }}>
                Pasa el mouse sobre la pantalla o la lista para ver su ID y
                nombre.
              </p>
            )}
          </div>

          <div
            style={{
              marginTop: 8,
              padding: 8,
              borderRadius: 8,
              border: '1px solid var(--border)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 8,
              minWidth: 0,
            }}
          >
            <strong style={{ fontSize: 13, gridColumn: '1 / -1' }}>
              Comandos rápidos (se ejecutan en el dispositivo)
            </strong>

            <button
              type="button"
              disabled={busy}
              onClick={handleQuickScrollDown}
              style={{ gridColumn: '1 / -1' }}
            >
              Deslizar hacia abajo
            </button>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                style={{ flex: 1 }}
                placeholder="Texto a esperar..."
                value={expectedText}
                onChange={(e) => setExpectedText(e.target.value)}
              />
              <button
                type="button"
                disabled={busy || !expectedText.trim()}
                onClick={handleQuickWaitText}
              >
                Esperar
              </button>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                style={{ flex: 1 }}
                placeholder="Texto a escribir..."
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
              />
              <button
                type="button"
                disabled={busy || !inputText.trim()}
                onClick={handleQuickInputText}
              >
                Escribir
              </button>
            </div>
            <span className="app-subtitle" style={{ fontSize: 11, margin: 0 }}>
              "Escribir" toca el objeto seleccionado (si hay) y luego escribe.
            </span>

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                style={{ flex: 1 }}
                placeholder="Deeplink (ej. app://promo)..."
                value={deeplinkUrl}
                onChange={(e) => setDeeplinkUrl(e.target.value)}
              />
              <button
                type="button"
                disabled={busy || !deeplinkUrl.trim()}
                onClick={handleQuickDeeplink}
              >
                Deeplink
              </button>
            </div>
          </div>

          <div
            style={{
              marginTop: 8,
              padding: 8,
              borderRadius: 8,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--panel-2)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              minWidth: 0,
            }}
          >
            <strong style={{ fontSize: 13 }}>Verificación con IA</strong>
            <span className="app-subtitle" style={{ fontSize: 11, margin: 0 }}>
              La IA revisa lo que hay en pantalla y confirma la condición.
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                style={{ flex: 1 }}
                placeholder="Ej. Se ve el banner de promociones"
                value={aiCheck}
                onChange={(e) => setAiCheck(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void handleAiVerify();
                  }
                }}
                disabled={busy}
              />
              <button
                type="button"
                disabled={busy || !aiCheck.trim()}
                onClick={handleAiVerify}
              >
                Verificar con IA
              </button>
            </div>

            {aiVerifyResult?.ok && (
              <div style={{ fontSize: 12 }}>
                <div>
                  <strong
                    style={{
                      color: aiVerifyResult.matches ? '#4ade80' : '#f87171',
                    }}
                  >
                    {aiVerifyResult.matches ? 'CUMPLE' : 'NO CUMPLE'}
                  </strong>
                  <span style={{ color: 'var(--muted)' }}>
                    {' '}
                    · confianza{' '}
                    {Math.round((aiVerifyResult.confidence ?? 0) * 100)}%
                  </span>
                </div>
                <div style={{ marginTop: 2 }}>
                  {aiVerifyResult.reason || 'Sin detalle.'}
                </div>
                {aiVerifyResult.evidence &&
                  aiVerifyResult.evidence.length > 0 && (
                    <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                      Evidencia: {aiVerifyResult.evidence.join(' · ')}
                    </div>
                  )}
                {aiVerifyResult.usedLlm === false && (
                  <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                    Verificación local (configura LLM_API_KEY para análisis
                    semántico).
                  </div>
                )}
              </div>
            )}

            {aiVerifyResult && !aiVerifyResult.ok && (
              <div style={{ fontSize: 12, color: '#f87171' }}>
                {aiVerifyResult.error || 'No se pudo verificar la pantalla.'}
                {aiVerifyResult.detail ? ` (${aiVerifyResult.detail})` : ''}
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            gridColumn: 2,
            gridRow: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            minWidth: 0,
          }}
        >
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 10,
              maxHeight: 340,
              overflowY: 'auto',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <strong>Objetos en pantalla ({uiElements.length})</strong>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="app-subtitle">
                  Hover para ver ID · Clic para seleccionar
                </span>
                <button
                  type="button"
                  onClick={() => setShowUiElements((prev) => !prev)}
                  style={{ padding: '2px 8px', fontSize: 11 }}
                >
                  {showUiElements ? 'Colapsar ▲' : 'Expandir ▼'}
                </button>
              </div>
            </div>

            {showUiElements && (
              <>
                {uiElements.length === 0 ? (
                  <p className="app-subtitle">
                    Haz clic en <strong>Capturar objetos (Spy)</strong> para listar
                    los elementos de la pantalla actual.
                  </p>
                ) : (
                  <ul className="step-list">
                    {uiElements.map((el) => {
                      const isHovered = hoveredElement?.id === el.id;
                      const label = resolveLocator(el, captureMode);
                      const alias = aliasFor(el);

                      return (
                        <li
                          key={el.id}
                          className="step-item"
                          style={{
                            cursor: 'pointer',
                            borderColor: isHovered ? '#38bdf8' : undefined,
                          }}
                          onMouseEnter={() => {
                            lastHoverRef.current = el;
                            setHoveredElement(el);
                          }}
                          onMouseLeave={() => setHoveredElement(null)}
                          onClick={() => handleSelectElement(el)}
                        >
                          <strong>{alias || label}</strong>
                          {alias && (
                            <span
                              style={{ color: 'var(--muted)', fontSize: 11 }}
                            >
                              {' '}
                              · {label}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>

          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 10,
              minHeight: 140,
              maxHeight: 220,
              overflowY: 'auto',
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginBottom: 6,
              }}
            >
              <strong>Pasos grabados ({steps.length})</strong>
              {steps.length > 0 && (
                <button type="button" onClick={clearSteps} disabled={busy}>
                  Limpiar pasos
                </button>
              )}
            </div>
            <ul className="step-list">
              {steps.map((s, idx) => {
                const isCurrent = activeReplayIndex === idx;
                return (
                  <li
                    className="step-item"
                    key={s.order}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      borderColor: isCurrent ? '#38bdf8' : undefined,
                      backgroundColor: isCurrent
                        ? 'rgba(56, 189, 248, 0.14)'
                        : undefined,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>
                        {isCurrent ? '▶ ' : ''}#{s.order}
                      </strong>{' '}
                      — <strong>{s.action}</strong>
                      {s.objectName ? ` · nombre: "${s.objectName}"` : ''}
                      {s.targetObjectId ? ` · obj: "${s.targetObjectId}"` : ''}
                      {s.aiCheck ? ` · IA: "${s.aiCheck}"` : ''}
                      {s.naturalNote ? ` · ${s.naturalNote}` : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        removeStep(s.order);
                        setLastSaved(null);
                        setOutputLog(`Paso #${s.order} eliminado.`);
                      }}
                      disabled={busy || isReplaying}
                      title="Eliminar este paso"
                      style={{
                        padding: '2px 8px',
                        fontSize: 11,
                        color: '#f87171',
                        borderColor: '#7f1d1d',
                        flexShrink: 0,
                      }}
                    >
                      Borrar
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}