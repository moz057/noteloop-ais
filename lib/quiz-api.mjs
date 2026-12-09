import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

const system = await readFile(new URL('../quiz-system.txt', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('../quiz-schema.json', import.meta.url), 'utf8'));
const apiKey = process.env.GEMINI_API_KEY?.trim();
const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
// Vercel rejects request bodies over 4.5 MB; a 3 MB PDF is about 4 MB once base64-encoded.
const maxBodyBytes = 4_300_000;
const maxPdfBytes = 3_000_000;
const tooLarge = 'Your notes or PDF are too large. Use a PDF under 3 MB.';
const counts = [5, 10, 15];
const difficulties = ['recall', 'apply'];
const questionTypes = ['multiple_choice', 'true_false', 'fill_blank'];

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
    throw new Error(tooLarge);
  }
  const parsed = request.body;
  if (parsed !== undefined) {
    if (Buffer.isBuffer(parsed) || typeof parsed === 'string') {
      if (Buffer.byteLength(parsed) > maxBodyBytes) throw new Error(tooLarge);
      return JSON.parse(parsed.toString());
    }
    if (Buffer.byteLength(JSON.stringify(parsed)) > maxBodyBytes) throw new Error(tooLarge);
    return parsed;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      request.resume();
      throw new Error(tooLarge);
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

const distinct = (values) => new Set(values.map((value) => value.trim().toLowerCase())).size === values.length;

function validQuestion(question, allowed) {
  if (!question || !allowed.has(question.type) || !hasText(question.prompt) || !hasText(question.explanation)) return false;
  const { options, answerIndex, acceptedAnswers } = question;
  if (question.type === 'fill_blank') {
    return /_{3,}/.test(question.prompt) && Array.isArray(acceptedAnswers) &&
      acceptedAnswers.length >= 1 && acceptedAnswers.length <= 5 &&
      acceptedAnswers.every((answer) => hasText(answer) && answer.trim().length <= 80);
  }
  const size = question.type === 'true_false' ? 2 : 4;
  return Array.isArray(options) && options.length === size && options.every(hasText) && distinct(options) &&
    Number.isInteger(answerIndex) && answerIndex >= 0 && answerIndex < size;
}

function cleanQuestion(question) {
  const base = { type: question.type, prompt: question.prompt.trim(), explanation: question.explanation.trim() };
  if (question.type === 'fill_blank') {
    return { ...base, options: [], answerIndex: 0, acceptedAnswers: question.acceptedAnswers.map((answer) => answer.trim()) };
  }
  return { ...base, options: question.options.map((option) => option.trim()), answerIndex: question.answerIndex, acceptedAnswers: [] };
}

function validateQuiz(raw, settings) {
  const quiz = JSON.parse(raw);
  if (quiz?.status === 'needs_notes' && hasText(quiz.message) && quiz.questions?.length === 0) {
    return { type: 'needs_notes', message: quiz.message };
  }
  const allowed = new Set(settings.types);
  if (quiz?.status !== 'ok' || !hasText(quiz.title) || !Array.isArray(quiz.questions) ||
      quiz.questions.length !== settings.count ||
      !quiz.questions.every((question) => validQuestion(question, allowed)) ||
      !distinct(quiz.questions.map((question) => question.prompt))) {
    throw new Error('Gemini returned an incomplete quiz. Try again with clearer notes.');
  }
  return {
    type: 'quiz',
    quiz: { title: quiz.title.trim(), difficulty: settings.difficulty, questions: quiz.questions.map(cleanQuestion) },
  };
}

function readSettings(input) {
  const count = counts.includes(input?.count) ? input.count : 5;
  const difficulty = difficulties.includes(input?.difficulty) ? input.difficulty : 'recall';
  const types = Array.isArray(input?.types) ? questionTypes.filter((type) => input.types.includes(type)) : [];
  return { count, difficulty, types: types.length ? types : ['multiple_choice'] };
}

function readPdf(input) {
  if (input?.pdf === undefined || input.pdf === null) return null;
  const data = input.pdf?.data;
  if (typeof data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Send a valid PDF file.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > maxPdfBytes) throw new Error('That PDF is larger than 3 MB. Try a shorter section of the slides.');
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('That file is not a readable PDF.');
  return data;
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

async function generate({ notes, pdf, settings }, emit, signal) {
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':streamGenerateContent?alt=sse',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.any([signal, AbortSignal.timeout(100_000)]),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{
          role: 'user',
          parts: [
            ...(pdf ? [{ inlineData: { mimeType: 'application/pdf', data: pdf } }] : []),
            { text: JSON.stringify({ settings, notes }) },
          ],
        }],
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
  try {
    return validateQuiz(raw, settings);
  } catch (error) {
    // The stream sometimes ends without a final STOP marker; a quiz that still parses and validates is kept.
    if (!finished) throw new Error('The Gemini response was interrupted. Try generating again.');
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
    const status = error.message === tooLarge ? 413 : 400;
    return json(response, status, { message: status === 413 ? tooLarge : 'Send valid quiz input.' });
  }
  let pdf;
  try {
    pdf = readPdf(input);
  } catch (error) {
    return json(response, 400, { message: error.message });
  }
  const notes = typeof input?.notes === 'string' ? input.notes.trim() : '';
  if (notes.length > 8000 || (!pdf && notes.length < 80)) {
    return json(response, 400, { message: 'Enter between 80 and 8,000 characters of lecture notes, or attach a PDF.' });
  }
  const settings = readSettings(input);
  if (!apiKey) {
    return json(response, 503, { message: 'Gemini is not configured yet.' });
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
    await emit({ type: 'start', source: 'gemini' });
    await emit(await generate({ notes, pdf, settings }, emit, controller.signal));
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
