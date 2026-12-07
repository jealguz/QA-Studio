import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { RepoService } from '../repository/repoService';
import type { PendingUpdate } from '../repository/repoService';

export interface SavedTestInfo {
  testName: string;
  filePath: string;
  updatedAt: string;
}

export type TestRunErrorType =
  | 'none'
  | 'preflight'
  | 'not-found'
  | 'spawn'
  | 'timeout'
  | 'exit';

export interface TestRunResult {
  ok: boolean;
  testName: string;
  stdout: string;
  stderr: string;
  /** Technical summary shown in the UI/history. Never empty. */
  message: string;
  exitCode: number | null;
  signal: string | null;
  command: string;
  args: string[];
  durationMs: number;
  errorType: TestRunErrorType;
  classpath: string[];
  appiumUrl?: string;
  /** Controlled self-healing: selector fallback suggestions after a failure. */
  selfHealing?: {
    detected: boolean;
    suggestions: PendingUpdate[];
  };
}

interface ProcessFailure extends Error {
  code?: string | number;
  signal?: NodeJS.Signals | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
}

interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
}

interface GroovyCommand {
  bin: string;
  found: boolean;
  source: string;
  useShell: boolean;
}

const RUN_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 10 * 1024 * 1024;

export class TestRunnerService {
  private workspaceRoot: string;
  private testsDir: string;
  private keywordsDir: string;
  private libDir: string;
  private configuredGroovyBin: string;
  private repoService?: RepoService;

  constructor(
    workspaceRoot: string,
    groovyBin = process.env.GROOVY_BIN || '',
    repoService?: RepoService
  ) {
    this.workspaceRoot = workspaceRoot;
    this.testsDir = path.join(workspaceRoot, 'tests');
    this.keywordsDir = path.join(workspaceRoot, 'keywords');
    this.libDir = path.join(workspaceRoot, 'lib');
    this.configuredGroovyBin = groovyBin.trim();
    this.repoService = repoService;
    this.ensureDir();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.testsDir)) {
      fs.mkdirSync(this.testsDir, { recursive: true });
    }
  }

  saveTestFile(testName: string, groovyCode: string): SavedTestInfo {
    const safeName = testName.replace(/[^A-Za-z0-9_]/g, '_') || 'TC_Generado';
    const fullPath = path.join(this.testsDir, `${safeName}.groovy`);
    fs.writeFileSync(fullPath, groovyCode, 'utf-8');

    return {
      testName: safeName,
      filePath: path.join('workspace', 'tests', `${safeName}.groovy`),
      updatedAt: new Date().toISOString(),
    };
  }

  listTests(): string[] {
    return fs
      .readdirSync(this.testsDir)
      .filter((f) => f.endsWith('.groovy'))
      .map((f) => f.replace(/\.groovy$/, ''));
  }

  hasTestFile(testName: string): boolean {
    return fs.existsSync(this.testPath(testName));
  }

  requiresAppium(testName: string): boolean {
    const scriptPath = this.testPath(testName);
    if (!fs.existsSync(scriptPath)) return false;
    try {
      return /io\.appium|AndroidDriver|AppiumBy|UiAutomator2Options/.test(
        fs.readFileSync(scriptPath, 'utf-8')
      );
    } catch {
      return false;
    }
  }

  private static readonly SELF_HEALING_STRATEGIES = [
    'accessibilityId',
    'text',
    'contentDesc',
    'xpath',
  ];

  private selectorFailureLikely(text: string): boolean {
    return /NoSuchElementException|MobileElementNotFoundException|ElementNotFound|element.*not found|no element found|Could not find|unable to find/i.test(
      text
    );
  }

  private extractObjectRefs(content: string): string[] {
    const refs = new Set<string>();
    const patterns = [
      /tapElemento\(\s*["']([^"']+)["']/,
      /scrollHastaTitulo\(\s*["']([^"']+)["']/,
      /inputTexto\(\s*["']([^"']+)["']/,
      /esperarTexto\(\s*["']([^"']+)["']/,
      /swipeHasta\(\s*["']([^"']+)["']/,
    ];

    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) {
        const ref = match[1]?.trim();
        if (ref) {
          refs.add(ref);
        }
      }
    }

    return Array.from(refs);
  }

  private async buildSelfHealingSuggestions(
    testName: string,
    content: string,
    errorText: string
  ): Promise<PendingUpdate[]> {
    const suggestions: PendingUpdate[] = [];
    if (!this.repoService) {
      return suggestions;
    }
    if (!this.selectorFailureLikely(errorText)) {
      return suggestions;
    }

    const locators = this.repoService.getAllLocators();
    const refs = this.extractObjectRefs(content);
    const seenRefs = new Set<string>();

    for (const ref of refs) {
      const key = ref.trim().toLowerCase();
      if (seenRefs.has(key)) {
        continue;
      }
      seenRefs.add(key);

      const candidates = locators.filter(
        (locator) =>
          (locator.id ?? '').toLowerCase() === key ||
          (locator.name ?? '').toLowerCase() === key ||
          (locator.value ?? '').toLowerCase().includes(key)
      );

      if (candidates.length === 0) {
        continue;
      }

      const primary = candidates[0];
      const alternatives = candidates
        .filter((locator) => locator.id !== primary.id)
        .sort(
          (a, b) =>
            TestRunnerService.SELF_HEALING_STRATEGIES.indexOf(a.strategy) -
            TestRunnerService.SELF_HEALING_STRATEGIES.indexOf(b.strategy)
        )
        .slice(0, 3);

      if (alternatives.length === 0) {
        continue;
      }

      suggestions.push(
        await this.repoService.createPendingUpdate({
          testName,
          locatorId: primary.id,
          objectName: primary.name,
          failingStrategy: primary.strategy,
          failingValue: primary.value,
          suggestedStrategy: alternatives[0].strategy,
          suggestedValue: alternatives[0].value,
          reason: `Fallo de selector detectado en la ejecución: ${errorText.slice(0, 300)}`,
        })
      );
    }

    return suggestions;
  }

  getRuntimeInfo(): {
    groovy: GroovyCommand;
    classpath: string[];
  } {
    return {
      groovy: this.resolveGroovyCommand(),
      classpath: this.buildClasspath(),
    };
  }

  async runTest(
    testName: string,
    deviceSerial?: string
  ): Promise<TestRunResult> {
    const startedAt = Date.now();
    const safeName = this.safeName(testName);
    const scriptPath = this.testPath(testName);
    const runtime = this.resolveGroovyCommand();
    const classpath = this.buildClasspath();

    const base: TestRunResult = {
      ok: false,
      testName: safeName,
      stdout: '',
      stderr: '',
      message: '',
      exitCode: null,
      signal: null,
      command: runtime.bin,
      args: [],
      durationMs: 0,
      errorType: 'none',
      classpath,
      selfHealing: { detected: false, suggestions: [] },
    };

    if (!fs.existsSync(scriptPath)) {
      return {
        ...base,
        errorType: 'preflight',
        message: `No existe el archivo de prueba: ${scriptPath}`,
        stderr: `No existe el archivo de prueba: ${scriptPath}`,
        durationMs: Date.now() - startedAt,
      };
    }

    let content = '';
    try {
      content = fs.readFileSync(scriptPath, 'utf-8');
    } catch (error) {
      const message = `No se pudo leer el archivo de prueba ${scriptPath}: ${
        error instanceof Error ? error.message : String(error)
      }`;
      return {
        ...base,
        errorType: 'preflight',
        message,
        stderr: message,
        durationMs: Date.now() - startedAt,
      };
    }

    const needsAppium =
      /io\.appium|AndroidDriver|AppiumBy|UiAutomator2Options/.test(content);
    const jarEntries = classpath.filter((entry) =>
      entry.toLowerCase().endsWith('.jar')
    );
    const hasClasspathWildcard = classpath.some((entry) => entry.includes('*'));
    const hasEnvClasspath = Boolean(
      (process.env.GROOVY_CLASSPATH || '').trim()
    );

    if (!runtime.found) {
      const message = this.groovyNotFoundMessage(runtime);
      return {
        ...base,
        errorType: 'not-found',
        message,
        stderr: message,
        durationMs: Date.now() - startedAt,
      };
    }

    if (
      needsAppium &&
      jarEntries.length === 0 &&
      !hasClasspathWildcard &&
      !hasEnvClasspath
    ) {
      const message =
        `El test usa Appium pero no se encontraron librerías de Appium/Selenium en el classpath. ` +
        `Coloca los .jar de Appium Java Client y Selenium en ${this.libDir} ` +
        `o define GROOVY_CLASSPATH con la carpeta de librerías.`;
      return {
        ...base,
        errorType: 'preflight',
        message,
        stderr: message,
        durationMs: Date.now() - startedAt,
      };
    }

    const escapedName = this.escapeRegExp(safeName);
    const hasBootstrap =
      /new\s+(?:AndroidDriver|AppiumDriver|RemoteWebDriver)\b/.test(content) ||
      /System\.getenv\(\s*['"]APPIUM_URL/.test(content) ||
      new RegExp(`new\\s+${escapedName}\\s*\\(`).test(content) ||
      /\.ejecutar\s*\(/.test(content);

    if (!hasBootstrap) {
      const message =
        `El archivo ${path.basename(scriptPath)} solo define la clase ${safeName} y no la ejecuta. ` +
        `Vuelve a "Formular" y guarda el test para generar el arranque de Appium, ` +
        `o agrega manualmente la creación del driver y la llamada a ejecutar().`;
      return {
        ...base,
        errorType: 'preflight',
        message,
        stderr: message,
        durationMs: Date.now() - startedAt,
      };
    }

    const args: string[] = [];
    if (classpath.length > 0) {
      args.push('-cp', classpath.join(path.delimiter));
    }
    args.push(scriptPath);

    const env = {
      ...process.env,
      ...(deviceSerial ? { TARGET_DEVICE_SERIAL: deviceSerial } : {}),
    };

    try {
      const result = await this.execute(runtime.bin, args, {
        cwd: this.workspaceRoot,
        env,
        timeoutMs: RUN_TIMEOUT_MS,
        shell: runtime.useShell,
      });

      const stdout = result.stdout;
      const stderr = result.stderr;

      const failed = result.timedOut || result.exitCode !== 0;
      const errorText = (result.stderr || result.stdout || '').trim();
      const selfHealing: PendingUpdate[] = failed
        ? await this.buildSelfHealingSuggestions(safeName, content, errorText)
        : [];
      const selfHealingInfo = {
        detected: selfHealing.length > 0,
        suggestions: selfHealing,
      };
      base.selfHealing = selfHealingInfo;

      if (result.timedOut) {
        const message =
          `El test excedió el tiempo máximo de ${RUN_TIMEOUT_MS} ms y fue detenido. ` +
          (stderr.trim() || stdout.trim() || 'Sin salida antes del timeout.') +
          (selfHealing.length > 0
            ? ` Auto-healing: se detectó fallo de selector; se guardó actualización pendiente de aprobación (${selfHealing
              .map((s) => `${s.suggestedStrategy ?? ''}=${s.suggestedValue ?? ''}`)
              .join(' | ')}).`
            : '');
        return {
          ...base,
          stdout,
          stderr: message,
          message,
          exitCode: result.exitCode,
          signal: result.signal,
          args,
          durationMs: Date.now() - startedAt,
          errorType: 'timeout',
        };
      }

      if (result.exitCode !== 0) {
        const output = (stderr || stdout).trim();
        const message =
          `Groovy terminó con código ${result.exitCode ?? 'N/A'}` +
          `${result.signal ? ` (señal ${result.signal})` : ''}: ` +
          `${output || 'sin salida del proceso.'}` +
          (selfHealing.length > 0
            ? ` Auto-healing: se detectó fallo de selector; se guardó actualización pendiente de aprobación (${selfHealing
              .map((s) => `${s.suggestedStrategy ?? ''}=${s.suggestedValue ?? ''}`)
              .join(' | ')}).`
            : '');
        return {
          ...base,
          stdout,
          stderr: message,
          message,
          exitCode: result.exitCode,
          signal: result.signal,
          args,
          durationMs: Date.now() - startedAt,
          errorType: 'exit',
        };
      }

      const output = (stdout || stderr).trim();
      const message = output
        ? `Ejecucion completada (código 0). Salida: ${output.slice(0, 800)}`
        : 'Ejecucion completada (código 0), sin salida del proceso.';

      return {
        ...base,
        ok: true,
        stdout,
        stderr,
        message,
        exitCode: result.exitCode,
        signal: result.signal,
        args,
        durationMs: Date.now() - startedAt,
        errorType: 'none',
      };
    } catch (error) {
      const failure = error as ProcessFailure;
      const stdout = this.toText(failure.stdout);
      const stderr = this.toText(failure.stderr);
      const rawMessage =
        failure.message || (error instanceof Error ? error.message : String(error));
      const exitCode =
        typeof failure.code === 'number' ? failure.code : null;
      const signal =
        typeof failure.signal === 'string' ? failure.signal : null;
      const notFound =
        failure.code === 'ENOENT' ||
        /ENOENT|not recognized|no se reconoce|no se encontró|no such file/i.test(
          rawMessage
        );

      let message: string;
      let errorType: TestRunErrorType;

      if (notFound) {
        errorType = 'not-found';
        message = `No se encontró el ejecutable de Groovy (${runtime.bin}). ${this.groovyHint()}`;
      } else if (failure.timedOut) {
        errorType = 'timeout';
        message =
          `El test excedió el tiempo máximo de ${RUN_TIMEOUT_MS} ms y fue detenido. ` +
          (stderr.trim() || stdout.trim() || rawMessage);
      } else {
        errorType = 'spawn';
        const output = (stderr || stdout || rawMessage).trim();
        message = `No se pudo ejecutar Groovy con ${runtime.bin}: ${
          output || 'error desconocido del proceso hijo.'
        }`;
      }

      if (
        needsAppium &&
        /unable to resolve class|ClassNotFound|NoClassDefFound|Could not find.*appium|No such property.*(?:AndroidDriver|AppiumBy)/i.test(
          message
        )
      ) {
        message +=
          ` Revisa el classpath de Appium/Selenium (${this.libDir} o GROOVY_CLASSPATH).`;
      }

      return {
        ...base,
        stdout,
        stderr: message,
        message,
        exitCode,
        signal,
        args,
        durationMs: Date.now() - startedAt,
        errorType,
      };
    }
  }

  private testPath(testName: string): string {
    return path.join(this.testsDir, `${this.safeName(testName)}.groovy`);
  }

  private safeName(testName: string): string {
    return testName.replace(/[^A-Za-z0-9_]/g, '_') || 'TC_Generado';
  }

  private toText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (Buffer.isBuffer(value)) return value.toString('utf-8');
    return value ? String(value) : '';
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private resolveGroovyCommand(): GroovyCommand {
    const explicit = (
      this.configuredGroovyBin ||
      process.env.GROOVY_BIN ||
      ''
    ).trim();

    if (explicit) {
      const resolved = this.resolveExplicitExecutable(explicit);
      return {
        bin: resolved.bin,
        found: resolved.found,
        source: 'GROOVY_BIN',
        useShell: this.needsShell(resolved.bin),
      };
    }

    const home = (process.env.GROOVY_HOME || '').trim();
    if (home) {
      const names =
        process.platform === 'win32'
          ? ['groovy.bat', 'groovy.exe']
          : ['groovy'];
      for (const name of names) {
        const candidate = path.join(home, 'bin', name);
        if (fs.existsSync(candidate)) {
          return {
            bin: candidate,
            found: true,
            source: 'GROOVY_HOME',
            useShell: this.needsShell(candidate),
          };
        }
      }
    }

    const names =
      process.platform === 'win32'
        ? ['groovy.bat', 'groovy.cmd', 'groovy.exe', 'groovy']
        : ['groovy'];
    const found = this.findOnPath(names);
    if (found) {
      return {
        bin: found,
        found: true,
        source: 'PATH',
        useShell: this.needsShell(found),
      };
    }

    return {
      bin: 'groovy',
      found: false,
      source: 'PATH',
      useShell: process.platform === 'win32',
    };
  }

  private resolveExplicitExecutable(value: string): {
    bin: string;
    found: boolean;
  } {
    if (fs.existsSync(value)) {
      return { bin: path.resolve(value), found: true };
    }

    if (!value.includes('/') && !value.includes('\\')) {
      const names =
        process.platform === 'win32'
          ? [value, `${value}.bat`, `${value}.cmd`, `${value}.exe`]
          : [value];
      const found = this.findOnPath(names);
      if (found) return { bin: found, found: true };
    }

    const absolute = path.resolve(value);
    if (fs.existsSync(absolute)) {
      return { bin: absolute, found: true };
    }

    return { bin: value, found: false };
  }

  private findOnPath(names: string[]): string | null {
    const dirs = (process.env.PATH || '')
      .split(path.delimiter)
      .map((dir) => dir.trim())
      .filter(Boolean);

    for (const dir of dirs) {
      for (const name of names) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }

    return null;
  }

  private needsShell(bin: string): boolean {
    if (process.platform !== 'win32') return false;
    return /\.(bat|cmd)$/i.test(bin) || !fs.existsSync(bin);
  }

  private buildClasspath(): string[] {
    const entries: string[] = [];
    const envClasspath = (process.env.GROOVY_CLASSPATH || '').trim();

    if (envClasspath) {
      entries.push(
        ...envClasspath
          .split(path.delimiter)
          .map((entry) => entry.trim())
          .filter(Boolean)
      );
    }

    try {
      if (fs.existsSync(this.libDir)) {
        for (const file of fs.readdirSync(this.libDir)) {
          if (file.toLowerCase().endsWith('.jar')) {
            entries.push(path.join(this.libDir, file));
          }
        }
      }
    } catch {
      // Ignore unreadable lib folders; the run will surface the real error.
    }

    // Let the Groovy compiler resolve the keyword classes that live next to
    // the tests (workspace/keywords).
    if (fs.existsSync(this.keywordsDir)) {
      entries.push(this.keywordsDir);
    }

    return Array.from(new Set(entries));
  }

  private groovyNotFoundMessage(runtime: GroovyCommand): string {
    return (
      `No se encontró el ejecutable de Groovy (${runtime.bin}). ` +
      this.groovyHint()
    );
  }

  private groovyHint(): string {
    return (
      'Instala Groovy y agrega %GROOVY_HOME%\\bin al PATH, o define ' +
      'GROOVY_BIN con la ruta completa a groovy.bat (Windows) / groovy.'
    );
  }

  private quoteShellArg(value: string): string {
    return `"${value.replace(/"/g, '\\"')}"`;
  }

  private execute(
    bin: string,
    args: string[],
    options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      timeoutMs: number;
      shell: boolean;
    }
  ): Promise<ProcessResult> {
    return new Promise((resolve, reject) => {
      let file = bin;
      let execArgs = args;
      let windowsVerbatimArguments = false;

      if (options.shell) {
        const commandLine = [bin, ...args]
          .map((value) => this.quoteShellArg(value))
          .join(' ');

        if (process.platform === 'win32') {
          file = process.env.ComSpec || 'cmd.exe';
          execArgs = ['/d', '/s', '/c', `"${commandLine}"`];
          windowsVerbatimArguments = true;
        } else {
          file = 'sh';
          execArgs = ['-c', commandLine];
        }
      }

      const child = spawn(file, execArgs, {
        cwd: options.cwd,
        env: options.env,
        windowsHide: true,
        windowsVerbatimArguments,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const append = (current: string, chunk: unknown): string => {
        const next = current + this.toText(chunk);
        return next.length > MAX_BUFFER ? next.slice(-MAX_BUFFER) : next;
      };

      child.stdout?.on('data', (chunk) => {
        stdout = append(stdout, chunk);
      });
      child.stderr?.on('data', (chunk) => {
        stderr = append(stderr, chunk);
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, options.timeoutMs);

      child.on('error', (error) => {
        clearTimeout(timer);
        const failure = Object.assign(error, {
          stdout,
          stderr,
          timedOut,
        }) as ProcessFailure;
        reject(failure);
      });

      child.on('close', (code, signal) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          exitCode: typeof code === 'number' ? code : null,
          signal: signal ?? null,
          timedOut,
        });
      });
    });
  }
}
