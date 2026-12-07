import { LlmClient } from './llmClient';

export interface ScreenVerifyInput {
  check: string;
  screenText: string;
}

export interface ScreenVerifyResult {
  usedLlm: boolean;
  matches: boolean;
  confidence: number;
  reason: string;
  evidence: string[];
}

/**
 * Validates a natural-language condition against the current screen snapshot.
 * Uses the configured LLM when available and falls back to a local heuristic.
 */
export class AiVerifyService {
  private llm: LlmClient;

  constructor(llm = new LlmClient()) {
    this.llm = llm;
  }

  async verifyScreen(input: ScreenVerifyInput): Promise<ScreenVerifyResult> {
    const fallback = this.heuristicVerify(input);

    if (!this.llm.isConfigured()) {
      return fallback;
    }

    try {
      const systemPrompt = [
        'Eres un verificador de QA mobile. Recibes una condición en lenguaje',
        'natural y el texto visible de la pantalla del dispositivo (text,',
        'content-desc, resource-id de los elementos).',
        'Responde ÚNICAMENTE con un JSON válido con las claves:',
        'matches (boolean), confidence (número 0-1), reason (string corto en español)',
        'y evidence (array de strings con los textos de pantalla que justifican la respuesta).',
        'Sé estricto: si la evidencia no aparece en la pantalla, matches debe ser false.',
      ].join(' ');

      const userPrompt = JSON.stringify({
        condicion: input.check,
        pantalla: input.screenText.slice(0, 12000),
      });

      const raw = await this.llm.completeJson({ systemPrompt, userPrompt });
      if (!raw) return fallback;

      const cleaned = raw
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned) as Partial<ScreenVerifyResult>;

      if (typeof parsed.matches !== 'boolean') {
        return fallback;
      }

      const confidence =
        typeof parsed.confidence === 'number'
          ? Math.max(0, Math.min(1, parsed.confidence))
          : parsed.matches
            ? 0.75
            : 0.25;

      return {
        usedLlm: true,
        matches: parsed.matches,
        confidence,
        reason:
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim()
            : parsed.matches
              ? 'La condición se cumple según la IA.'
              : 'La condición no se cumple según la IA.',
        evidence: Array.isArray(parsed.evidence)
          ? parsed.evidence
              .filter((item): item is string => typeof item === 'string')
              .slice(0, 8)
          : [],
      };
    } catch {
      return fallback;
    }
  }

  private heuristicVerify(input: ScreenVerifyInput): ScreenVerifyResult {
    const check = input.check.trim();
    const haystack = input.screenText.toLowerCase();

    // Significant words from the condition (ignore short stopwords).
    const terms = Array.from(
      new Set(
        check
          .toLowerCase()
          .split(/[^a-z0-9áéíóúñ]+/i)
          .map((term) => term.trim())
          .filter((term) => term.length >= 4)
      )
    );

    if (terms.length === 0) {
      return {
        usedLlm: false,
        matches: haystack.includes(check.toLowerCase()),
        confidence: 0.3,
        reason:
          'Verificación heurística local (sin LLM configurado): no hay términos significativos.',
        evidence: [],
      };
    }

    const found = terms.filter((term) => haystack.includes(term));
    const ratio = found.length / terms.length;
    const exact = haystack.includes(check.toLowerCase());
    const matches = exact || ratio >= 0.6;

    return {
      usedLlm: false,
      matches,
      confidence: exact ? 0.8 : Math.min(0.75, ratio),
      reason: exact
        ? 'La condición aparece literalmente en la pantalla (verificación local).'
        : matches
          ? `Se encontraron ${found.length}/${terms.length} términos de la condición en pantalla (verificación local).`
          : `Solo se encontraron ${found.length}/${terms.length} términos de la condición en pantalla (verificación local).`,
      evidence: found.slice(0, 8),
    };
  }
}
