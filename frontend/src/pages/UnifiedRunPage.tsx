import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getTestDetails,
  readJsonSafe,
  runSavedTest,
  type ExecutionRecord,
  type RecordedStepInput,
} from '../api/qaApi';
import { API_BASE, useStudio } from '../context/StudioContext';

const COLOR_OK = '#22c55e';
const COLOR_FAILED = '#ef4444';

function executionStamp(executedAt: string): string {
  return new Date(executedAt).toISOString().replace(/[:.]/g, '-');
}

interface ExecutionRow {
  testName: string;
  executedAt: string;
  ok: boolean;
  deviceSerial?: string;
  summary: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  videoUrl?: string;
  videoFile?: string;
  videoError?: string;
  videoParts?: Array<{
    segment: number;
    file: string;
    url: string;
    bytes?: number;
  }>;
}

export function UnifiedRunPage() {
  const {
    busy, setBusy, setOutputLog, refreshStatus,
    selectedTestToRun, setSelectedTestToRun,
    selectedSerial, setSelectedSerial, deviceTarget, setDeviceTarget,
    savedTests
  } = useStudio();

  const [, setResults] = useState<ExecutionRow[]>([]); 
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [testToRun, setTestToRun] = useState<string>('');
  const [deviceForModal, setDeviceForModal] = useState<string>('');
  const [recordVideo, setRecordVideo] = useState<boolean>(true);

  const [activeStep, setActiveStep] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingStep, setEditingStep] = useState<RecordedStepInput | null>(null);
  const [stepsForm, setStepsForm] = useState<RecordedStepInput[]>([]);
  const [nextStepOrder, setNextStepOrder] = useState(1);
  const [loadingSteps, setLoadingSteps] = useState(false);
  const [hasGroovyDefinition, setHasGroovyDefinition] = useState<
    boolean | null
  >(null);

  const loadExecutions = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/executions`);
      const parsed = await readJsonSafe<ExecutionRecord[]>(res);
      if (parsed.ok && Array.isArray(parsed.data)) {
        setExecutions(parsed.data);
      } else {
        setExecutions([]);
        setOutputLog(
          `No se pudo cargar el historial: ${parsed.error ?? 'respuesta vacía del servidor'}`
        );
      }
    } catch (err) {
      setExecutions([]);
      setOutputLog(
        `No se pudo cargar el historial: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [setOutputLog]);

  const loadResults = useCallback(async (testName: string) => {
    if (!testName) {
      setResults([]);
      return;
    }
    try {
      const res = await fetch(
        `${API_BASE}/api/tests/${encodeURIComponent(testName)}/results`
      );
      const parsed = await readJsonSafe<ExecutionRow[]>(res);
      if (parsed.ok && Array.isArray(parsed.data)) {
        setResults(parsed.data);
      } else {
        setResults([]);
        setOutputLog(
          `No se pudieron cargar resultados de "${testName}": ${parsed.error ?? 'respuesta vacía del servidor'
          }`
        );
      }
    } catch (err) {
      setResults([]);
      setOutputLog(
        `No se pudieron cargar resultados de "${testName}": ${err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }, [setOutputLog]);

  useEffect(() => {
    void refreshStatus();
    void loadExecutions();
    if (selectedTestToRun) {
      void loadResults(selectedTestToRun);
    }
  }, [refreshStatus, loadResults, selectedTestToRun]);

  async function handleRunTest(nameToRun: string, deviceSerial?: string) {
    const targetName = nameToRun || testToRun || selectedTestToRun;
    if (!targetName) return;
    setBusy(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/tests/${encodeURIComponent(targetName)}/run`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceSerial: deviceSerial || selectedSerial || undefined,
            recordVideo,
          }),
        }
      );
      const parsed = await readJsonSafe<{
        ok?: boolean;
        videoUrl?: string;
        videoFile?: string;
        videoError?: string;
        videoParts?: Array<{
          segment: number;
          file: string;
          url: string;
          bytes?: number;
        }>;
        [key: string]: unknown;
      }>(res);
      if (parsed.ok && parsed.data) {
        const data = parsed.data;
        const parts = data.videoParts;
        const videoNote =
          parts && parts.length > 0
            ? `\n\nGrabación de pantalla dividida en ${parts.length} partes: ${parts
                .map((part) => part.file)
                .join(', ')}${data.videoError ? `\n${data.videoError}` : ''}`
            : data.videoError
              ? `\n\nGrabación de pantalla no disponible: ${data.videoError}`
              : data.videoUrl
                ? `\n\nGrabación de pantalla guardada en ${data.videoFile ?? data.videoUrl}`
                : '';
        setOutputLog(`${JSON.stringify(data, null, 2)}${videoNote}`);
      } else {
        setOutputLog(
          `No se pudo ejecutar "${targetName}": ${parsed.error ?? 'respuesta vacía del servidor'}`
        );
      }
      await loadResults(targetName);
      await loadExecutions();
      setShowModal(false);
      setTestToRun('');
      setDeviceForModal('');
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenRun(run: ExecutionRecord) {
    setLoadingRun(true);
    const stamp = executionStamp(run.executedAt);
    try {
      const res = await fetch(
        `${API_BASE}/api/runs/${encodeURIComponent(stamp)}/result`
      );
      const parsed = await readJsonSafe<Record<string, unknown>>(res);
      const result = parsed.ok ? parsed.data ?? null : null;
      setOutputLog(
        result
          ? `Grabación de la corrida ${stamp} consultada (${run.testName}).`
          : `No existe la grabación guardada para ${stamp}${parsed.error ? `: ${parsed.error}` : '.'}`
      );
    } catch (err) {
      setOutputLog(
        `No se pudo abrir la grabación para ${stamp}: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setLoadingRun(false);
    }
  }

  async function handleReplay(run: ExecutionRecord) {
    if (!run.testName) return;
    setBusy(true);
    try {
      const res = await runSavedTest(run.testName, run.deviceSerial);
      setOutputLog(JSON.stringify(res, null, 2));
      await loadExecutions();
      await loadResults(run.testName);
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const openStepForm = (step?: RecordedStepInput) => {
    if (step) {
      setEditingStep({ ...step });
    } else {
      setEditingStep({
        order: nextStepOrder,
        action: 'tap',
        targetType: 'auto',
        targetObjectId: '',
        objectName: '',
      });
    }
  };

  const closeStepForm = () => setEditingStep(null);

  const closeEditModal = () => {
    setEditModalOpen(false);
    setEditingStep(null);
    setStepsForm([]);
    setNextStepOrder(1);
    setHasGroovyDefinition(null);
  };

  const saveEditedStep = () => {
    if (!editingStep) return;
    setStepsForm((prev) => {
      const exists = prev.some((s) => s.order === editingStep.order);
      if (exists) {
        return prev.map((s) => (s.order === editingStep.order ? editingStep : s));
      }
      return [...prev, editingStep];
    });
    setNextStepOrder((prev) => Math.max(prev, editingStep.order + 1));
    closeStepForm();
  };

  async function openTestEditor() {
    const targetName = selectedTestToRun || testToRun;
    if (!targetName) {
      setOutputLog('Selecciona un test antes de editar sus pasos.');
      return;
    }

    setTestToRun(targetName);
    setEditModalOpen(true);
    setEditingStep(null);
    setStepsForm([]);
    setHasGroovyDefinition(null);
    setLoadingSteps(true);
    setBusy(true);
    try {
      const details = await getTestDetails(targetName);
      if (!details.ok || !details.test) {
        setStepsForm([]);
        setHasGroovyDefinition(null);
        setOutputLog(
          `No se pudieron cargar los pasos de "${targetName}": ${details.ok ? 'test sin pasos' : details.error
          }`
        );
        return;
      }

      setHasGroovyDefinition(details.hasDefinition ?? null);
      const loaded = Array.isArray(details.test.steps)
        ? [...details.test.steps].sort((a, b) => a.order - b.order)
        : [];
      setStepsForm(loaded);
      setNextStepOrder(
        loaded.reduce((max, step) => Math.max(max, step.order), 0) + 1
      );
      setOutputLog(
        loaded.length > 0
          ? `Test "${targetName}" cargado con ${loaded.length} paso(s) para editar.`
          : details.hasDefinition
            ? `El test "${targetName}" no tiene pasos JSON, pero sí una definición Groovy asociada.`
            : `El test "${targetName}" no tiene pasos guardados; puedes añadirlos aquí.`
      );
    } catch (err) {
      setStepsForm([]);
      setOutputLog(
        `No se pudieron cargar los pasos de "${targetName}": ${err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setLoadingSteps(false);
      setBusy(false);
    }
  }

  async function handleSaveTestChanges() {
    const targetName = selectedTestToRun || testToRun;
    if (!targetName || stepsForm.length === 0) {
      setOutputLog('Selecciona un test y añade pasos para guardar.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/tests/save-recorded`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testName: targetName, steps: stepsForm }),
      });
      const parsed = await readJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (parsed.ok && parsed.data?.ok) {
        setOutputLog(`Test "${targetName}" actualizado con ${stepsForm.length} paso(s).`);
        await refreshStatus();
        await loadResults(targetName);
      } else {
        setOutputLog(
          `Error al guardar test: ${parsed.error ?? parsed.data?.error ?? 'respuesta vacía del servidor'}`
        );
      }
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ minWidth: 0, maxWidth: '100%' }}>
      <h3 style={{ margin: 0, marginBottom: 8 }}>Ejecutar test / Historial de corridas</h3>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, fontSize: 13, alignItems: 'center' }}>
        <div>
          <strong>Test guardado:</strong>
          <select
            value={selectedTestToRun}
            onChange={(e) => setSelectedTestToRun(e.target.value)}
            style={{ minWidth: 220 }}
          >
            <option value="">-- Selecciona un test --</option>
            {savedTests.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <strong>Serial ADB:</strong>{' '}
          <input
            placeholder="Opcional"
            value={selectedSerial}
            onChange={(e) => setSelectedSerial(e.target.value)}
            style={{ width: 140 }}
          />
        </div>
        <select
          value={deviceTarget}
          onChange={(e) => setDeviceTarget(e.target.value as 'physical' | 'emulator')}
        >
          <option value="physical">Dispositivo Físico</option>
          <option value="emulator">Emulador</option>
        </select>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={recordVideo}
            onChange={(e) => setRecordVideo(e.target.checked)}
          />
          Grabar pantalla (.mp4)
        </label>

        <button
          type="button"
          className="primary"
          disabled={busy || !selectedTestToRun}
          onClick={() => {
            setTestToRun(selectedTestToRun);
            setDeviceForModal(selectedSerial);
            setShowModal(true);
          }}
        >
          Correr / Probar test
        </button>

        <button
          type="button"
          disabled={busy || !selectedTestToRun}
          onClick={() => {
            setTestToRun(selectedTestToRun);
            void openTestEditor();
          }}
        >
          Editar pasos del test
        </button>
      </div>

      <div style={{ marginTop: 12, border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <strong>Historial de ejecuciones ({executions.length})</strong>
          <button type="button" onClick={() => void loadExecutions()} disabled={busy}>
            Actualizar
          </button>
        </div>

        {executions.length === 0 ? (
          <p className="app-subtitle">Aún no hay ejecuciones registradas.</p>
        ) : (
          <ul className="step-list">
            {executions.map((run, idx) => {
              const failed = run.ok === false;
              const key = `${run.executedAt}-${idx}`;
              const isOpen = expandedId === key;
              const stepsSorted = [...(run.steps ?? [])].sort((a, b) => a.order - b.order);
              const currentVideoUrl = run.videoUrl;

              return (
                <li
                  className="step-item"
                  key={key}
                  style={{
                    borderColor: failed ? COLOR_FAILED : COLOR_OK,
                    borderLeft: `4px solid ${failed ? COLOR_FAILED : COLOR_OK}`,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <strong style={{ color: failed ? COLOR_FAILED : COLOR_OK }}>
                        {failed ? 'FALLÓ' : 'OK'}
                      </strong>{' '}
                      — {run.testName}
                    </div>
                    <span className="app-subtitle">
                      {new Date(run.executedAt).toLocaleString()}
                      {run.deviceSerial ? ` · ${run.deviceSerial}` : ''}
                      {run.exitCode !== null && run.exitCode !== undefined ? ` · código: ${run.exitCode}` : ''}
                    </span>
                  </div>

                  <div
                    style={{
                      fontSize: 12,
                      marginTop: 4,
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    {run.summary}
                  </div>

                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setExpandedId(isOpen ? null : key)}
                    >
                      {isOpen ? 'Ocultar pasos / video' : 'Ver pasos y video'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleOpenRun(run)}
                    >
                      {loadingRun ? 'Cargando...' : 'Ver detalles'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReplay(run)}
                    >
                      Re-ejecutar
                    </button>
                  </div>

                  {isOpen ? (
                    <div style={{ marginTop: 10 }}>
                      <div style={{ marginBottom: 8 }}>
                        <strong>Grabación de la corrida (.mp4)</strong>
                      </div>
                      {run.videoError && run.videoParts && run.videoParts.length > 0 ? (
                        <p className="app-subtitle" style={{ margin: '0 0 8px', fontSize: 12 }}>
                          {run.videoError}
                        </p>
                      ) : null}

                      {run.videoParts && run.videoParts.length > 0 ? (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 10,
                            marginBottom: 10,
                          }}
                        >
                          <p className="app-subtitle" style={{ margin: 0, fontSize: 12 }}>
                            Grabación dividida en {run.videoParts.length} partes. Se
                            conservan porque ffmpeg no estaba disponible o no pudo
                            unirlas en un único archivo.
                          </p>
                          {run.videoParts.map((part) => (
                            <div key={part.url}>
                              <div style={{ fontSize: 11, marginBottom: 4 }}>
                                Parte {part.segment}
                                {typeof part.bytes === 'number'
                                  ? ` · ${(part.bytes / 1024 / 1024).toFixed(1)} MB`
                                  : ''}
                                {' · '}
                                {part.file}
                              </div>
                              <div
                                style={{
                                  border: '1px solid var(--border)',
                                  borderRadius: 6,
                                  overflow: 'hidden',
                                  backgroundColor: 'var(--panel-2)',
                                }}
                              >
                                <video
                                  src={part.url}
                                  style={{
                                    width: '100%',
                                    maxHeight: 240,
                                    objectFit: 'contain',
                                    background: '#000',
                                  }}
                                  controls
                                  muted
                                  playsInline
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <>
                          <div
                            style={{
                              position: 'relative',
                              width: '100%',
                              maxHeight: 280,
                              backgroundColor: 'var(--panel-2)',
                              border: '1px solid var(--border)',
                              borderRadius: 6,
                              overflow: 'hidden',
                              marginBottom: 10,
                            }}
                          >
                            {currentVideoUrl ? (
                              <video
                                ref={videoRef}
                                src={currentVideoUrl}
                                style={{
                                  width: '100%',
                                  maxHeight: 280,
                                  objectFit: 'contain',
                                  background: '#000',
                                }}
                                controls
                                muted
                                playsInline
                              />
                            ) : (
                              <p className="app-subtitle" style={{ padding: 12, margin: 0 }}>
                                {run.videoError ??
                                  'Video no disponible o no grabado en esta corrida.'}
                              </p>
                            )}
                          </div>

                          {currentVideoUrl && run.videoFile ? (
                            <p
                              className="app-subtitle"
                              style={{ margin: '0 0 8px', fontSize: 11 }}
                            >
                              Archivo: {run.videoFile}
                            </p>
                          ) : null}
                        </>
                      )}

                      {stepsSorted.length > 0 ? (
                        <div style={{ marginTop: 8, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {stepsSorted.map((step) => {
                            const stepFailed = step.status === 'failed';
                            const timestamp = (step as { timestamp?: number }).timestamp ?? 0;
                            const isSelected = activeStep === step.order;
                            return (
                              <div
                                key={`${step.order}-${step.action}`}
                                onClick={() => {
                                  setActiveStep(step.order);
                                  if (videoRef.current) {
                                    videoRef.current.currentTime = timestamp;
                                  }
                                }}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: 4,
                                  backgroundColor: stepFailed
                                    ? 'rgba(239, 68, 68, 0.15)'
                                    : 'rgba(34, 197, 94, 0.12)',
                                  border: isSelected ? '1px solid var(--accent, #38bdf8)' : '1px solid transparent',
                                  color: stepFailed ? COLOR_FAILED : COLOR_OK,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                }}
                              >
                                <span>
                                  <strong>{step.order}.</strong> {step.action}
                                  {step.error ? ` — ${step.error}` : ''}
                                </span>
                                <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                                  t={timestamp}s
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="app-subtitle">No hay pasos detallados.</p>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Modal grande de edición de pasos / prueba */}
      {editModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              width: 'min(92vw, 1100px)',
              maxHeight: '88vh',
              backgroundColor: 'var(--panel-1)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 20,
              overflowY: 'auto',
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                marginBottom: 12,
              }}
            >
              <h4 style={{ margin: 0 }}>
                Editar pasos del test ({selectedTestToRun || testToRun})
              </h4>
              <button
                type="button"
                onClick={closeEditModal}
                style={{ padding: '4px 10px', fontSize: 12 }}
              >
                Cerrar
              </button>
            </div>

            {loadingSteps && (
              <p className="app-subtitle" style={{ marginTop: 0 }}>
                Cargando pasos guardados del test...
              </p>
            )}

            <div
              style={{
                display: 'flex',
                gap: 8,
                marginBottom: 12,
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              <button
                type="button"
                onClick={() => openStepForm()}
                style={{ padding: '4px 10px', fontSize: 12 }}
                disabled={loadingSteps}
              >
                + Añadir paso
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void handleSaveTestChanges()}
                style={{ padding: '4px 10px', fontSize: 12 }}
                disabled={busy || loadingSteps}
              >
                Guardar cambios en test
              </button>
              <span className="app-subtitle" style={{ fontSize: 11, margin: 0 }}>
                Los cambios solo se aplican al pulsar "Guardar cambios en test".
              </span>
            </div>

            <ul className="step-list" style={{ marginBottom: 16 }}>
              {stepsForm.length === 0 ? (
                <p className="app-subtitle">
                  {loadingSteps
                    ? 'Cargando pasos...'
                    : hasGroovyDefinition
                      ? 'El test no tiene pasos JSON guardados, pero sí una definición Groovy asociada. Puedes añadir pasos aquí para gestionarlo visualmente.'
                      : 'El test no tiene pasos guardados. Añade uno para empezar.'}
                </p>
              ) : (
                stepsForm.map((s) => (
                  <li
                    className="step-item"
                    key={s.order}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <strong>{s.order}.</strong> {s.action}
                      {s.targetObjectId
                        ? ` · selector: ${s.targetObjectId}`
                        : ' · sin selector'}
                      {s.expectedText ? ` · texto: ${s.expectedText}` : ''}
                      {s.inputText ? ` · escribir: ${s.inputText}` : ''}
                    </span>
                    <span style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => openStepForm(s)}
                        style={{ fontSize: 11, padding: '2px 6px' }}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setStepsForm((prev) =>
                            prev.filter((x) => x.order !== s.order)
                          )
                        }
                        style={{ fontSize: 11, padding: '2px 6px' }}
                      >
                        Eliminar
                      </button>
                    </span>
                  </li>
                ))
              )}
            </ul>

            {editingStep ? (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <h5 style={{ margin: '0 0 8px' }}>Paso {editingStep.order}</h5>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <input
  placeholder="Acción (tap, input, waitForText, ...)"
  value={editingStep.action || ''}
  onChange={(e) =>
    setEditingStep({
      ...editingStep,
      action: e.target.value as NonNullable<typeof editingStep>['action'],
    })
  }
/>
                  <input
                    placeholder="Selector (targetObjectId)"
                    value={editingStep.targetObjectId || ''}
                    onChange={(e) =>
                      setEditingStep({
                        ...editingStep,
                        targetObjectId: e.target.value,
                      })
                    }
                  />
                  <input
                    placeholder="Texto esperado (expectedText)"
                    value={editingStep.expectedText || ''}
                    onChange={(e) =>
                      setEditingStep({
                        ...editingStep,
                        expectedText: e.target.value,
                      })
                    }
                  />
                  <input
                    placeholder="Texto a escribir (inputText)"
                    value={editingStep.inputText || ''}
                    onChange={(e) =>
                      setEditingStep({
                        ...editingStep,
                        inputText: e.target.value,
                      })
                    }
                  />
                  <input
                    placeholder="Deeplink (deeplinkUrl)"
                    value={editingStep.deeplinkUrl || ''}
                    onChange={(e) =>
                      setEditingStep({
                        ...editingStep,
                        deeplinkUrl: e.target.value,
                      })
                    }
                  />
                  <input
                    placeholder="Chequeo IA (aiCheck)"
                    value={editingStep.aiCheck || ''}
                    onChange={(e) =>
                      setEditingStep({ ...editingStep, aiCheck: e.target.value })
                    }
                  />
                </div>
                <input
                  style={{ width: '100%', marginBottom: 8, boxSizing: 'border-box' }}
                  placeholder="Nota natural (naturalNote)"
                  value={editingStep.naturalNote || ''}
                  onChange={(e) =>
                    setEditingStep({ ...editingStep, naturalNote: e.target.value })
                  }
                />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={saveEditedStep}
                    className="primary"
                    style={{ padding: '6px 12px' }}
                  >
                    Aceptar paso en lista
                  </button>
                  <button
                    type="button"
                    onClick={closeStepForm}
                    style={{ padding: '6px 12px' }}
                  >
                    Cancelar paso
                  </button>
                </div>
              </div>
            ) : (
              <p className="app-subtitle" style={{ margin: 0 }}>
                Pulsa "Editar" en un paso o "+ Añadir paso" para modificar sus
                campos.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Modal Correr / Probar */}
      {showModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              width: 'min(90vw, 450px)',
              backgroundColor: 'var(--panel-1)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: 20,
              boxSizing: 'border-box',
            }}
          >
            <h4 style={{ margin: 0, marginBottom: 12 }}>Correr / Probar test</h4>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Test:</label>
              <select
                value={testToRun}
                onChange={(e) => setTestToRun(e.target.value)}
                style={{ width: '100%', padding: 6 }}
              >
                <option value="">-- Selecciona un test --</option>
                {savedTests.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>Serial dispositivo (opcional):</label>
              <input
                value={deviceForModal}
                onChange={(e) => setDeviceForModal(e.target.value)}
                placeholder="Ej. emulator-5554"
                style={{ width: '100%', padding: 6 }}
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="primary"
                onClick={() => void handleRunTest(testToRun, deviceForModal)}
                style={{ flex: 1, padding: 8 }}
                disabled={busy || !testToRun}
              >
                Ejecutar ahora
              </button>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                style={{ flex: 1, padding: 8 }}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}