export type DeviceTarget = 'physical' | 'emulator';

export type LocatorStrategy =
  | 'accessibilityId'
  | 'resourceId'
  | 'text'
  | 'contentDesc'
  | 'xpath';

export interface ObjectLocator {
  id: string;                 // Ej: "btn_menu_principal"
  name: string;               // Nombre legible
  strategy: LocatorStrategy;
  value: string;              // Ej: "com.app:id/btn_menu"
  screen?: string;            // Pantalla o contexto donde se vio
  createdAt: string;
}

export interface RecordedStep {
  order: number;
  action:
    | 'tap'
    | 'swipe'
    | 'scrollDown'
    | 'scrollUntilTitle'
    | 'input'
    | 'wait'
    | 'waitForText'
    | 'assert'
    | 'deeplink'
    | 'aiVerify';
  targetObjectId?: string;    // Referencia a ObjectLocator (sin duplicar)
  targetType?: 'auto' | 'id' | 'name' | 'xpath' | 'coords';
  /** Nombre lógico asignado por el usuario a un objeto sin nombre. */
  objectName?: string;
  rawSelector?: {
    strategy: LocatorStrategy;
    value: string;
  };
  inputValue?: string;
  inputText?: string;
  titleCondition?: string;    // Ej: "Promociones" en "scroll hasta título Promociones"
  expectedText?: string;
  deeplinkUrl?: string;
  /** Verificación en lenguaje natural para que la IA valide la pantalla. */
  aiCheck?: string;
  naturalNote?: string;       // Instrucción o nota en lenguaje natural al grabar
}

export interface KeywordClassInfo {
  className: string;          // Ej: "CarruselKeywords"
  filePath: string;           // Ej: "workspace/keywords/CarruselKeywords.groovy"
  methods: string[];          // Ej: ["scrollHastaTitulo(String titulo)"]
}

export interface EnvironmentPlan {
  deviceTarget: DeviceTarget;
  deviceId?: string;
  appPackage: string;
  resetAppState: boolean;
  preChecks: string[];        // Ej: ["Verificar ADB conectado", "Mantener pantalla encendida"]
}