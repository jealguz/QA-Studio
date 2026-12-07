import { useCallback, useEffect, useState } from 'react';
import { runSavedTest } from '../api/qaApi';
import { API_BASE, useStudio } from '../context/StudioContext';

interface ExecutionRow {
  testName: string;
  executedAt: string;
  ok: boolean;
  deviceSerial?: string;
  summary: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
}

export function RunPage() {
  const {
    savedTests,
    selectedTestToRun,
    setSelectedTestToRun,
    selectedSerial,
    setSelectedSerial,
    deviceTarget,
    setDeviceTarget,
    appiumReachable,
    devices,
    refreshStatus,
    setOutputLog,
    busy,
    setBusy,
  } = useStudio();

  const [results, setResults] = useState<ExecutionRow[]>([]);

  const loadResults = useCallback(async (testName: string) => {
    if (!testName) {
      setResults([]);
      return;
    }
    try {
      const res = await fetch(
        `${API_BASE}/api/tests/${encodeURIComponent(testName)}/results`
      );
      const data = await res.json();
      setResults(Array.isArray(data) ? (data as ExecutionRow[]) : []);
    } catch {
      setResults([]);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    loadResults(selectedTestToRun);
  }, [selectedTestToRun, loadResults]);

  async function handleRun() {
    if (!selectedTestToRun) return;
    setBusy(true);
    try {
      const runRes = await runSavedTest(selectedTestToRun);
      setOutputLog(JSON.stringify(runRes, null, 2));
      await loadResults(selectedTestToRun);
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h3>Ejecución de pruebas (Appium / Dispositivo Android)</h3>

      <div
        style={{
          display: 'flex',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 12,
          fontSize: 13,
        }}
      >
        <div>
          <strong>Dispositivos ADB:</strong>{' '}
          <span className={devices.length > 0 ? 'ok' : 'warn'}>
            {devices.length}
          </span>
        </div>
        <div>
          <strong>Servidor Appium:</strong>{' '}
          <span className={appiumReachable ? 'ok' : 'warn'}>
            {appiumReachable ? 'Conectado' : 'Sin conexión'}
          </span>
        </div>
      </div>

      <div className="step-toolbar">
        <select
          value={selectedTestToRun}
          onChange={(e) => setSelectedTestToRun(e.target.value)}
          style={{ minWidth: 240 }}
        >
          <option value="">-- Selecciona un test guardado --</option>
          {savedTests.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <input
          placeholder="Serial del dispositivo (opcional)"
          value={selectedSerial}
          onChange={(e) => setSelectedSerial(e.target.value)}
        />

        <select
          value={deviceTarget}
          onChange={(e) =>
            setDeviceTarget(e.target.value as 'physical' | 'emulator')
          }
        >
          <option value="physical">Dispositivo Físico (physical)</option>
          <option value="emulator">Emulador (emulator)</option>
        </select>

        <button
          type="button"
          className="primary"
          disabled={busy || !selectedTestToRun}
          onClick={handleRun}
        >
          Ejecutar Test seleccionado
        </button>
      </div>

      <div
        style={{
          marginTop: 16,
          border: '1px solid var(--border)',
          borderRadius: 8,
          padding: 10,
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
          <strong>Historial de ejecuciones ({results.length})</strong>
          <span className="app-subtitle">Guardado en la base local</span>
        </div>

        {results.length === 0 ? (
          <p className="app-subtitle">
            Aún no hay ejecuciones registradas para este test.
          </p>
        ) : (
          <ul className="step-list">
            {results.map((r, idx) => (
              <li
                className="step-item"
                key={`${r.executedAt}-${idx}`}
                style={{
                  borderColor: r.ok ? '#22c55e' : '#ef4444',
                }}
              >
                <strong className={r.ok ? 'ok' : 'warn'}>
                  {r.ok ? 'OK' : 'FALLÓ'}
                </strong>{' '}
                — {new Date(r.executedAt).toLocaleString()}
                {r.deviceSerial ? ` · ${r.deviceSerial}` : ''}
                {r.exitCode !== null && r.exitCode !== undefined
                  ? ` · código: ${r.exitCode}`
                  : ''}
                <div style={{ fontSize: 11, marginTop: 2 }}>{r.summary}</div>
                {r.stderr ? (
                  <pre
                    style={{
                      margin: '6px 0 0',
                      padding: 6,
                      fontSize: 11,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      maxHeight: 140,
                      overflow: 'auto',
                      backgroundColor: 'var(--panel-2)',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                    }}
                  >
                    {r.stderr}
                  </pre>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}