import { spawn } from 'child_process';

export interface AppiumStatus {
  reachable: boolean;
  serverUrl: string;
  activeSessionId?: string;
}

export interface StartAppiumResult {
  started: boolean;
  alreadyRunning: boolean;
  serverUrl: string;
  error?: string;
}

export class AppiumService {
  private serverUrl: string;

  constructor(serverUrl = process.env.APPIUM_URL || 'http://127.0.0.1:4723') {
    this.serverUrl = serverUrl.replace(/\/+$/, '');
  }

  async getStatus(): Promise<AppiumStatus> {
    try {
      const statusRes = await fetch(`${this.serverUrl}/status`);
      if (!statusRes.ok) {
        return { reachable: false, serverUrl: this.serverUrl };
      }

      let activeSessionId: string | undefined;
      try {
        const sessionsRes = await fetch(`${this.serverUrl}/sessions`);
        if (sessionsRes.ok) {
          const data = (await sessionsRes.json()) as {
            value?: { id?: string; sessionId?: string }[];
          };
          const first = data.value?.[0];
          activeSessionId = first?.id ?? first?.sessionId;
        }
      } catch {
        // Ignorar si el endpoint /sessions no expone sesiones en ese estado
      }

      return {
        reachable: true,
        serverUrl: this.serverUrl,
        ...(activeSessionId ? { activeSessionId } : {}),
      };
    } catch {
      return { reachable: false, serverUrl: this.serverUrl };
    }
  }

  async startAppium(): Promise<StartAppiumResult> {
    const status = await this.getStatus();
    if (status.reachable) {
      return { started: false, alreadyRunning: true, serverUrl: status.serverUrl };
    }

    let startUrl = 'http://127.0.0.1:4723';
    const configuredUrl = (process.env.APPIUM_URL || '').trim();
    if (configuredUrl) {
      try {
        const parsedConfigured = new URL(configuredUrl);
        if (
          parsedConfigured.hostname === '127.0.0.1' ||
          parsedConfigured.hostname === 'localhost'
        ) {
          startUrl = configuredUrl;
        }
      } catch {
        // Mantener el valor por defecto si la URL configurada no es válida.
      }
    }

    const parsedStartUrl = new URL(startUrl);
    const host = parsedStartUrl.hostname || '127.0.0.1';
    const port = parsedStartUrl.port ? Number(parsedStartUrl.port) : 4723;
    const args = ['--address', host, '--port', String(port)];
    const isWindows = process.platform === 'win32';

    const child = spawn(
      isWindows ? 'npx.cmd' : 'appium',
      isWindows ? ['appium', ...args] : args,
      {
        detached: true,
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
      }
    );
    child.unref();

    const timeoutMs = 20_000;
    const startedAt = Date.now();

    return new Promise<StartAppiumResult>((resolve) => {
      const timer = setTimeout(() => {
        clearTimeout(timer);
        try {
          child.kill();
        } catch {
          // Ignorar errores al limpiar el proceso en timeout.
        }
        resolve({
          started: false,
          alreadyRunning: false,
          serverUrl: startUrl,
          error: `Appium no respondió en ${startUrl} después de ${timeoutMs} ms`,
        });
      }, timeoutMs);

      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({
          started: false,
          alreadyRunning: false,
          serverUrl: startUrl,
          error: `No se pudo iniciar el proceso de Appium: ${error.message}`,
        });
      });

      const check = async () => {
        const current = await this.getStatus();
        if (current.reachable) {
          clearTimeout(timer);
          resolve({
            started: true,
            alreadyRunning: false,
            serverUrl: current.serverUrl,
          });
          return;
        }

        if (Date.now() - startedAt >= timeoutMs) {
          clearTimeout(timer);
          try {
            child.kill();
          } catch {
            // Ignorar errores al limpiar el proceso en timeout.
          }
          resolve({
            started: false,
            alreadyRunning: false,
            serverUrl: startUrl,
            error: `Appium no respondió en ${startUrl} después de ${timeoutMs} ms`,
          });
          return;
        }

        await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
        setTimeout(check, 500);
      };

      void check();
    });
  }

  async captureSnapshot(sessionId: string): Promise<{
    screenshotBase64?: string;
    pageSourceXml?: string;
  }> {
    const [shotRes, sourceRes] = await Promise.allSettled([
      fetch(`${this.serverUrl}/session/${sessionId}/screenshot`),
      fetch(`${this.serverUrl}/session/${sessionId}/source`),
    ]);

    let screenshotBase64: string | undefined;
    let pageSourceXml: string | undefined;

    if (shotRes.status === 'fulfilled' && shotRes.value.ok) {
      const shotJson = (await shotRes.value.json()) as { value?: string };
      screenshotBase64 = shotJson.value;
    }

    if (sourceRes.status === 'fulfilled' && sourceRes.value.ok) {
      const sourceJson = (await sourceRes.value.json()) as { value?: string };
      pageSourceXml = sourceJson.value;
    }

    return {
      ...(screenshotBase64 ? { screenshotBase64 } : {}),
      ...(pageSourceXml ? { pageSourceXml } : {}),
    };
  }
}