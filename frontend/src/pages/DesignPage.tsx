import { useState } from 'react';
import {
  planTestCase,
  runSavedTest,
  saveTestPlan,
  type DeviceTarget,
  type RecordedStepInput,
} from '../api/qaApi';
import { useStudio } from '../context/StudioContext';

export function DesignPage() {
  const {
    navigate,
    testName,
    setTestName,
    appPackage,
    setAppPackage,
    deviceTarget,
    setDeviceTarget,
    steps,
    pushStep,
    selectedElement,
    planResult,
    setPlanResult,
    setOutputLog,
    refreshStatus,
    busy,
    setBusy,
  } = useStudio();

  const [stepAction, setStepAction] =
    useState<RecordedStepInput['action']>('scrollUntilTitle');
  const [titleCondition, setTitleCondition] = useState('Promociones');
  const [expectedText, setExpectedText] = useState('');
  const [inputText, setInputText] = useState('');
  const [deeplinkUrl, setDeeplinkUrl] = useState('miapp://promociones');
  const [aiCheck, setAiCheck] = useState(
    'Se ve la pantalla principal de la app'
  );
  const [naturalNote, setNaturalNote] = useState(
    'scroll hasta título Promociones en carrusel'
  );

  function handleAddStep() {
    pushStep({
      action: stepAction,
      ...(selectedElement
        ? {
            targetObjectId:
              selectedElement.resourceId ||
              selectedElement.contentDesc ||
              selectedElement.text,
          }
        : {}),
      ...(stepAction === 'scrollUntilTitle' && titleCondition.trim()
        ? { titleCondition: titleCondition.trim() }
        : {}),
      ...(stepAction === 'waitForText' && expectedText.trim()
        ? { expectedText: expectedText.trim() }
        : {}),
      ...(stepAction === 'input' && inputText.trim()
        ? { inputText: inputText.trim() }
        : {}),
      ...(stepAction === 'deeplink' && deeplinkUrl.trim()
        ? { deeplinkUrl: deeplinkUrl.trim() }
        : {}),
      ...(stepAction === 'aiVerify' && aiCheck.trim()
        ? { aiCheck: aiCheck.trim() }
        : {}),
      ...(naturalNote.trim() ? { naturalNote: naturalNote.trim() } : {}),
    });
  }

  async function handleGeneratePlan() {
    setBusy(true);
    try {
      const plan = await planTestCase({
        testName,
        deviceTarget,
        appPackage,
        steps,
      });
      setPlanResult(plan);
      setOutputLog(JSON.stringify(plan, null, 2));
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAndRun() {
    if (!planResult || typeof planResult !== 'object') {
      setOutputLog('Primero genera el plan Groovy antes de guardar y ejecutar.');
      return;
    }

    setBusy(true);
    try {
      const p = planResult as {
        testName: string;
        newKeywordClasses: { className: string; groovyCode: string }[];
        testGroovyCode: string;
      };

      const saved = await saveTestPlan({
        testName: p.testName,
        newKeywordClasses: p.newKeywordClasses,
        testGroovyCode: p.testGroovyCode,
        steps,
      });

      const runRes = await runSavedTest(p.testName);
      await refreshStatus();

      setOutputLog(
        JSON.stringify(
          {
            saved,
            runResult: runRes,
          },
          null,
          2
        )
      );
      navigate('/ejecutar');
    } catch (err) {
      setOutputLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h3>Formulación del caso con IA (Groovy POO + Keywords)</h3>
      <div className="grid-3" style={{ marginBottom: 14 }}>
        <label className="field">
          Nombre del Test
          <input
            value={testName}
            onChange={(e) => setTestName(e.target.value)}
          />
        </label>
        <label className="field">
          App Package
          <input
            value={appPackage}
            onChange={(e) => setAppPackage(e.target.value)}
          />
        </label>
        <label className="field">
          Objetivo de ejecución
          <select
            value={deviceTarget}
            onChange={(e) => setDeviceTarget(e.target.value as DeviceTarget)}
          >
            <option value="physical">Dispositivo Físico (physical)</option>
            <option value="emulator">Emulador (emulator)</option>
          </select>
        </label>
      </div>

      <h4>Pasos del caso</h4>
      <div className="step-toolbar">
        <select
          value={stepAction}
          onChange={(e) =>
            setStepAction(e.target.value as RecordedStepInput['action'])
          }
        >
          <option value="scrollUntilTitle">scrollUntilTitle</option>
          <option value="scrollDown">scrollDown</option>
          <option value="waitForText">waitForText</option>
          <option value="input">input</option>
          <option value="deeplink">deeplink</option>
          <option value="aiVerify">aiVerify (verificación con IA)</option>
          <option value="tap">tap</option>
          <option value="swipe">swipe</option>
          <option value="wait">wait</option>
          <option value="assert">assert</option>
        </select>

        {stepAction === 'scrollUntilTitle' && (
          <input
            placeholder="Título a buscar"
            value={titleCondition}
            onChange={(e) => setTitleCondition(e.target.value)}
          />
        )}

        {stepAction === 'waitForText' && (
          <input
            placeholder="Texto esperado"
            value={expectedText}
            onChange={(e) => setExpectedText(e.target.value)}
          />
        )}

        {stepAction === 'input' && (
          <input
            placeholder="Texto a escribir"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
          />
        )}

        {stepAction === 'deeplink' && (
          <input
            placeholder="Deeplink"
            value={deeplinkUrl}
            onChange={(e) => setDeeplinkUrl(e.target.value)}
          />
        )}

        {stepAction === 'aiVerify' && (
          <input
            style={{ flex: 1, minWidth: 220 }}
            placeholder="¿Qué debe verse en pantalla? (verificación IA)"
            value={aiCheck}
            onChange={(e) => setAiCheck(e.target.value)}
          />
        )}

        <input
          style={{ flex: 1, minWidth: 220 }}
          placeholder="Nota en lenguaje natural..."
          value={naturalNote}
          onChange={(e) => setNaturalNote(e.target.value)}
        />

        <button type="button" onClick={handleAddStep} disabled={busy}>
          + Agregar paso
        </button>
      </div>

      <ul className="step-list" style={{ marginBottom: 14 }}>
        {steps.map((s) => (
          <li className="step-item" key={s.order}>
            <strong>#{s.order}</strong> — <strong>{s.action}</strong>
            {s.objectName ? ` · nombre: "${s.objectName}"` : ''}
            {s.targetObjectId ? ` · id/obj: "${s.targetObjectId}"` : ''}
            {s.aiCheck ? ` · IA: "${s.aiCheck}"` : ''}
            {s.titleCondition ? ` · título: "${s.titleCondition}"` : ''}
            {s.expectedText ? ` · esperar: "${s.expectedText}"` : ''}
            {s.inputText ? ` · texto: "${s.inputText}"` : ''}
            {s.deeplinkUrl ? ` · deeplink: "${s.deeplinkUrl}"` : ''}
            {s.naturalNote ? ` · ${s.naturalNote}` : ''}
          </li>
        ))}
      </ul>

      <div className="actions-row">
        <button
          type="button"
          className="primary"
          onClick={handleGeneratePlan}
          disabled={busy}
        >
          1. Generar Groovy POO y Keywords con IA
        </button>
        <button
          type="button"
          onClick={handleSaveAndRun}
          disabled={busy || !planResult}
        >
          2. Guardar en Workspace y Ejecutar
        </button>
      </div>
    </section>
  );
}