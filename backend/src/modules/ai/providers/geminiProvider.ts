import { env } from '../../../config/env';
import { AIProvider, AIMessage, AICompletionOptions } from './aiProvider.interface';

const GEMINI_API_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const GEMINI_REQUEST_TIMEOUT_MS = 22000;

export class GeminiProvider implements AIProvider {
  async generateCompletion(
    messages: AIMessage[],
    options: AICompletionOptions = {}
  ): Promise<string> {
    if (!env.geminiApiKey) {
      throw new Error('Gemini AI provider is not configured: GEMINI_API_KEY is missing');
    }

    const contents = messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));

    let response: Response;
    try {
      response = await fetch(
        `${GEMINI_API_URL}?key=${env.geminiApiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents,
            generationConfig: {
              temperature: options.temperature ?? 0.7,
              maxOutputTokens: options.max_tokens ?? 500,
            },
          }),
        }
      );
    } catch (error: any) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new Error(`Gemini API request timed out after ${GEMINI_REQUEST_TIMEOUT_MS}ms`);
      }
      throw new Error('Gemini API request failed');
    }

    if (!response.ok) {
      throw new Error(`Gemini API request failed with HTTP ${response.status}`);
    }

    let data: any;
    try {
      data = await response.json();
    } catch (error: any) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new Error(`Gemini API request timed out after ${GEMINI_REQUEST_TIMEOUT_MS}ms`);
      }
      throw new Error('Gemini API returned an invalid JSON response');
    }

    const content =
      data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('Gemini API returned an unexpected completion response');
    }

    return content;
  }
}
