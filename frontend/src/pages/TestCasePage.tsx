import { useState } from 'react';
import {
  generateTestCase,
  saveTestCase,
  type GeneratedTestCase,
  type RecordedStepInput,
} from '../api/qaApi';
import { useStudio } from '../context/StudioContext';

export function TestCasePage() {
  const {
    navigate,
    appPackage,
    setTestName,
    setSteps,
    setOutputLog,
    busy,
    setBusy,
  } = useStudio();

  const [prompt, setPrompt] = useState('');
  const [generated, setGenerated] = useState<GeneratedTestCase | null>(null);
  const [stepsDraft, setStepsDraft] = useState<string[]>([]);

  const preconditions = generated?.preconditions ?? [];
  const stepsList = stepsDraft.length > 0 ? stepsDraft : generated?.steps ?? [];

  function updateStep(index: number, value: string) {
    setStepsDraft((prev) =>
      prev.map((step, currentIndex) =>
        currentIndex === index ? value : step
      )
    );
  }

  function removeStep(index: number) {
    setStepsDraft((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
  }

  function addStep() {
    setStepsDraft((prev) => [...prev, '']);
  }

  async function handleGenerate() {
    if (!prompt.trim()) {
      setOutputLog('Escribe un prompt funcional para generar el caso.');
      return;
    }

    setBusy(true);
    try {
      const res = await generateTestCase({
        prompt: prompt.trim(),
        appPackage: appPackage.trim() || undefined,
      });
      const data = (res ?? {}) as GeneratedTestCase;

      const nextGenerated: GeneratedTestCase = {
        testName:
          typeof data?.testName === 'string' && data.testName.trim()
            ? data.testName.trim()
            : 'TC_Caso',
        usedLlm: Boolean(data?.usedLlm),
        objective: typeof data?.objective === 'string' ? data.objective : '',
        preconditions: Array.isArray(data?.preconditions)
          ? data.preconditions.map((item) => String(item))
          : [],
        steps: Array.isArray(data?.steps) ? data.steps.map((item) => String(item)) : [],
        expectedResult: typeof data?.expectedResult === 'string' ? data.expectedResult : '',
      };

      setGenerated(nextGenerated);
      setStepsDraft(Array.isArray(nextGenerated.steps) ? nextGenerated.steps.map(String) : []);
      setOutputLog(
        `Caso generado con IA (${nextGenerated.usedLlm ? 'LLM' : 'fallback'}): ${nextGenerated.testName}`
      );
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    if (!generated) {
      setOutputLog('Genera un caso antes de guardar.');
      return;
    }
    if (!generated.objective.trim()) {
      setOutputLog('El caso generado no tiene objetivo para guardar.');
      return;
    }
    if (generated.steps.length === 0) {
      setOutputLog('El caso generado no tiene pasos para guardar.');
      return;
    }

    setBusy(true);
    try {
      const res = await saveTestCase({
        name: generated.testName,
        objective: generated.objective,
        preconditions: generated.preconditions,
        steps: generated.steps,
        expectedResult: generated.expectedResult,
        appPackage,
      });
      const saved = res?.saved;
      setOutputLog(
        `Caso guardado: ${saved?.testName ?? generated.testName} · ${generated.steps.length} paso(s)`
      );
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function buildRecordedSteps(stepTexts: string[]): RecordedStepInput[] {
    const cleanedSteps = stepTexts
      .map((text) => text.replace(/^#\d+\s*/, '').trim())
      .filter((text) => text.length > 0);

    return cleanedSteps.map((text, index) => ({
      order: index + 1,
      action: 'tap',
      targetObjectId: text,
      objectName: text,
      naturalNote: text,
    }));
  }

  function handleSendToFormulate() {
    const sourceSteps = stepsList.filter((step) => step.trim().length > 0);
    const recorded = buildRecordedSteps(sourceSteps);

    setSteps(recorded);
    if (generated?.testName) {
      setTestName(generated.testName);
    }

    setOutputLog(
      `Enviando ${recorded.length} paso(s) del caso a Formular (IA) como guía de grabación/formulación.`
    );

    navigate('/formular');
  }

  return (
    <section className="card">
      <h3>Casos de Prueba con IA</h3>
      <p className="app-subtitle" style={{ marginTop: 0 }}>
        Redacta un prompt funcional y la IA genera objetivo, precondiciones, pasos
        numerados y resultado esperado.
      </p>

      <label className="field" style={{ marginBottom: 12 }}>
        Prompt funcional
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ej. ingresar a Restaurantes, entrar a una tienda y agregar un producto"
          style={{
            width: '100%',
            padding: 8,
            borderRadius: 8,
            border: '1px solid var(--border)',
            backgroundColor: 'var(--panel-2)',
            color: 'var(--text)',
            fontSize: 13,
          }}
        />
      </label>

      <div className="actions-row" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className="primary"
          onClick={() => void handleGenerate()}
          disabled={busy}
        >
          1. Generar caso con IA
        </button>
      </div>

      {generated ? (
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 12,
            backgroundColor: 'var(--panel-2)',
          }}
        >
          <div style={{ marginBottom: 8 }}>
            <strong>Nombre del caso:</strong> {generated.testName}
            <span className="app-subtitle" style={{ marginLeft: 8 }}>
              {generated.usedLlm ? 'generado con LLM' : 'fallback'}
            </span>
          </div>

          <div style={{ marginBottom: 8 }}>
            <strong>Objetivo:</strong>
            <div>{generated.objective}</div>
          </div>

          <div style={{ marginBottom: 8 }}>
            <strong>Precondiciones:</strong>
            <ul className="step-list" style={{ marginTop: 6 }}>
              {preconditions.map((precondition, index) => (
                <li key={`${precondition}-${index}`} className="step-item">
                  {precondition}
                </li>
              ))}
            </ul>
          </div>

          <div style={{ marginBottom: 8 }}>
            <strong>Pasos numerados:</strong>
            <div style={{ marginTop: 6 }}>
              {stepsList.map((step, index) => (
                <div
                  key={`${index}-${step}`}
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'center',
                    marginBottom: 6,
                  }}
                >
                  <strong style={{ minWidth: 30 }}>#{index + 1}</strong>
                  <input
                    value={step}
                    onChange={(e) => updateStep(index, e.target.value)}
                    placeholder={`#${index + 1} ...`}
                    disabled={busy}
                    style={{
                      flex: 1,
                      padding: 8,
                      borderRadius: 8,
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--panel)',
                      color: 'var(--text)',
                      fontSize: 13,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => removeStep(index)}
                    disabled={busy}
                  >
                    Quitar
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addStep}
              disabled={busy}
              style={{ marginTop: 6 }}
            >
              + Agregar paso
            </button>
          </div>

          <div style={{ marginBottom: 8 }}>
            <strong>Resultado esperado:</strong>
            <div>{generated.expectedResult}</div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="primary"
              onClick={() => void handleSave()}
              disabled={busy}
            >
              2. Guardar caso
            </button>
            <button
              type="button"
              onClick={handleSendToFormulate}
              disabled={busy || stepsList.length === 0}
            >
              Enviar pasos a Formular (IA)
            </button>
          </div>
        </div>
      ) : (
        <p className="app-subtitle">
          Aún no hay un caso generado. Completa el prompt y pulsa “Generar caso con
          IA”.
        </p>
      )}
    </section>
  );
}
