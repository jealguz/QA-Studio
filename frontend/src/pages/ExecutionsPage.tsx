import { useCallback, useEffect, useState } from 'react';
import {
  getExecutions,
  getRunResult,
  runSavedTest,
  type ExecutionRecord,
} from '../api/qaApi';
import { useStudio } from '../context/StudioContext';

const COLOR_OK = '#22c55e';
const COLOR_FAILED = '#ef4444';

function executionStamp(executedAt: string): string {
  return new Date(executedAt).toISOString().replace(/[:.]/g, '-');
}

export function ExecutionsPage() {
  const { busy, setBusy, setOutputLog, refreshStatus } = useStudio();

  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<Record<string, unknown> | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);

  const loadExecutions = useCallback(async () => {
    try {
      const data = await getExecutions();
      setExecutions(Array.isArray(data) ? (data as ExecutionRecord[]) : []);
    } catch {
      setExecutions([]);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    void loadExecutions();
  }, [refreshStatus, loadExecutions]);

  async function handleOpenRun(run: ExecutionRecord) {
    const stamp = executionStamp(run.executedAt);
    setLoadingRun(true);
    try {
      const result = await getRunResult(stamp);
      setRunResult(result ?? null);
      setOutputLog(
        result
          ? `Grabación de la corrida ${stamp} consultada (${run.testName}).`
          : `No existe la grabación guardada para ${stamp}.`
      );
    } catch {
      setRunResult(null);
      setOutputLog(`No se pudo abrir la grabación para ${stamp}.`);
    } finally {
      setLoadingRun(false);
    }
  }

  async function handleReplay(run: ExecutionRecord) {
    if (!run.testName) {
      return;
    }
    setBusy(true);
    try {
      const res = await runSavedTest(run.testName);
      setOutputLog(JSON.stringify(res, null, 2));
      await loadExecutions();
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card"
      style={{ minWidth: 0, maxWidth: '100%' }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 12,
          gap: 12,
          flexWrap: 'wrap',
          minWidth: 0,
        }}
      >
        <h3 style={{ margin: 0 }}>Historial de Ejecuciones</h3>
        <button type="button" onClick={() => void loadExecutions()} disabled={busy}>
          Actualizar ejecuciones
        </button>
      </div>

      <p className="app-subtitle" style={{ marginTop: 0 }}>
        Las corridas que pasan se marcan en verde y las que fallan en rojo. Al
        abrir una corrida se muestra el avance por pasos y se puede revisar la
        grabación guardada.
      </p>

      {executions.length === 0 ? (
        <p className="app-subtitle">Aún no hay ejecuciones registradas.</p>
      ) : (
        <ul className="step-list">
          {executions.map((run, idx) => {
            const failed = run.ok === false;
            const key = `${run.executedAt}-${idx}`;
            const isOpen = expandedId === key;

            const steps = [...(run.steps ?? [])].sort(
              (a, b) => a.order - b.order
            );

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
                  <strong style={{ color: failed ? COLOR_FAILED : COLOR_OK }}>
                    {failed ? 'FALLÓ' : 'OK'}
                  </strong>{' '}
                  — {run.testName}
                  <span className="app-subtitle">
                    {' '}
                    {new Date(run.executedAt).toLocaleString()}
                    {run.deviceSerial ? ` · ${run.deviceSerial}` : ''}
                    {run.exitCode !== null && run.exitCode !== undefined
                      ? ` · código: ${run.exitCode}`
                      : ''}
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
                    {isOpen ? 'Ocultar pasos' : 'Ver pasos'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleOpenRun(run)}
                  >
                    {loadingRun ? 'Abriendo grabación...' : 'Abrir grabación'}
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
                    {steps.length > 0 ? (
                      <ul className="step-list">
                        {steps.map((step) => {
                          const stepFailed = step.status === 'failed';
                          return (
                            <li
                              className="step-item"
                              key={`${step.order}-${step.action}`}
                              style={{
                                borderColor: stepFailed
                                  ? COLOR_FAILED
                                  : COLOR_OK,
                                borderLeft: `4px solid ${
                                  stepFailed ? COLOR_FAILED : COLOR_OK
                                }`,
                              }}
                            >
                              <strong style={{ color: stepFailed ? COLOR_FAILED : COLOR_OK }}>
                                #{step.order} · {step.action}
                              </strong>
                              {stepFailed ? ' — FALLÓ' : ' — OK'}
                              {step.error ? (
                                <pre
                                  style={{
                                    margin: '6px 0 0',
                                    padding: 6,
                                    fontSize: 11,
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                    overflowWrap: 'anywhere',
                                    overflowX: 'auto',
                                    maxWidth: '100%',
                                    backgroundColor: 'var(--panel-2)',
                                    border: '1px solid var(--border)',
                                    borderRadius: 6,
                                  }}
                                >
                                  {step.error}
                                </pre>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <pre
                        className="console-box"
                        style={{
                          maxHeight: 220,
                          maxWidth: '100%',
                          overflowX: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {run.stderr || run.summary}
                      </pre>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {runResult ? (
        <div style={{ marginTop: 14 }}>
          <strong>Resultado de la grabación abierta:</strong>
          <pre
            className="console-box"
            style={{
              marginTop: 8,
              maxHeight: 260,
              maxWidth: '100%',
              overflowX: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflowWrap: 'anywhere',
            }}
          >
            {JSON.stringify(runResult, null, 2)}
          </pre>
        </div>
      ) : null}
    </section>
  );
}
