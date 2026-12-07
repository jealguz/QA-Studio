import type {
  DeviceTarget,
  EnvironmentPlan,
  KeywordClassInfo,
  ObjectLocator,
  RecordedStep,
} from '../config/types';
import { LlmClient } from './llmClient';
import { RepoService } from '../repository/repoService';
import { KeywordService } from '../repository/keywordService';

export interface GeneratedTestPlan {
  testName: string;
  usedLlm: boolean;
  reusedLocators: ObjectLocator[];
  newKeywordClasses: {
    className: string;
    groovyCode: string;
  }[];
  testGroovyCode: string;
  environmentPlan: EnvironmentPlan;
}

export interface GeneratedTestCase {
  testName: string;
  usedLlm: boolean;
  objective: string;
  preconditions: string[];
  steps: string[];
  expectedResult: string;
}

export class AiPlannerService {
  private llm: LlmClient;
  private repoService: RepoService;
  private keywordService: KeywordService;

  constructor(
    llm = new LlmClient(),
    repoService = new RepoService(process.cwd()),
    keywordService = new KeywordService(process.cwd())
  ) {
    this.llm = llm;
    this.repoService = repoService;
    this.keywordService = keywordService;
  }

  async buildPlan(params: {
    testName: string;
    deviceTarget: DeviceTarget;
    appPackage: string;
    steps: RecordedStep[];
    existingLocators: ObjectLocator[];
    existingKeywords: KeywordClassInfo[];
  }): Promise<GeneratedTestPlan> {
    const fallback = this.buildFallbackPlan(params);

    if (!this.llm.isConfigured()) {
      return fallback;
    }

    try {
      // Build enriched info about existing keywords for the LLM
      const keywordSummaries = this.keywordService.getKeywordSummaries();
      const existingKeywordNames = new Set(
        params.existingKeywords.map((k) => k.className)
      );

      const systemPrompt = [
        'Eres un arquitecto de QA mobile experto en Appium y Groovy POO.',
        'Responde ÚNICAMENTE con un JSON válido con las claves:',
        'newKeywordClasses (array de { className, groovyCode }), testGroovyCode (string), environmentPlan (objeto).',
        'No dupliques clases o métodos que ya existan en existingKeywords - si una acción ya tiene una keyword equivalente, menciónala en su lugar o reutilízala.',
        'Para scroll hasta título o carrusel, usa bucles condicionales con límite de intentos.',
        'Usa resource-id como estrategia de selector preferente, luego accessibility-id, luego text/content-desc.',
        'El testGroovyCode debe ser un script ejecutable directamente con groovy: incluye imports de io.appium.java_client.android.AndroidDriver, io.appium.java_client.android.options.UiAutomator2Options, io.appium.java_client.AppiumBy y org.openqa.selenium.By.',
        'El script debe crear el AndroidDriver usando System.getenv("APPIUM_URL") con fallback http://127.0.0.1:4723, usar UiAutomator2Options con el appPackage y cerrar el driver en un bloque finally.',
        'No entregues solo la definición de la clase: agrega el arranque que instancia el driver y llama al método ejecutar().',
        'Cada paso puede incluir objectName: es el nombre lógico que el usuario asignó a un objeto que no tenía nombre; úsalo para identificar el objeto en el código y en las keywords.',
        'Cada paso puede incluir aiCheck: es una condición en lenguaje natural que debe verificarse contra la pantalla; genera una aserción o keyword de verificación con IA que reciba ese texto.',
        'Si generas nuevo código Groovy, asegúrate de que el nombre de clase no coincida con ninguna clase existente.',
      ].join(' ');

      const userPrompt = JSON.stringify({
        testName: fallback.testName,
        deviceTarget: params.deviceTarget,
        appPackage: params.appPackage,
        steps: params.steps,
        existingLocators: params.existingLocators,
        existingKeywords: params.existingKeywords,
        existingKeywordSummaries: keywordSummaries,
        existingKeywordNames: Array.from(existingKeywordNames),
        referenceFallback: {
          newKeywordClasses: fallback.newKeywordClasses,
          testGroovyCode: fallback.testGroovyCode,
          environmentPlan: fallback.environmentPlan,
        },
      });

      const raw = await this.llm.completeJson({ systemPrompt, userPrompt });
      if (!raw) return fallback;

      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as Partial<GeneratedTestPlan>;

      if (
        !parsed.testGroovyCode ||
        !Array.isArray(parsed.newKeywordClasses) ||
        !parsed.environmentPlan
      ) {
        return fallback;
      }

      // Post-process: remove any newKeywordClasses that duplicate existing ones
      const filteredKeywordClasses = parsed.newKeywordClasses.filter(
        (newKw) => !existingKeywordNames.has(newKw.className)
      );

      return {
        testName: fallback.testName,
        usedLlm: true,
        reusedLocators: fallback.reusedLocators,
        newKeywordClasses: filteredKeywordClasses,
        testGroovyCode: parsed.testGroovyCode,
        environmentPlan: parsed.environmentPlan,
      };
    } catch {
      return fallback;
    }
  }

  async generateTestCase(params: {
    prompt: string;
    appPackage?: string;
    testName?: string;
  }): Promise<GeneratedTestCase> {
    const fallback = this.buildFallbackTestCase(params);

    if (!this.llm.isConfigured()) {
      return fallback;
    }

    try {
      const systemPrompt = [
        'Eres un redactor de casos de prueba para Appium. Responde ÚNICAMENTE con un JSON válido con las claves:',
        'testName (string, snake_case), objective (string), preconditions (array de strings),',
        'steps (array de strings numeradas, por ejemplo "#1 ...", "#2 ..."), expectedResult (string).',
        'Basado en el prompt del usuario, redacta un caso de prueba claro, preciso y accionable.',
        'No inventes comandos ejecutables si el usuario no los proporcionó; describe pasos funcionales.',
      ].join(' ');

      const userPrompt = JSON.stringify({
        prompt: params.prompt,
        appPackage: params.appPackage,
        reference: fallback,
      });

      const raw = await this.llm.completeJson({ systemPrompt, userPrompt });
      if (!raw) {
        return fallback;
      }

      const cleaned = raw
        .replace(/^```json\s*/i, '')
        .replace(/^```$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned) as Partial<GeneratedTestCase>;

      const testName =
        (typeof parsed.testName === 'string' && parsed.testName.trim()
          ? parsed.testName
          : fallback.testName
        ).replace(/[^A-Za-z0-9_]/g, '_') || fallback.testName;

      const objective =
        typeof parsed.objective === 'string' && parsed.objective.trim()
          ? parsed.objective
          : fallback.objective;

      const preconditions = Array.isArray(parsed.preconditions)
        ? parsed.preconditions.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : fallback.preconditions;

      const steps = Array.isArray(parsed.steps)
        ? parsed.steps.filter((item) => typeof item === 'string' && item.trim().length > 0)
        : fallback.steps;

      const expectedResult =
        typeof parsed.expectedResult === 'string' && parsed.expectedResult.trim()
          ? parsed.expectedResult
          : fallback.expectedResult;

      if (!objective.trim() || steps.length === 0) {
        return fallback;
      }

      return {
        testName,
        usedLlm: true,
        objective,
        preconditions,
        steps,
        expectedResult,
      };
    } catch {
      return fallback;
    }
  }

  private buildFallbackTestCase(params: {
    prompt: string;
    appPackage?: string;
    testName?: string;
  }): GeneratedTestCase {
    const fallbackName =
      (params.testName ?? 'TC_Caso').trim().replace(/[^A-Za-z0-9_]/g, '_') ||
      'TC_Caso';
    const fallbackObjective =
      params.prompt.trim() || 'Caso de prueba funcional sin objetivo detallado.';

    return {
      testName: fallbackName,
      usedLlm: false,
      objective: fallbackObjective,
      preconditions: [
        `App abierta en la pantalla principal (${params.appPackage ?? 'com.grability.rappi'}).`,
        'Dispositivo Android conectado y autorizado.',
      ],
      steps: [
        '#1 Preparar el contexto de la app antes de ejecutar la acción funcional.',
        '#2 Ejecutar la acción descrita en el objetivo con los objetos esperados.',
      ],
      expectedResult:
        'El caso se redactó correctamente; ejecutar los pasos editados contra el dispositivo.',
    };
  }

  private buildFallbackPlan(params: {
    testName: string;
    deviceTarget: DeviceTarget;
    appPackage: string;
    steps: RecordedStep[];
    existingLocators: ObjectLocator[];
    existingKeywords: KeywordClassInfo[];
  }): GeneratedTestPlan {
    const {
      testName,
      deviceTarget,
      appPackage,
      steps,
      existingLocators,
      existingKeywords,
    } = params;

    const reusedLocators: ObjectLocator[] = [];
    const newKeywordClasses: { className: string; groovyCode: string }[] = [];
    const testLines: string[] = [];

    // Check if any existing keyword can cover the steps
    const keywordCoverage = this.calculateKeywordCoverage(
      existingKeywords,
      steps
    );

    const hasCarruselClass = existingKeywords.some(
      (k) => k.className === 'CarruselKeywords'
    );
    let needsCarruselClass = false;

    for (const step of steps) {
      // Check if this step's targetObjectId exists as a locator
      if (step.targetObjectId) {
        const found = existingLocators.find((l) => l.id === step.targetObjectId);
        if (found && !reusedLocators.some((r) => r.id === found.id)) {
          reusedLocators.push(found);
        }
      }

      if (step.action === 'scrollUntilTitle') {
        const titulo = step.titleCondition ?? step.naturalNote ?? 'Elemento';
        // Reuse existing CarruselKeywords if already present, otherwise create only if needed
        if (!hasCarruselClass && !needsCarruselClass) {
          // Check if any existing keyword can handle title scrolling
          const hasExistingCarrusel = existingKeywords.some(
            (k) => k.className === 'CarruselKeywords'
          );
          if (!hasExistingCarrusel) {
            needsCarruselClass = true;
            newKeywordClasses.push({
              className: 'CarruselKeywords',
              groovyCode: [
                'import io.appium.java_client.AppiumBy',
                '',
                'class CarruselKeywords {',
                '    def driver',
                '',
                '    CarruselKeywords(driver) {',
                '        this.driver = driver',
                '    }',
                '',
                '    boolean scrollHastaTitulo(String titulo, int maxIntentos = 8) {',
                '        for (int i = 0; i < maxIntentos; i++) {',
                '            def encontrados = driver.findElements(',
                '                AppiumBy.androidUIAutomator(',
                '                    "new UiSelector().textContains(\\"${titulo}\\")"',
                '                )',
                '            )',
                '            if (encontrados && !encontrados.isEmpty()) {',
                '                return true',
                '            }',
                '            def size = driver.manage().window().getSize()',
                '            int startX = (int) (size.width * 0.8)',
                '            int endX = (int) (size.width * 0.2)',
                '            int y = (int) (size.height * 0.5)',
                '            driver.swipe(startX, y, endX, y, 400)',
                '        }',
                '        return false',
                '    }',
                '}',
                '',
              ].join('\n'),
            });
          }
        }
        testLines.push(`assert carrusel.scrollHastaTitulo("${titulo}")`);
        continue;
      }

      if (step.action === 'aiVerify') {
        const check = step.aiCheck ?? step.naturalNote ?? 'la pantalla es correcta';
        testLines.push(`// Verificación con IA pendiente: ${check}`);
        continue;
      }

      if (step.action === 'tap') {
        const ref =
          step.objectName ?? step.targetObjectId ?? 'elemento_objetivo';
        // Check if we have a reusable keyword for this element
        const kwCovering = keywordCoverage.get(ref);
        if (kwCovering) {
          testLines.push(`// Tap usando keyword existente: ${kwCovering}`);
          testLines.push(`/${kwCovering}()`);
        } else {
          testLines.push(`// Tap reutilizando objeto: ${ref}`);
          testLines.push(`tapElemento("${ref}")`);
        }
        continue;
      }

      testLines.push(
        `// Paso ${step.order}: ${step.action} ${step.naturalNote ?? ''}`.trim()
      );
    }

    const safeTestName = testName.replace(/[^A-Za-z0-9_]/g, '_') || 'TC_Generado';
    const groovyAppPackage = appPackage
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'");
    const testGroovyCode = [
      'import io.appium.java_client.AppiumBy',
      'import io.appium.java_client.android.AndroidDriver',
      'import io.appium.java_client.android.options.UiAutomator2Options',
      'import org.openqa.selenium.By',
      'import java.net.URL',
      '',
      `class ${safeTestName} {`,
      '    def driver',
      '    def carrusel',
      '',
      `    ${safeTestName}(driver) {`,
      '        this.driver = driver',
      '        this.carrusel = new CarruselKeywords(driver)',
      '    }',
      '',
      '    void ejecutar() {',
      ...testLines.map((line) => `        ${line}`),
      '    }',
      '}',
      '',
      '// --- Arranque generado por QA Groovy Studio ---',
      "def __appiumUrl = System.getenv('APPIUM_URL') ?: 'http://127.0.0.1:4723'",
      "def __serial = System.getenv('TARGET_DEVICE_SERIAL')",
      `def __appPackage = '${groovyAppPackage}'`,
      'def __options = new UiAutomator2Options()',
      "__options.setPlatformName('Android')",
      "__options.setAutomationName('UiAutomator2')",
      "__options.setNoReset(true)",
      "__options.setAutoLaunch(false)",
      '__options.setAppPackage(__appPackage)',
      'if (__serial) {',
      '    __options.setDeviceName(__serial)',
      '}',
      'def __driver = new AndroidDriver(new URL(__appiumUrl), __options)',
      'try {',
      '    if (__appPackage) { __driver.activateApp(__appPackage) }',
      `    new ${safeTestName}(__driver).ejecutar()`,
      `    println 'TEST_OK: ${safeTestName}'`,
      '} finally {',
      '    __driver.quit()',
      '}',
      '',
    ].join('\n');

    const environmentPlan: EnvironmentPlan = {
      deviceTarget,
      appPackage,
      resetAppState: true,
      preChecks: [
        `Verificar dispositivo ADB (${deviceTarget}) conectado y autorizado`,
        `Comprobar que el paquete ${appPackage} está instalado`,
        'Mantener pantalla desbloqueada y limpiar estado previo de la app',
      ],
    };

    return {
      testName: safeTestName,
      usedLlm: false,
      reusedLocators,
      newKeywordClasses,
      testGroovyCode,
      environmentPlan,
    };
  }

  /** Calcula qué keywords existentes cubren qué pasos */
  private calculateKeywordCoverage(
    existingKeywords: KeywordClassInfo[],
    steps: RecordedStep[]
  ): Map<string, string> {
    const coverage = new Map<string, string>();

    // Extract method names from existing keywords
    const keywordMethods: Map<string, string> = new Map();
    for (const kw of existingKeywords) {
      // kw.methods is string[] - each method like "def scrollHastaTitulo(String titulo)"
      for (const methodFull of kw.methods) {
        const methodName = methodFull
          .replace(/^(?:def|String|void|boolean|int)\s+/, '')
          .trim()
          .split('(')[0]
          .trim();
        keywordMethods.set(methodName, kw.className);
      }
    }

    // Map step natural notes to potential keywords
    for (const step of steps) {
      if (step.naturalNote) {
        const lowerNote = step.naturalNote.toLowerCase();
        // Check for common patterns
        for (const [method, className] of keywordMethods) {
          const lowerMethod = method.toLowerCase();
          if (
            lowerNote.includes(lowerMethod) ||
            (lowerNote.includes('tap') && lowerMethod === 'tap') ||
            ((lowerNote.includes('deslizar') ||
              lowerNote.includes('scroll')) &&
              (lowerMethod === 'scroll' || lowerMethod === 'swipe'))
          ) {
            coverage.set(step.targetObjectId || `${step.order}`, className);
          }
        }
      }
    }

    return coverage;
  }
}