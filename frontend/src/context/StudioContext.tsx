import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getAdbDevices,
  getAppiumStatus,
  getKeywords,
  getLocators,
  getPendingUpdates,
  resolvePendingUpdate as resolvePendingUpdateApi,
  type DeviceTarget,
  type PendingUpdate,
  type RecordedStepInput,
  type UiElementNode,
} from '../api/qaApi';

export const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

export type RoutePath =
  | '/grabar'
  | '/formular'
  | '/casos'
  | '/catalogo'
  | '/ejecuciones'
  | '/ejecutar';

export interface ParsedBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function parseBounds(bounds: string): ParsedBounds | null {
  const match = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!match) return null;
  return {
    x1: Number(match[1]),
    y1: Number(match[2]),
    x2: Number(match[3]),
    y2: Number(match[4]),
  };
}

interface StudioContextValue {
  currentPath: RoutePath;
  navigate: (path: RoutePath) => void;

  testName: string;
  setTestName: (val: string) => void;
  appPackage: string;
  setAppPackage: (val: string) => void;
  deviceTarget: DeviceTarget;
  setDeviceTarget: (val: DeviceTarget) => void;
  selectedSerial: string;
  setSelectedSerial: (val: string) => void;
  sessionId: string;
  setSessionId: (val: string) => void;
  screenshotSrc: string;
  setScreenshotSrc: (val: string) => void;

  steps: RecordedStepInput[];
  setSteps: React.Dispatch<React.SetStateAction<RecordedStepInput[]>>;
  pushStep: (partial: Omit<RecordedStepInput, 'order'>) => void;
  removeStep: (order: number) => void;
  clearSteps: () => void;

  uiElements: UiElementNode[];
  setUiElements: React.Dispatch<React.SetStateAction<UiElementNode[]>>;
  hoveredElement: UiElementNode | null;
  setHoveredElement: (el: UiElementNode | null) => void;
  selectedElement: UiElementNode | null;
  setSelectedElement: (el: UiElementNode | null) => void;
  screenSize: { w: number; h: number };
  setScreenSize: (size: { w: number; h: number }) => void;

  devices: unknown[];
  appiumReachable: boolean;
  keywordsList: unknown[];
  locatorsList: unknown[];
  pendingUpdates: PendingUpdate[];
  savedTests: string[];
  selectedTestToRun: string;
  setSelectedTestToRun: (val: string) => void;
  refreshStatus: () => Promise<void>;
  refreshPendingUpdates: () => Promise<void>;
  resolvePendingUpdate: (
    id: string,
    status: 'approved' | 'rejected'
  ) => Promise<void>;

  planResult: unknown;
  setPlanResult: (val: unknown) => void;
  outputLog: string;
  setOutputLog: (val: string) => void;
  busy: boolean;
  setBusy: (val: boolean) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

function normalizePath(pathname: string): RoutePath {
  if (pathname.startsWith('/grabar')) return '/grabar';
  if (pathname.startsWith('/formular')) return '/formular';
  if (pathname.startsWith('/casos')) return '/casos';
  if (pathname.startsWith('/catalogo')) return '/catalogo';
  if (pathname.startsWith('/ejecuciones')) return '/ejecuciones';
  if (pathname.startsWith('/ejecutar')) return '/ejecutar';
  return '/grabar';
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [currentPath, setCurrentPath] = useState<RoutePath>(() =>
    normalizePath(window.location.pathname)
  );

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/grabar');
    }
    const onPopState = () => {
      setCurrentPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: RoutePath) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setCurrentPath(path);
  }, []);

  const [testName, setTestName] = useState('TC_002_NavegarCarrusel');
  const [appPackage, setAppPackage] = useState('com.grability.rappi');
  const [deviceTarget, setDeviceTarget] = useState<DeviceTarget>('physical');
  const [selectedSerial, setSelectedSerial] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [screenshotSrc, setScreenshotSrc] = useState('');

  const [steps, setSteps] = useState<RecordedStepInput[]>([
    {
      order: 1,
      action: 'scrollUntilTitle',
      titleCondition: 'Promociones',
      naturalNote: 'scroll hasta título Promociones en carrusel',
    },
  ]);

  const [uiElements, setUiElements] = useState<UiElementNode[]>([]);
  const [hoveredElement, setHoveredElement] = useState<UiElementNode | null>(null);
  const [selectedElement, setSelectedElement] = useState<UiElementNode | null>(null);
  const [screenSize, setScreenSize] = useState<{ w: number; h: number }>({
    w: 1080,
    h: 2400,
  });

  const [devices, setDevices] = useState<unknown[]>([]);
  const [appiumReachable, setAppiumReachable] = useState(false);
  const [keywordsList, setKeywordsList] = useState<unknown[]>([]);
  const [locatorsList, setLocatorsList] = useState<unknown[]>([]);
  const [pendingUpdates, setPendingUpdates] = useState<PendingUpdate[]>([]);
  const [savedTests, setSavedTests] = useState<string[]>([]);
  const [selectedTestToRun, setSelectedTestToRun] = useState('');

  const [planResult, setPlanResult] = useState<unknown>(null);
  const [outputLog, setOutputLog] = useState('Listo para planificar y ejecutar.');
  const [busy, setBusy] = useState(false);

  const pushStep = useCallback((partial: Omit<RecordedStepInput, 'order'>) => {
    setSteps((prev) => [
      ...prev,
      {
        order: prev.length + 1,
        ...partial,
      },
    ]);
  }, []);

  const removeStep = useCallback((order: number) => {
    setSteps((prev) =>
      prev
        .filter((step) => step.order !== order)
        .map((step, index) => ({ ...step, order: index + 1 }))
    );
  }, []);

  const clearSteps = useCallback(() => {
    setSteps([]);
  }, []);

  const loadSavedTests = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/tests`);
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data)
        ? data.map((item) =>
            typeof item === 'string'
              ? item
              : (item?.name ?? item?.testName ?? JSON.stringify(item))
          )
        : [];
      setSavedTests(list);
      setSelectedTestToRun((prev) => prev || list[0] || '');
    } catch {
      // Sin cambios si no hay tests aún
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const [devs, appium, kws, locs] = await Promise.all([
        getAdbDevices(),
        getAppiumStatus(),
        getKeywords(),
        getLocators(),
      ]);
      setDevices(Array.isArray(devs) ? devs : []);
      setAppiumReachable(Boolean(appium?.reachable));
      setKeywordsList(Array.isArray(kws) ? kws : []);
      setLocatorsList(Array.isArray(locs) ? locs : []);
      await loadSavedTests();
    } catch (err) {
      setOutputLog(
        `No se pudo conectar al backend en :3001 (${
          err instanceof Error ? err.message : String(err)
        })`
      );
    }
  }, [loadSavedTests]);

  const refreshPendingUpdates = useCallback(async () => {
    try {
      const data = await getPendingUpdates();
      setPendingUpdates(Array.isArray(data) ? (data as PendingUpdate[]) : []);
    } catch {
      setPendingUpdates([]);
    }
  }, []);

  const resolvePendingUpdate = useCallback(
    async (id: string, status: 'approved' | 'rejected') => {
      const res = await resolvePendingUpdateApi(id, status);
      if (res && typeof res === 'object' && 'ok' in res && res.ok === false) {
        throw new Error(
          (res as { error?: string }).error ?? 'No se pudo resolver la actualización.'
        );
      }
      await refreshPendingUpdates();
    },
    [refreshPendingUpdates]
  );

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const value = useMemo<StudioContextValue>(
    () => ({
      currentPath,
      navigate,
      testName,
      setTestName,
      appPackage,
      setAppPackage,
      deviceTarget,
      setDeviceTarget,
      selectedSerial,
      setSelectedSerial,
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
      devices,
      appiumReachable,
      keywordsList,
      locatorsList,
      pendingUpdates,
      savedTests,
      selectedTestToRun,
      setSelectedTestToRun,
      refreshStatus,
      refreshPendingUpdates,
      resolvePendingUpdate,
      planResult,
      setPlanResult,
      outputLog,
      setOutputLog,
      busy,
      setBusy,
    }),
    [
      currentPath,
      navigate,
      testName,
      appPackage,
      deviceTarget,
      selectedSerial,
      sessionId,
      screenshotSrc,
      steps,
      pushStep,
      removeStep,
      clearSteps,
      uiElements,
      hoveredElement,
      selectedElement,
      screenSize,
      devices,
      appiumReachable,
      keywordsList,
      locatorsList,
      pendingUpdates,
      savedTests,
      selectedTestToRun,
      refreshStatus,
      refreshPendingUpdates,
      resolvePendingUpdate,
      planResult,
      outputLog,
      busy,
    ]
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio debe usarse dentro de StudioProvider');
  }
  return ctx;
}