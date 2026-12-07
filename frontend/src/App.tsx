import './index.css';
import { Sidebar } from './components/Sidebar';
import { StudioProvider, useStudio } from './context/StudioContext';
import { CatalogPage } from './pages/CatalogPage';
import { DesignPage } from './pages/DesignPage';
import { RecordPage } from './pages/RecordPage';
import { RunPage } from './pages/RunPage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { TestCasePage } from './pages/TestCasePage';
import { UnifiedRunPage } from './pages/UnifiedRunPage';

function StudioShell() {
  const { currentPath, outputLog } = useStudio();

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '240px 1fr',
        minHeight: '100vh',
      }}
    >
      <Sidebar />

      <main
        className="app-shell"
        style={{ maxWidth: '100%', margin: 0, padding: '18px 22px' }}
      >
        {currentPath === '/grabar' && <RecordPage />}
        {currentPath === '/formular' && <DesignPage />}
        {currentPath === '/casos' && <TestCasePage />}
        {currentPath === '/catalogo' && <CatalogPage />}
        {currentPath === '/ejecutar' && <UnifiedRunPage />}

        <pre className="console-box" style={{ marginTop: 14 }}>
          {outputLog}
        </pre>
      </main>
    </div>
  );
}

export function App() {
  return (
    <StudioProvider>
      <StudioShell />
    </StudioProvider>
  );
}

export default App;