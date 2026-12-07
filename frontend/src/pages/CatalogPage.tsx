import { useEffect } from 'react';
import { useStudio } from '../context/StudioContext';

export function CatalogPage() {
  const {
    navigate,
    savedTests,
    setSelectedTestToRun,
    keywordsList,
    locatorsList,
    pendingUpdates,
    refreshStatus,
    refreshPendingUpdates,
    resolvePendingUpdate,
    busy,
  } = useStudio();

  useEffect(() => {
    void refreshStatus();
    void refreshPendingUpdates();
  }, [refreshStatus, refreshPendingUpdates]);

  return (
    <section className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 12,
        }}
      >
        <h3 style={{ margin: 0 }}>
          Catálogo de Tests, Keywords Groovy y Locators
        </h3>
        <button
          type="button"
          onClick={refreshStatus}
          disabled={busy}
        >
          Actualizar catálogo
        </button>
      </div>

      <div className="grid-3">
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
          }}
        >
          <h4>Tests guardados ({savedTests.length})</h4>
          {savedTests.length === 0 ? (
            <p className="app-subtitle">Aún no hay tests guardados.</p>
          ) : (
            <ul className="step-list">
              {savedTests.map((t) => (
                <li
                  className="step-item"
                  key={t}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <strong>{t}</strong>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedTestToRun(t);
                      navigate('/ejecutar');
                    }}
                  >
                    Ir a ejecutar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
          }}
        >
          <h4>Clases Keywords POO ({keywordsList.length})</h4>
          {keywordsList.length === 0 ? (
            <p className="app-subtitle">Aún no hay clases Keyword.</p>
          ) : (
            <ul className="step-list">
              {keywordsList.map((kw, idx) => {
                const kwInfo =
                  typeof kw === 'string'
                    ? ({ className: kw } as { className?: string; usedInTests?: string[] })
                    : (kw as { className?: string; usedInTests?: string[] });
                const className = kwInfo?.className ?? JSON.stringify(kw);
                const usedInTests = kwInfo?.usedInTests ?? [];

                return (
                  <li className="step-item" key={idx}>
                    <strong>{className}</strong>
                    <div className="app-subtitle" style={{ marginTop: 4 }}>
                      {usedInTests.length > 0
                        ? `Usada en: ${usedInTests.join(', ')}`
                        : 'Aún no se usa en ningún test guardado.'}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
          }}
        >
          <h4>Objetos / Locators ({locatorsList.length})</h4>
          {locatorsList.length === 0 ? (
            <p className="app-subtitle">Aún no hay locators únicos.</p>
          ) : (
            <ul className="step-list">
              {locatorsList.map((loc, idx) => (
                <li className="step-item" key={idx}>
                  <strong>
                    {typeof loc === 'string'
                      ? loc
                      : ((loc as { name?: string })?.name ??
                        JSON.stringify(loc))}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
          }}
        >
          <h4>
            Actualizaciones pendientes de auto-healing (
            {pendingUpdates.filter((item) => item.status === 'pending').length})
          </h4>
          {pendingUpdates.filter((item) => item.status === 'pending').length ===
            0 ? (
            <p className="app-subtitle">Sin actualizaciones pendientes.</p>
          ) : (
            <ul className="step-list">
              {pendingUpdates
                .filter((item) => item.status === 'pending')
                .map((item) => (
                  <li className="step-item" key={item.id}>
                    <div>
                      <strong>
                        {item.objectName ?? item.locatorId ?? 'Objeto'}
                      </strong>{' '}
                      · {item.testName}
                      <div className="app-subtitle">
                        Falló con {item.failingStrategy ?? 'selector'}=
                        {item.failingValue ?? ''}. Sugerir:{' '}
                        {item.suggestedStrategy ?? ''}=
                        {item.suggestedValue ?? ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void resolvePendingUpdate(item.id, 'approved')}
                      >
                        Aprobar
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void resolvePendingUpdate(item.id, 'rejected')}
                      >
                        Rechazar
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}