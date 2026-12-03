import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { sampleQuiz } from '../public/sample.js';

const system = await readFile(new URL('../quiz-system.txt', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('../quiz-schema.json', import.meta.url), 'utf8'));
const apiKey = process.env.GEMINI_API_KEY?.trim();
const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
const maxBodyBytes = 100_000;

export function json(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readInput(request) {
  if (Number(request.headers['content-length']) > maxBodyBytes) {
    request.resume();
    throw new Error('Your notes are too large.');
  }
  const parsed = request.body;
  if (parsed !== undefined) {
    if (Buffer.isBuffer(parsed) || typeof parsed === 'string') {
      if (Buffer.byteLength(parsed) > maxBodyBytes) throw new Error('Your notes are too large.');
      return JSON.parse(parsed.toString());
    }
    if (Buffer.byteLength(JSON.stringify(parsed)) > maxBodyBytes) throw new Error('Your notes are too large.');
    return parsed;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      request.resume();
      throw new Error('Your notes are too large.');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

function validateQuiz(raw) {
  const quiz = JSON.parse(raw);
  if (quiz?.status === 'needs_notes' && hasText(quiz.message) && quiz.questions?.length === 0) {
    return { type: 'needs_notes', message: quiz.message };
  }
  const validQuestion = (question) => question && hasText(question.prompt) &&
    hasText(question.explanation) && Number.isInteger(question.answerIndex) &&
    question.answerIndex >= 0 && question.answerIndex < 4 &&
    Array.isArray(question.options) && question.options.length === 4 &&
    question.options.every(hasText) &&
    new Set(question.options.map((option) => option.trim().toLowerCase())).size === 4;
  if (quiz?.status !== 'ok' || !hasText(quiz.title) || !Array.isArray(quiz.questions) ||
      quiz.questions.length !== 5 || !quiz.questions.every(validQuestion) ||
      new Set(quiz.questions.map((question) => question.prompt.trim().toLowerCase())).size !== 5) {
    throw new Error('Gemini returned an incomplete quiz. Try again with clearer notes.');
  }
  return { type: 'quiz', quiz };
}

async function* eventData(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let data = [];
  try {
    while (true) {
      const { value = '', done } = await reader.read();
      buffer += value;
      while (buffer.includes('\n')) {
        const index = buffer.indexOf('\n');
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        if (line === '' && data.length) {
          yield JSON.parse(data.join('\n'));
          data = [];
        }
      }
      if (done) break;
    }
    if (buffer.startsWith('data:')) data.push(buffer.slice(5).trimStart());
    if (data.length) yield JSON.parse(data.join('\n'));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function generate(notes, emit, signal) {
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':streamGenerateContent?alt=sse',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify({ notes }) }] }],
        generationConfig: { temperature: 0.3, topP: 0.95, responseMimeType: 'application/json', responseJsonSchema: schema },
        safetySettings: ['HATE_SPEECH', 'HARASSMENT', 'SEXUALLY_EXPLICIT', 'DANGEROUS_CONTENT'].map((category) => ({
          category: 'HARM_CATEGORY_' + category,
          threshold: 'BLOCK_MEDIUM_AND_ABOVE',
        })),
      }),
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) throw new Error('Gemini is rate-limited. Wait a moment and retry.');
    if ([401, 403].includes(response.status)) throw new Error('Gemini rejected the API key. Check your local setup.');
    if (response.status === 404) throw new Error('The Gemini model is unavailable. Check the GEMINI_MODEL setting.');
    throw new Error('Gemini could not generate a quiz (HTTP ' + response.status + '). Check the setup and retry.');
  }
  let raw = '';
  let finished = false;
  for await (const event of eventData(response.body)) {
    const candidate = event.candidates?.[0];
    if (event.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(candidate?.finishReason)) {
      return { type: 'needs_notes', message: 'Gemini blocked these notes. Try a different excerpt from your class material.' };
    }
    if (candidate?.finishReason === 'STOP') finished = true;
    if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
      throw new Error('Gemini ended the response early. Try again with a shorter excerpt.');
    }
    const delta = (candidate?.content?.parts || []).filter((part) => !part.thought).map((part) => part.text || '').join('');
    if (!delta) continue;
    raw += delta;
    await emit({ type: 'progress', characters: raw.length });
  }
  if (!finished) throw new Error('The Gemini response was interrupted. Try generating again.');
  try {
    return validateQuiz(raw);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('Gemini returned unreadable quiz data. Try generating again.');
    throw error;
  }
}

export async function quizRequest(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return json(response, 405, { message: 'Use POST to generate a quiz.' });
  }
  let input;
  try {
    input = await readInput(request);
  } catch (error) {
    const message = error.message === 'Your notes are too large.' ? error.message : 'Send valid quiz input.';
    return json(response, 400, { message });
  }
  const sample = input?.sample === true;
  const notes = typeof input?.notes === 'string' ? input.notes.trim() : '';
  if (!sample && (notes.length < 80 || notes.length > 8000)) {
    return json(response, 400, { message: 'Enter between 80 and 8,000 characters of lecture notes.' });
  }
  if (!sample && !apiKey) {
    return json(response, 503, { message: 'Gemini is not configured yet. You can still try the sample quiz.' });
  }
  const controller = new AbortController();
  response.once('close', () => controller.abort());
  response.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  async function emit(event) {
    if (controller.signal.aborted) return;
    if (!response.write(JSON.stringify(event) + '\n')) {
      await once(response, 'drain', { signal: controller.signal });
    }
  }
  try {
    await emit({ type: 'start', source: sample ? 'sample' : 'gemini' });
    if (sample) {
      await delay(240, undefined, { signal: controller.signal });
      await emit({ type: 'quiz', quiz: sampleQuiz });
    } else {
      await emit(await generate(notes, emit, controller.signal));
    }
  } catch (error) {
    const message = error.name === 'TimeoutError' ? 'Gemini took too long. Try again in a moment.' :
      error instanceof TypeError ? 'Could not reach Gemini. Check your connection and try again.' : error.message;
    await emit({ type: 'error', message });
  } finally {
    response.end();
  }
}

export function statusRequest(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return json(response, 405, { message: 'Use GET to check quiz availability.' });
  }
  return json(response, 200, { configured: Boolean(apiKey) });
}
