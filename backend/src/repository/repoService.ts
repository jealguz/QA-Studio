import fs from 'fs';
import path from 'path';
import { ObjectLocator, LocatorStrategy } from '../config/types';

export interface RecordedStepDB {
  order: number;
  action: string;
  targetObjectId?: string;
  targetType?: 'auto' | 'id' | 'name' | 'xpath' | 'coords';
  objectName?: string;
  titleCondition?: string;
  expectedText?: string;
  inputText?: string;
  deeplinkUrl?: string;
  aiCheck?: string;
  naturalNote?: string;
  productScope?: 'generic' | 'specific';
  productName?: string;
  scrollMaxAttempts?: number;
}

export interface TestDB {
  id: string;
  name: string;
  createdAt: string;
  steps: RecordedStepDB[];
}

export interface TestCaseDB {
  id: string;
  name: string;
  objective: string;
  preconditions: string[];
  steps: string[];
  expectedResult: string;
  appPackage?: string;
  deviceTarget?: string;
  createdAt: string;
}

export interface PendingUpdate {
  id: string;
  testName: string;
  stepOrder?: number;
  locatorId?: string;
  objectName?: string;
  failingStrategy?: string;
  failingValue?: string;
  suggestedStrategy?: string;
  suggestedValue?: string;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface KeywordDB {
  className: string;
  filePath: string;
}

export interface ExecutionVideoPartDB {
  segment: number;
  file: string;
  url: string;
  bytes: number;
}

export interface ExecutionDB {
  testName: string;
  executedAt: string;
  ok: boolean;
  deviceSerial?: string;
  summary: string;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  steps?: ExecutionStepResult[];
  videoUrl?: string;
  videoFile?: string;
  videoError?: string;
  videoParts?: ExecutionVideoPartDB[];
}

export interface ExecutionStepResult {
  order: number;
  action: string;
  status: 'passed' | 'failed';
  error?: string;
  timestamp?: number; // segundos desde el inicio de la corrida
}

export interface KitDB {
  locators: ObjectLocator[];
  tests: TestDB[];
  cases: TestCaseDB[];
  pendingUpdates: PendingUpdate[];
  keywords: KeywordDB[];
  executions: ExecutionDB[];
}

function emptyKit(): KitDB {
  return {
    locators: [],
    tests: [],
    cases: [],
    pendingUpdates: [],
    keywords: [],
    executions: [],
  };
}

export class RepoService {
  private kitPath: string;
  private legacyPath: string;
  private keywordsDir: string;

  constructor(workspaceRoot: string) {
    const objectsDir = path.join(workspaceRoot, 'objects');
    this.kitPath = path.join(objectsDir, 'kit.json');
    this.legacyPath = path.join(objectsDir, 'locators.json');
    this.keywordsDir = path.join(workspaceRoot, 'keywords');
    this.ensureFile();
  }

  private ensureFile(): void {
    const dir = path.dirname(this.kitPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(this.kitPath)) return;

    // Migrate legacy locators.json if present so we do not lose recorded data.
    const kit = emptyKit();
    if (fs.existsSync(this.legacyPath)) {
      try {
        const raw = fs.readFileSync(this.legacyPath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          kit.locators = parsed as ObjectLocator[];
        }
      } catch {
        // Ignore malformed legacy file; start clean.
      }
    }
    this.writeKit(kit);
  }

  private readKit(): KitDB {
    try {
      const raw = fs.readFileSync(this.kitPath, 'utf-8');
      const data = JSON.parse(raw) as Partial<KitDB>;
      return {
        locators: Array.isArray(data.locators) ? data.locators : [],
        tests: Array.isArray(data.tests) ? data.tests : [],
        cases: Array.isArray(data.cases) ? data.cases : [],
        pendingUpdates: Array.isArray(data.pendingUpdates)
          ? data.pendingUpdates
          : [],
        keywords: Array.isArray(data.keywords) ? data.keywords : [],
        executions: Array.isArray(data.executions) ? data.executions : [],
      };
    } catch {
      return emptyKit();
    }
  }

  private writeKit(kit: KitDB): void {
    fs.writeFileSync(this.kitPath, JSON.stringify(kit, null, 2), 'utf-8');
  }

  // ---- Locators ----

  getAllLocators(): ObjectLocator[] {
    return this.readKit().locators;
  }

  findDuplicate(strategy: string, value: string): ObjectLocator | undefined {
    return this.getAllLocators().find(
      (item) => item.strategy === strategy && item.value === value
    );
  }

  saveOrReuseLocator(
    input: Omit<ObjectLocator, 'id' | 'createdAt'>
  ): { locator: ObjectLocator; reused: boolean } {
    const kit = this.readKit();
    const existing = kit.locators.find(
      (item) => item.strategy === input.strategy && item.value === input.value
    );
    if (existing) {
      // Allow the recorder to (re)name an existing object. The technical
      // selector stays the same, only the human/AI-facing name changes.
      if (input.name && existing.name !== input.name) {
        existing.name = input.name;
        this.writeKit(kit);
      }
      return { locator: existing, reused: true };
    }

    const slug = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    const newLocator: ObjectLocator = {
      ...input,
      id: `${slug || 'obj'}_${kit.locators.length + 1}`,
      createdAt: new Date().toISOString(),
    };

    kit.locators.push(newLocator);
    this.writeKit(kit);
    return { locator: newLocator, reused: false };
  }

  // ---- Tests ----

  saveTest(testName: string, steps: RecordedStepDB[]): TestDB {
    const kit = this.readKit();
    const safeName = testName.replace(/[^A-Za-z0-9_]/g, '_') || 'TC_Generado';
    const existingByName = kit.tests.find((t) => t.name === safeName);

    if (existingByName) {
      // Keep compatibility: update steps for the same test name instead of duplicating.
      existingByName.steps = steps;
      existingByName.createdAt = new Date().toISOString();
      this.writeKit(kit);
      return existingByName;
    }

    const newTest: TestDB = {
      id: `${safeName}_${kit.tests.length + 1}`,
      name: safeName,
      createdAt: new Date().toISOString(),
      steps,
    };
    kit.tests.push(newTest);
    this.writeKit(kit);
    return newTest;
  }

  getAllTests(): TestDB[] {
    return this.readKit().tests;
  }

  getTestById(testId: string): TestDB | undefined {
    return this.getAllTests().find((t) => t.id === testId);
  }

  getTestByName(testName: string): TestDB | undefined {
    return this.getAllTests().find((t) => t.name === testName);
  }

  deleteTest(testId: string): { removed: boolean; tests: TestDB[] } {
    const kit = this.readKit();
    const before = kit.tests.length;
    kit.tests = kit.tests.filter((t) => t.id !== testId);
    this.writeKit(kit);
    return { removed: kit.tests.length < before, tests: kit.tests };
  }

  // ---- Test cases (IA redacta casos con objetivo, pasos y resultado) ----

  saveTestCase(input: Omit<TestCaseDB, 'id' | 'createdAt'>): TestCaseDB {
    const kit = this.readKit();
    const safeName = input.name.replace(/[^A-Za-z0-9_]/g, '_') || 'TC_Caso';
    const existing = kit.cases.find((c) => c.name === safeName);

    if (existing) {
      existing.objective = input.objective;
      existing.preconditions = input.preconditions ?? [];
      existing.steps = input.steps ?? [];
      existing.expectedResult = input.expectedResult;
      existing.appPackage = input.appPackage;
      existing.deviceTarget = input.deviceTarget;
      existing.createdAt = new Date().toISOString();
      this.writeKit(kit);
      return existing;
    }

    const created: TestCaseDB = {
      ...input,
      name: safeName,
      id: `${safeName}_${kit.cases.length + 1}`,
      createdAt: new Date().toISOString(),
    };
    kit.cases.push(created);
    this.writeKit(kit);
    return created;
  }

  getAllTestCases(): TestCaseDB[] {
    return this.readKit().cases;
  }

  // ---- Pending updates (auto-healing controlado) ----

  listPendingUpdates(): PendingUpdate[] {
    return this.readKit().pendingUpdates;
  }

  createPendingUpdate(
    input: Omit<PendingUpdate, 'id' | 'status' | 'createdAt'>
  ): PendingUpdate {
    const kit = this.readKit();

    // Controlled self-healing: avoid stacking pending suggestions for the
    // same failing locator until one of them gets resolved.
    const duplicateKey = `${input.testName}|${input.locatorId ?? ''}|${input.failingValue ?? ''}`;
    const hasPendingDuplicate = kit.pendingUpdates.some(
      (pending) =>
        pending.status === 'pending' &&
        `${pending.testName}|${pending.locatorId ?? ''}|${pending.failingValue ?? ''}` ===
          duplicateKey
    );

    const pending: PendingUpdate = {
      ...input,
      id: `pu_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    if (!hasPendingDuplicate) {
      kit.pendingUpdates.unshift(pending);
      this.writeKit(kit);
    }

    return pending;
  }

  setPendingUpdateStatus(
    id: string,
    status: 'approved' | 'rejected'
  ): PendingUpdate | null {
    const kit = this.readKit();
    const pending = kit.pendingUpdates.find((item) => item.id === id);

    if (!pending) {
      return null;
    }

    pending.status = status;

    if (status === 'approved') {
      const locatorId = pending.locatorId;
      const suggestedStrategy = pending.suggestedStrategy;
      const suggestedValue = pending.suggestedValue;

      if (locatorId && suggestedStrategy && suggestedValue) {
        const locator = kit.locators.find((item) => item.id === locatorId);
        if (locator) {
          // Approval is an explicit user action: only now the saved locator
          // is updated, never silently during the failing run.
          locator.strategy = suggestedStrategy as LocatorStrategy;
          locator.value = suggestedValue;
          this.writeKit(kit);
        }
      }
    }

    this.writeKit(kit);
    return pending;
  }

  // ---- Executions ----

  addExecution(result: ExecutionDB): ExecutionDB {
    const kit = this.readKit();
    kit.executions.unshift(result);
    // Keep the local store small: retain the latest 200 executions.
    kit.executions = kit.executions.slice(0, 200);
    this.writeKit(kit);
    return result;
  }

  getExecutions(testName?: string): ExecutionDB[] {
    const all = this.readKit().executions;
    return testName ? all.filter((e) => e.testName === testName) : all;
  }

  // ---- Keywords / POO catalog ----

  getAllKeywords(): KeywordDB[] {
    const keywords: KeywordDB[] = [];
    try {
      if (fs.existsSync(this.keywordsDir)) {
        const files = fs
          .readdirSync(this.keywordsDir)
          .filter((file) => file.endsWith('.groovy'));
        for (const file of files) {
          const fullPath = path.join(this.keywordsDir, file);
          const content = fs.readFileSync(fullPath, 'utf-8');
          const classMatch = content.match(/class\s+([A-Za-z0-9_]+)/);
          const className = classMatch?.[1] ?? file.replace(/\.groovy$/, '');
          keywords.push({ className, filePath: path.join('keywords', file) });
        }
      }
    } catch {
      // Ignore if the folder does not exist yet.
    }
    return keywords;
  }

  saveKeywordClass(
    className: string,
    groovyCode: string
  ): KeywordDB {
    const safeClassName = className.replace(/[^A-Za-z0-9_]/g, '');
    if (!fs.existsSync(this.keywordsDir)) {
      fs.mkdirSync(this.keywordsDir, { recursive: true });
    }
    const filePath = path.join(this.keywordsDir, `${safeClassName}.groovy`);
    fs.writeFileSync(filePath, groovyCode, 'utf-8');

    // Refresh the catalog snapshot in kit.json (recomputed from disk).
    const kit = this.readKit();
    kit.keywords = this.getAllKeywords();
    this.writeKit(kit);

    return {
      className: safeClassName,
      filePath: path.join('keywords', `${safeClassName}.groovy`),
    };
  }
}
