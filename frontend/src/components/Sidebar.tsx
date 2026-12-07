import { useStudio, type RoutePath } from '../context/StudioContext';

const MENU_ITEMS: { path: RoutePath; label: string; desc: string }[] = [
  { path: '/grabar', label: '1. Grabar y Spy', desc: 'Pantalla, taps y objetos' },
  { path: '/formular', label: '2. Formular (IA)', desc: 'Groovy POO y Keywords' },
  {
    path: '/casos',
    label: '2.5. Casos de Prueba',
    desc: 'Prompt funcional con IA',
  },
  { path: '/catalogo', label: '3. Tests y Keys', desc: 'Repositorio guardado' },
  {
    path: '/ejecutar',
    label: '4. Ejecutar / Historial',
    desc: 'Corrida en celular y historial de corridas (unificado)',
  },
];

export function Sidebar() {
  const {
    currentPath,
    navigate,
    devices,
    appiumReachable,
    keywordsList,
    locatorsList,
    steps,
    busy,
    refreshStatus,
  } = useStudio();

  return (
    <aside
      style={{
        borderRight: '1px solid var(--border)',
        padding: '18px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        backgroundColor: 'rgba(11, 16, 27, 0.75)',
      }}
    >
      <div>
        <h1 className="app-title" style={{ fontSize: 19, marginBottom: 4 }}>
          QA Groovy Studio
        </h1>
        <p className="app-subtitle" style={{ fontSize: 12, margin: 0 }}>
          Appium · IA · Groovy POO
        </p>
      </div>

      <nav style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {MENU_ITEMS.map((item) => {
          const active = currentPath === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 8,
                border: active
                  ? '1px solid #38bdf8'
                  : '1px solid var(--border)',
                backgroundColor: active
                  ? 'rgba(56, 189, 248, 0.14)'
                  : 'transparent',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <strong style={{ fontSize: 13 }}>
                {item.label}
                {item.path === '/grabar' ? ` (${steps.length})` : ''}
              </strong>
              <span className="app-subtitle" style={{ fontSize: 11 }}>
                {item.desc}
              </span>
            </button>
          );
        })}
      </nav>

      <div
        style={{
          marginTop: 'auto',
          paddingTop: 12,
          borderTop: '1px solid var(--border)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          fontSize: 12,
        }}
      >
        <div>
          <strong>ADB:</strong>{' '}
          <span className={devices.length > 0 ? 'ok' : 'warn'}>
            {devices.length} conectado(s)
          </span>
        </div>
        <div>
          <strong>Appium:</strong>{' '}
          <span className={appiumReachable ? 'ok' : 'warn'}>
            {appiumReachable ? 'Conectado' : 'Sin conexión'}
          </span>
        </div>
        <div>
          <strong>Keywords:</strong> {keywordsList.length} ·{' '}
          <strong>Locators:</strong> {locatorsList.length}
        </div>
        <button type="button" onClick={refreshStatus} disabled={busy}>
          Refrescar estado
        </button>
      </div>
    </aside>
  );
}