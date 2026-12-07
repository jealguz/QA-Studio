import { execFile } from 'child_process';
import { promisify } from 'util';
import type { DeviceTarget, EnvironmentPlan } from '../config/types';

const execFileAsync = promisify(execFile);

export interface ConnectedDevice {
  serial: string;
  state: string;
  targetType: DeviceTarget;
}

export class AdbService {
  private adbPath: string;

  constructor(adbPath = process.env.ADB_PATH || 'adb') {
    this.adbPath = adbPath;
  }

  async listDevices(): Promise<ConnectedDevice[]> {
    const { stdout } = await execFileAsync(this.adbPath, ['devices']);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('List of devices attached'));

    return lines.map((line) => {
      const [serial = '', state = 'unknown'] = line.split(/\s+/);
      const isEmulator = serial.startsWith('emulator-');
      return {
        serial,
        state,
        targetType: isEmulator ? 'emulator' : 'physical',
      };
    });
  }

  async prepareEnvironment(plan: EnvironmentPlan): Promise<{
    ready: boolean;
    selectedDevice?: ConnectedDevice;
    logs: string[];
  }> {
    const logs: string[] = [];
    const devices = await this.listDevices();
    const onlineDevices = devices.filter((d) => d.state === 'device');

    if (onlineDevices.length === 0) {
      logs.push('No se detectaron dispositivos ADB en estado "device".');
      return { ready: false, logs };
    }

    const chosen =
      (plan.deviceId
        ? onlineDevices.find((d) => d.serial === plan.deviceId)
        : undefined) ??
      onlineDevices.find((d) => d.targetType === plan.deviceTarget) ??
      onlineDevices[0]!;

    logs.push(
      `Dispositivo seleccionado: ${chosen.serial} (${chosen.targetType})`
    );

    await execFileAsync(this.adbPath, ['-s', chosen.serial, 'shell', 'svc', 'power', 'stayon', 'true']);
    logs.push('Pantalla configurada para mantenerse activa durante la prueba.');

    if (plan.resetAppState && plan.appPackage) {
      await execFileAsync(this.adbPath, [
        '-s',
        chosen.serial,
        'shell',
        'pm',
        'clear',
        plan.appPackage,
      ]);
      logs.push(`Estado de la app limpiado (pm clear ${plan.appPackage}).`);
    }

    return {
      ready: true,
      selectedDevice: chosen,
      logs,
    };
  }
}