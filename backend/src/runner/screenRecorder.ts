import { spawn, execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';

const execFileAsync = promisify(execFile);

export interface VideoPart {
  segment: number;
  /** Ruta relativa a workspaceRoot, p. ej. runs/<stamp>/recording_part1.mp4 */
  file: string;
  /** URL servida por el backend para reproducir esta parte. */
  url: string;
  bytes: number;
}

export interface ScreenRecorderResult {
  /** Ruta absoluta del MP4 final (si se pudo generar). */
  videoPath?: string;
  /** Ruta relativa a workspaceRoot del MP4 final. */
  videoFile?: string;
  /** URL del MP4 final o, en modo multiparte, de la primera parte. */
  videoUrl?: string;
  /** Partes conservadas cuando ffmpeg no está disponible o falla. */
  parts: VideoPart[];
  segmentCount: number;
  ffmpegAvailable: boolean;
  /** Aviso legible si no se pudo unir o guardar la grabación. */
  error?: string;
}

export interface ScreenRecorderOptions {
  adbBin: string;
  devicePrefix: string[];
  runStamp: string;
  runDir: string;
  recordingsDir: string;
  workspaceRoot: string;
  testName: string;
  /** Segundos antes de rotar al siguiente segmento (por defecto 170). */
  segmentSeconds?: number;
  /** Límite de seguridad de screenrecord por segmento (por defecto 180). */
  timeLimitSeconds?: number;
  bitRate?: number;
  onLog?: (message: string) => void;
}

interface PulledSegment {
  segment: number;
  remotePath: string;
  localPath: string;
  bytes: number;
}

async function resolveFfmpeg(): Promise<string | null> {
  const candidates = [process.env.FFMPEG_PATH, 'ffmpeg'].filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  );

  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['-version'], { timeout: 8000 });
      return bin;
    } catch {
      // Siguiente candidato.
    }
  }
  return null;
}

/**
 * Graba la pantalla del dispositivo en segmentos de ~170 s para superar el
 * límite de 180 s de `adb shell screenrecord`. Cada segmento se finaliza con
 * SIGINT y se descarga mientras el test sigue ejecutándose. Al terminar, une
 * los segmentos con ffmpeg (si está disponible) o los conserva como partes.
 */
export class ScreenRecorder {
  private readonly adbBin: string;
  private readonly prefix: string[];
  private readonly runStamp: string;
  private readonly runDir: string;
  private readonly recordingsDir: string;
  private readonly workspaceRoot: string;
  private readonly testName: string;
  private readonly segmentMs: number;
  private readonly timeLimit: number;
  private readonly bitRate: number;
  private readonly onLog: (message: string) => void;
  private readonly remoteBase: string;

  private active: ReturnType<typeof spawn> | null = null;
  private activeRemotePath: string | null = null;
  private segmentStartedAt = 0;
  private segmentIndex = 0;
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickPromise: Promise<void> | null = null;
  private stopPromise: Promise<ScreenRecorderResult> | null = null;
  private startError: string | undefined;
  private segments: PulledSegment[] = [];

  constructor(options: ScreenRecorderOptions) {
    this.adbBin = options.adbBin;
    this.prefix = options.devicePrefix;
    this.runStamp = options.runStamp;
    this.runDir = options.runDir;
    this.recordingsDir = options.recordingsDir;
    this.workspaceRoot = options.workspaceRoot;
    this.testName = options.testName;
    this.segmentMs = (options.segmentSeconds ?? 170) * 1000;
    this.timeLimit = options.timeLimitSeconds ?? 180;
    this.bitRate = options.bitRate ?? 4_000_000;
    this.onLog = options.onLog ?? (() => undefined);
    this.remoteBase = `/sdcard/qa_${options.runStamp.replace(
      /[^A-Za-z0-9_-]/g,
      '_'
    )}`;
  }

  async start(): Promise<void> {
    if (this.running || this.stopPromise) return;
    this.running = true;
    await this.startSegment();
    this.timer = setInterval(() => {
      this.tick();
    }, 5000);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async startSegment(): Promise<void> {
    if (!this.running) return;
    this.segmentIndex += 1;
    const remotePath = `${this.remoteBase}_part${this.segmentIndex}.mp4`;

    try {
      const child = spawn(
        this.adbBin,
        [
          ...this.prefix,
          'shell',
          'screenrecord',
          '--time-limit',
          String(this.timeLimit),
          '--bit-rate',
          String(this.bitRate),
          remotePath,
        ],
        { stdio: ['ignore', 'ignore', 'pipe'] }
      );

      child.on('error', (err) => {
        this.startError = err.message;
      });
      child.stderr?.on('data', (chunk) => {
        const text = String(chunk).trim();
        if (text) {
          this.startError = text.slice(0, 500);
        }
      });

      this.active = child;
      this.activeRemotePath = remotePath;
      this.segmentStartedAt = Date.now();
      this.onLog(`Grabación: segmento ${this.segmentIndex} iniciado.`);
    } catch (err) {
      this.startError = err instanceof Error ? err.message : String(err);
      this.active = null;
      this.activeRemotePath = null;
      this.segmentStartedAt = 0;
    }
  }

  private tick(): void {
    if (!this.running || this.tickPromise) return;
    if (this.segmentStartedAt <= 0) return;
    if (Date.now() - this.segmentStartedAt < this.segmentMs) return;

    this.tickPromise = this.rotate().finally(() => {
      this.tickPromise = null;
    });
  }

  private async rotate(): Promise<void> {
    if (!this.running) return;
    await this.finishActiveSegment();
    if (this.running) {
      await this.startSegment();
    }
  }

  private async stopRemoteRecording(): Promise<void> {
    try {
      await execFileAsync(
        this.adbBin,
        [...this.prefix, 'shell', 'pkill', '-2', 'screenrecord'],
        { timeout: 5000 }
      );
    } catch {
      try {
        await execFileAsync(
          this.adbBin,
          [...this.prefix, 'shell', 'sh', '-c', 'kill -2 $(pidof screenrecord)'],
          { timeout: 5000 }
        );
      } catch {
        // El dispositivo puede no tener pkill/pidof; se intenta cerrar el
        // proceso local y aun así se descarga lo que haya grabado.
      }
    }
  }

  private async pullWithRetries(
    remotePath: string,
    localPath: string
  ): Promise<number> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await execFileAsync(
          this.adbBin,
          [...this.prefix, 'pull', remotePath, localPath],
          { timeout: 60000 }
        );
      } catch {
        // Se reintenta: el MP4 puede no estar finalizado todavía.
      }

      const size = fs.existsSync(localPath) ? fs.statSync(localPath).size : 0;
      if (size > 1024) return size;
      await this.sleep(800);
    }

    return fs.existsSync(localPath) ? fs.statSync(localPath).size : 0;
  }

  private async finishActiveSegment(): Promise<void> {
    const child = this.active;
    const remotePath = this.activeRemotePath;
    const segment = this.segmentIndex;

    this.active = null;
    this.activeRemotePath = null;
    this.segmentStartedAt = 0;

    if (!remotePath || segment < 1) return;

    // SIGINT remoto para que screenrecord finalice el contenedor MP4.
    await this.stopRemoteRecording();
    await this.sleep(1500);

    if (child && child.exitCode === null) {
      try {
        if (process.platform === 'win32' && child.pid) {
          await execFileAsync('taskkill', [
            '/pid',
            String(child.pid),
            '/f',
            '/t',
          ]).catch(() => undefined);
        } else {
          child.kill('SIGINT');
        }
      } catch {
        // ignore
      }
    }

    const localPath = path.join(
      this.runDir,
      `recording_part${segment}.mp4`
    );
    const bytes = await this.pullWithRetries(remotePath, localPath);

    if (bytes > 1024) {
      this.segments.push({ segment, remotePath, localPath, bytes });
      this.onLog(
        `Grabación: segmento ${segment} guardado (${(
          bytes /
          1024 /
          1024
        ).toFixed(1)} MB).`
      );
    } else if (!this.startError) {
      this.startError = `El segmento ${segment} quedó vacío.`;
    }
  }

  async cleanupRemote(): Promise<void> {
    // Limpia todos los segmentos temporales del dispositivo.
    try {
      await execFileAsync(
        this.adbBin,
        [...this.prefix, 'shell', 'rm', '-f', `${this.remoteBase}_part*.mp4`],
        { timeout: 10000 }
      );
    } catch {
      // Nunca bloquea la respuesta.
    }
  }

  async stop(): Promise<ScreenRecorderResult> {
    if (!this.stopPromise) {
      this.stopPromise = this.doStop();
    }
    return this.stopPromise;
  }

  private async doStop(): Promise<ScreenRecorderResult> {
    this.running = false;

    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    // Espera una rotación en curso para no dejar dos screenrecord activos.
    const pending = this.tickPromise;
    if (pending) {
      await pending;
    }

    try {
      await this.finishActiveSegment();
    } catch (err) {
      this.startError =
        this.startError ??
        (err instanceof Error ? err.message : String(err));
    }

    await this.cleanupRemote();
    return this.mergeSegments();
  }

  private relative(filePath: string): string {
    return path.relative(this.workspaceRoot, filePath);
  }

  private safeTestName(): string {
    return (
      this.testName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'test'
    );
  }

  private fallbackParts(result: ScreenRecorderResult): ScreenRecorderResult {
    result.parts = this.segments.map((segment) => ({
      segment: segment.segment,
      file: this.relative(segment.localPath),
      url: `/api/runs/${this.runStamp}/video/recording_part${segment.segment}.mp4`,
      bytes: segment.bytes,
    }));

    const first = this.segments[0];
    if (first) {
      result.videoPath = first.localPath;
      result.videoFile = this.relative(first.localPath);
      result.videoUrl = result.parts[0].url;
    }
    return result;
  }

  private async mergeSegments(): Promise<ScreenRecorderResult> {
    const result: ScreenRecorderResult = {
      parts: [],
      segmentCount: this.segments.length,
      ffmpegAvailable: false,
    };

    if (this.segments.length === 0) {
      result.error =
        this.startError ??
        'La grabación de pantalla no generó ningún archivo (screenrecord no está disponible o falló).';
      return result;
    }

    const fixedName = `${this.safeTestName()}_${this.runStamp}.mp4`;
    const fixedPath = path.join(this.recordingsDir, fixedName);
    const mainPath = path.join(this.runDir, 'recording.mp4');

    try {
      fs.mkdirSync(this.recordingsDir, { recursive: true });
      fs.mkdirSync(this.runDir, { recursive: true });
    } catch (err) {
      result.error = `No se pudo preparar la carpeta de grabaciones: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }

    if (this.segments.length === 1) {
      const only = this.segments[0];
      let mainSaved = false;
      try {
        fs.copyFileSync(only.localPath, mainPath);
        mainSaved = true;
      } catch {
        // Se intenta guardar al menos en la carpeta fija.
      }

      try {
        fs.copyFileSync(only.localPath, fixedPath);
        result.videoPath = fixedPath;
        result.videoFile = this.relative(fixedPath);
      } catch (err) {
        if (mainSaved) {
          result.videoPath = mainPath;
          result.videoFile = this.relative(mainPath);
        } else {
          result.error =
            result.error ??
            `No se pudo copiar el MP4 final: ${
              err instanceof Error ? err.message : String(err)
            }`;
        }
      }

      if (result.videoPath) {
        result.videoUrl = `/api/runs/${this.runStamp}/video`;
        return result;
      }

      return this.fallbackParts(result);
    }

    const ffmpeg = await resolveFfmpeg();
    result.ffmpegAvailable = Boolean(ffmpeg);

    if (ffmpeg) {
      const listPath = path.join(this.runDir, 'concat_list.txt');
      const list = this.segments
        .map((segment) => {
          const normalized = segment.localPath
            .replace(/\\/g, '/')
            .replace(/'/g, "'\\''");
          return `file '${normalized}'`;
        })
        .join('\n');

      try {
        fs.writeFileSync(listPath, list, 'utf-8');

        try {
          await execFileAsync(
            ffmpeg,
            [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              listPath,
              '-c',
              'copy',
              '-movflags',
              '+faststart',
              mainPath,
            ],
            { timeout: 180000 }
          );
        } catch {
          // Algunos segmentos requieren recodificación para unirse.
          await execFileAsync(
            ffmpeg,
            [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              listPath,
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-pix_fmt',
              'yuv420p',
              '-movflags',
              '+faststart',
              mainPath,
            ],
            { timeout: 420000 }
          );
        }

        const finalSize = fs.existsSync(mainPath)
          ? fs.statSync(mainPath).size
          : 0;

        if (finalSize > 1024) {
          result.videoPath = mainPath;
          result.videoFile = this.relative(mainPath);
          try {
            fs.copyFileSync(mainPath, fixedPath);
            result.videoPath = fixedPath;
            result.videoFile = this.relative(fixedPath);
          } catch {
            // El MP4 ya es reproducible desde runs/<stamp>/recording.mp4.
          }
          result.videoUrl = `/api/runs/${this.runStamp}/video`;
          // El MP4 final ya contiene todo: se pueden borrar los segmentos.
          for (const segment of this.segments) {
            try {
              fs.rmSync(segment.localPath, { force: true });
            } catch {
              // ignore
            }
          }
          return result;
        }

        result.error =
          'ffmpeg no produjo un MP4 válido; se conservan los segmentos de la grabación.';
      } catch (err) {
        result.error = `No se pudo unir la grabación con ffmpeg: ${
          err instanceof Error ? err.message : String(err)
        }. Se conservan los segmentos.`;
      }
    } else {
      result.error =
        'ffmpeg no está disponible; la grabación se conserva dividida en segmentos.';
    }

    return this.fallbackParts(result);
  }
}
