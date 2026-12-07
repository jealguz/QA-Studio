export interface LlmCompletionInput {
  systemPrompt: string;
  userPrompt: string;
}

export type LlmProviderType = 'gemini' | 'groq' | 'openrouter' | 'custom' | 'none';

export interface LlmResolvedConfig {
  provider: LlmProviderType;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export class LlmClient {
  private config: LlmResolvedConfig | null = null;

  constructor() {
    this.config = this.resolveConfig();
  }

  private resolveConfig(): LlmResolvedConfig | null {
    const rawApiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GROQ_API_KEY ||
      process.env.OPENROUTER_API_KEY ||
      process.env.LLM_API_KEY ||
      ''
    ).trim();

    if (!rawApiKey) {
      return null;
    }

    const explicitBaseUrl = (process.env.LLM_BASE_URL || '').trim();
    const explicitModel = (process.env.LLM_MODEL || '').trim();

    // 1. Explicit Gemini / Google
    if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) {
      return {
        provider: 'gemini',
        apiKey: rawApiKey,
        baseUrl:
          explicitBaseUrl ||
          'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        model: explicitModel || 'gemini-2.5-flash',
      };
    }

    // 2. Explicit Groq
    if (process.env.GROQ_API_KEY) {
      return {
        provider: 'groq',
        apiKey: rawApiKey,
        baseUrl:
          explicitBaseUrl || 'https://api.groq.com/openai/v1/chat/completions',
        model: explicitModel || 'llama-3.3-70b-versatile',
      };
    }

    // 3. Explicit OpenRouter
    if (process.env.OPENROUTER_API_KEY) {
      return {
        provider: 'openrouter',
        apiKey: rawApiKey,
        baseUrl:
          explicitBaseUrl || 'https://openrouter.ai/api/v1/chat/completions',
        model: explicitModel || 'google/gemini-2.0-flash-lite-preview:free',
      };
    }

    // 4. Inferred from key format or explicit LLM_API_KEY
    if (rawApiKey.startsWith('gsk_')) {
      return {
        provider: 'groq',
        apiKey: rawApiKey,
        baseUrl:
          explicitBaseUrl || 'https://api.groq.com/openai/v1/chat/completions',
        model: explicitModel || 'llama-3.3-70b-versatile',
      };
    }

    if (rawApiKey.startsWith('AIza')) {
      return {
        provider: 'gemini',
        apiKey: rawApiKey,
        baseUrl:
          explicitBaseUrl ||
          'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        model: explicitModel || 'gemini-2.5-flash',
      };
    }

    // 5. Custom / fallback with LLM_API_KEY
    return {
      provider: explicitBaseUrl ? 'custom' : 'openrouter',
      apiKey: rawApiKey,
      baseUrl:
        explicitBaseUrl || 'https://openrouter.ai/api/v1/chat/completions',
      model: explicitModel || 'openrouter/free',
    };
  }

  isConfigured(): boolean {
    return Boolean(this.config && this.config.apiKey.length > 0);
  }

  getConfig(): Omit<LlmResolvedConfig, 'apiKey'> & { configured: boolean } {
    if (!this.config) {
      return {
        configured: false,
        provider: 'none',
        baseUrl: '',
        model: '',
      };
    }
    return {
      configured: true,
      provider: this.config.provider,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
    };
  }

  async completeJson(input: LlmCompletionInput): Promise<string | null> {
    const config = this.resolveConfig();
    if (!config) {
      return null;
    }

    const payload = {
      model: config.model,
      temperature: 0.1,
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: input.userPrompt },
      ],
    };

    let response: Response;
    try {
      response = await fetch(config.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (networkError) {
      const msg =
        networkError instanceof Error
          ? networkError.message
          : String(networkError);
      throw new Error(
        `No se pudo conectar al proveedor LLM (${config.provider}): ${msg}`
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Error del proveedor LLM (${config.provider} HTTP ${response.status}): ${
          errText.slice(0, 500) || response.statusText
        }`
      );
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content ?? null;
  }
}
