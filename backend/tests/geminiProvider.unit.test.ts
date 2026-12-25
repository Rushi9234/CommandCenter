import { env } from '../src/config/env';
import { GeminiProvider } from '../src/modules/ai/providers/geminiProvider';
import { getAIProvider, resetAIProviderCache } from '../src/modules/ai/providers/aiProviderFactory';
import { updateProfileSchema } from '../src/modules/users/users.dto';

describe('GeminiProvider timeout and fallback (BUG-3) + profile ui_theme schema (BUG-2)', () => {
  const originalFetch = global.fetch;
  const originalGeminiKey = env.geminiApiKey;
  const originalGroqKey = env.groqApiKey;
  const originalProvider = env.aiProvider;

  beforeEach(() => {
    env.geminiApiKey = 'test-gemini-secret-key';
    env.groqApiKey = 'test-groq-secret-key';
    env.aiProvider = 'gemini';
    resetAIProviderCache();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    env.geminiApiKey = originalGeminiKey;
    env.groqApiKey = originalGroqKey;
    env.aiProvider = originalProvider;
    resetAIProviderCache();
    jest.restoreAllMocks();
  });

  it('parses a successful Gemini completion and passes an AbortSignal timeout', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }],
      }),
    });
    global.fetch = fetchMock as any;

    const provider = new GeminiProvider();
    const result = await provider.generateCompletion([{ role: 'user', content: 'Hi' }]);

    expect(result).toBe('Hello from Gemini');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestInit = fetchMock.mock.calls[0][1];
    expect(requestInit.signal).toBeDefined();
    expect(typeof requestInit.signal.aborted).toBe('boolean');
  });

  it('throws a clean timeout error without leaking the API key on TimeoutError', async () => {
    const timeoutErr = Object.assign(new Error('https://example?key=test-gemini-secret-key timed out'), {
      name: 'TimeoutError',
    });
    global.fetch = jest.fn().mockRejectedValue(timeoutErr) as any;

    const provider = new GeminiProvider();
    let caughtError: Error | undefined;
    try {
      await provider.generateCompletion([{ role: 'user', content: 'Hi' }]);
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeInstanceOf(Error);
    expect(caughtError?.message).toBe('Gemini API request timed out after 22000ms');
    expect(caughtError?.message).not.toContain('test-gemini-secret-key');
  });

  it('falls back to Groq when Gemini times out', async () => {
    const timeoutErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: 'Fallback from Groq' } }],
        }),
      });
    global.fetch = fetchMock as any;

    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const result = await getAIProvider().generateCompletion([{ role: 'user', content: 'Hi' }]);

    expect(result).toBe('Fallback from Groq');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('throws a clean timeout error if response.json() times out after headers arrive', async () => {
    const timeoutErr = Object.assign(new Error('stream aborted'), { name: 'TimeoutError' });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw timeoutErr;
      },
    }) as any;

    const provider = new GeminiProvider();
    await expect(provider.generateCompletion([{ role: 'user', content: 'Hi' }])).rejects.toThrow(
      'Gemini API request timed out after 22000ms'
    );
  });

  it('throws a safe error message when response.json() throws a SyntaxError', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON at position 0');
      },
    }) as any;

    const provider = new GeminiProvider();
    await expect(provider.generateCompletion([{ role: 'user', content: 'Hi' }])).rejects.toThrow(
      'Gemini API returned an invalid JSON response'
    );
  });

  it('accepts modern, classic, and midnight in updateProfileSchema ui_theme', () => {
    expect(updateProfileSchema.safeParse({ ui_theme: 'modern' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ ui_theme: 'classic' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ ui_theme: 'midnight' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ ui_theme: 'invalid' }).success).toBe(false);
  });
});
