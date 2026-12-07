import fs from 'fs';
import path from 'path';
import type { KeywordClassInfo } from '../config/types';
import { RepoService } from './repoService';

export class KeywordService {
  private keywordsDir: string;
  private testsDir: string;
  private repoService: RepoService;

  constructor(workspaceRoot: string) {
    this.keywordsDir = path.join(workspaceRoot, 'keywords');
    this.testsDir = path.join(workspaceRoot, 'tests');
    this.repoService = new RepoService(workspaceRoot);
    this.ensureDir();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.keywordsDir)) {
      fs.mkdirSync(this.keywordsDir, { recursive: true });
    }
    if (!fs.existsSync(this.testsDir)) {
      fs.mkdirSync(this.testsDir, { recursive: true });
    }
  }

  listKeywordClasses(): KeywordClassInfo[] {
    const files = fs
      .readdirSync(this.keywordsDir)
      .filter((file) => file.endsWith('.groovy'));

    return files.map((file) => {
      const fullPath = path.join(this.keywordsDir, file);
      const content = fs.readFileSync(fullPath, 'utf-8');
      const classMatch = content.match(/class\s+([A-Za-z0-9_]+)/);
      const className = classMatch?.[1] ?? file.replace(/\.groovy$/, '');

      const methodMatches = [...content.matchAll(/(?:def|String|void|boolean|int)\s+([a-zA-Z0-9_]+\s*\([^)]*\))/g)];
      const methods = methodMatches.map((m) => m[1]!.replace(/\s+/g, ' ').trim());

      return {
        className,
        filePath: path.join('workspace', 'keywords', file),
        methods,
      };
    });
  }

  saveKeywordClass(className: string, groovyCode: string): KeywordClassInfo {
    const safeClassName = className.replace(/[^A-Za-z0-9_]/g, '');
    const filePath = path.join(this.keywordsDir, `${safeClassName}.groovy`);
    fs.writeFileSync(filePath, groovyCode, 'utf-8');

    // También actualizar el catálogo en repoService (kit.json)
    const kwInfo = this.repoService.saveKeywordClass(className, groovyCode);

    const classes = this.listKeywordClasses();
    const created = classes.find((c) => c.className === safeClassName);
    return (
      created ?? {
        className: safeClassName,
        filePath: kwInfo.filePath,
        methods: [],
      }
    );
  }

  /** Obtiene todas las keywords como resumen para la IA, con tests que las usan. */
  getKeywordSummaries(): Array<KeywordClassInfo & { usedInTests: string[] }> {
    const classes = this.listKeywordClasses();
    const usedMap = new Map<string, Set<string>>();

    if (fs.existsSync(this.testsDir)) {
      const testFiles = fs
        .readdirSync(this.testsDir)
        .filter((file) => file.endsWith('.groovy'));

      for (const file of testFiles) {
        const content = fs.readFileSync(path.join(this.testsDir, file), 'utf-8');
        const testName = file.replace(/\.groovy$/, '');
        for (const cls of classes) {
          if (content.includes(cls.className)) {
            const set = usedMap.get(cls.className) ?? new Set<string>();
            set.add(testName);
            usedMap.set(cls.className, set);
          }
        }
      }
    }

    return classes.map((cls) => ({
      ...cls,
      usedInTests: Array.from(usedMap.get(cls.className) ?? []),
    }));
  }

  /** Visor: keywords existentes y en qué tests guardados se usan. */
  listKeywordClassesWithUsage(): Array<
    KeywordClassInfo & { usedInTests: string[] }
  > {
    const classes = this.listKeywordClasses();
    const usedMap = new Map<string, Set<string>>();

    if (fs.existsSync(this.testsDir)) {
      const testFiles = fs
        .readdirSync(this.testsDir)
        .filter((file) => file.endsWith('.groovy'));

      for (const file of testFiles) {
        const content = fs.readFileSync(path.join(this.testsDir, file), 'utf-8');
        const testName = file.replace(/\.groovy$/, '');
        for (const cls of classes) {
          if (content.includes(cls.className)) {
            const set = usedMap.get(cls.className) ?? new Set<string>();
            set.add(testName);
            usedMap.set(cls.className, set);
          }
        }
      }
    }

    return classes.map((cls) => ({
      ...cls,
      usedInTests: Array.from(usedMap.get(cls.className) ?? []),
    }));
  }
}