const form = document.querySelector('#builder');
const notes = document.querySelector('#notes');
const count = document.querySelector('#count');
const errorBox = document.querySelector('#error');
const setup = document.querySelector('#setup');
const panel = document.querySelector('#quiz-panel');
const fileInput = document.querySelector('#file');
const fileStatus = document.querySelector('#file-status');
const attachment = document.querySelector('#attachment');
const notesHint = document.querySelector('#notes-hint');
const settingsHint = document.querySelector('#settings-hint');
const recent = document.querySelector('#recent');
const recentList = document.querySelector('#recent-list');
const NOTES_LIMIT = 8000;
const TEXT_FILE_LIMIT = 2_000_000;
const PDF_LIMIT = 3_000_000;
const RECENT_KEY = 'noteloop.recent';
const SETTINGS_KEY = 'noteloop.settings';
const RECENT_LIMIT = 6;
const TYPE_LABELS = { multiple_choice: 'Multiple choice', true_false: 'True or false', fill_blank: 'Fill in the blank' };
const DIFFICULTY_HINTS = {
  recall: 'Recall questions check facts, terms and definitions',
  apply: 'Apply questions ask you to use the ideas in new examples',
};
const NOTES_HINT = notesHint.textContent;
let currentRequest;
let attachedPdf = null;

function element(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function button(label, handler, className = 'secondary') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/* Questions */

const typeOf = (question) => question.type || 'multiple_choice';

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
    .replace(/^[\s"'“”‘’.,;:!?()]+|[\s"'“”‘’.,;:!?()]+$/g, '');
}

function isCorrect(question, answer) {
  if (typeOf(question) === 'fill_blank') {
    return typeof answer === 'string' && question.acceptedAnswers.some((accepted) => normalize(accepted) === normalize(answer));
  }
  return answer === question.answerIndex;
}

function answerText(question, answer) {
  return typeOf(question) === 'fill_blank' ? answer.trim() : question.options[answer];
}

function correctText(question) {
  return typeOf(question) === 'fill_blank' ? question.acceptedAnswers[0] : question.options[question.answerIndex];
}

function isValidQuestion(question) {
  if (!question || typeof question.prompt !== 'string' || typeof question.explanation !== 'string') return false;
  if (typeOf(question) === 'fill_blank') {
    return Array.isArray(question.acceptedAnswers) && question.acceptedAnswers.length > 0
      && question.acceptedAnswers.every((answer) => typeof answer === 'string');
  }
  return Array.isArray(question.options) && question.options.length >= 2
    && question.options.every((option) => typeof option === 'string')
    && Number.isInteger(question.answerIndex) && question.answerIndex >= 0 && question.answerIndex < question.options.length;
}

/* Recent quizzes (this browser only) */

function isSavedQuiz(entry) {
  return entry && typeof entry.id === 'string' && entry.quiz && typeof entry.quiz.title === 'string'
    && Array.isArray(entry.quiz.questions) && entry.quiz.questions.length > 0
    && entry.quiz.questions.every(isValidQuestion)
    && Number.isInteger(entry.score) && Number.isFinite(entry.at);
}

function loadRecent() {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter(isSavedQuiz) : [];
  } catch {
    return [];
  }
}

function storeRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
  } catch {}
}

function recordResult(id, quiz, score) {
  const list = loadRecent().filter((entry) => entry.id !== id);
  list.unshift({ id, quiz, score, at: Date.now() });
  storeRecent(list);
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

function renderRecent() {
  const list = loadRecent();
  recent.hidden = list.length === 0 || !panel.hidden;
  recentList.replaceChildren(...list.map((entry) => {
    const item = element('li', '', 'recent-item');
    const text = element('div', '', 'recent-text');
    text.append(
      element('span', entry.quiz.title, 'recent-title'),
      element('span', entry.score + ' / ' + entry.quiz.questions.length + ' · ' + dateFormat.format(entry.at), 'recent-meta'),
    );
    const actions = element('div', '', 'recent-actions');
    const remove = button('Remove', () => {
      storeRecent(loadRecent().filter((saved) => saved.id !== entry.id));
      renderRecent();
      if (recent.hidden) notes.focus();
      else recentList.querySelector('button')?.focus();
    }, 'quiet');
    remove.setAttribute('aria-label', 'Remove ' + entry.quiz.title);
    const replay = button('Replay', () => runQuiz(entry.quiz, entry.id), 'secondary small');
    replay.setAttribute('aria-label', 'Replay ' + entry.quiz.title);
    actions.append(replay, remove);
    item.append(text, actions);
    return item;
  }));
}

/* Quiz settings */

function readSettings() {
  return {
    count: Number(form.elements.count.value) || 5,
    difficulty: form.elements.difficulty.value || 'recall',
    types: [...form.querySelectorAll('input[name="types"]:checked')].map((input) => input.value),
  };
}

function applySettings(settings) {
  if (!settings || typeof settings !== 'object') return;
  for (const input of form.querySelectorAll('input[name="count"]')) input.checked = Number(input.value) === settings.count;
  for (const input of form.querySelectorAll('input[name="difficulty"]')) input.checked = input.value === settings.difficulty;
  const types = Array.isArray(settings.types) ? settings.types.filter((type) => type in TYPE_LABELS) : [];
  if (types.length) {
    for (const input of form.querySelectorAll('input[name="types"]')) input.checked = types.includes(input.value);
  }
  if (!form.querySelector('input[name="count"]:checked')) form.querySelector('input[name="count"]').checked = true;
  if (!form.querySelector('input[name="difficulty"]:checked')) form.querySelector('input[name="difficulty"]').checked = true;
}

function showDifficultyHint() {
  settingsHint.textContent = DIFFICULTY_HINTS[readSettings().difficulty];
}

form.querySelector('.settings').addEventListener('change', (event) => {
  if (event.target.name === 'types' && !form.querySelector('input[name="types"]:checked')) {
    event.target.checked = true;
    settingsHint.textContent = 'Keep at least one question type';
    return;
  }
  showDifficultyHint();
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(readSettings()));
  } catch {}
});

try {
  applySettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'));
} catch {}
showDifficultyHint();

/* Notes and files */

function updateCount() {
  count.textContent = notes.value.length.toLocaleString() + ' / 8,000';
}

function formatSize(bytes) {
  return bytes < 1_000_000 ? Math.max(1, Math.round(bytes / 1000)) + ' KB' : (bytes / 1_000_000).toFixed(1) + ' MB';
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function setPdf(pdf) {
  attachedPdf = pdf;
  attachment.hidden = !pdf;
  if (pdf) {
    document.querySelector('#attachment-name').textContent = pdf.name;
    document.querySelector('#attachment-size').textContent = formatSize(pdf.size);
  }
  notesHint.textContent = pdf ? 'Gemini will read the PDF. Notes here are optional and are added to it' : NOTES_HINT;
}

async function loadNotesFile(file) {
  if (!file) return;
  fileStatus.hidden = true;
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const isText = /\.(txt|md|markdown)$/i.test(file.name) || ['text/plain', 'text/markdown'].includes(file.type);
  if (isPdf) {
    if (file.size > PDF_LIMIT) return showBuilder('That PDF is larger than 3 MB. Try exporting only the slides you need.');
    let data;
    try {
      data = await readBase64(file);
    } catch {
      return showBuilder('Could not read that file. Try another one.');
    }
    if (!data.startsWith('JVBERi0')) return showBuilder('That file is not a readable PDF.');
    setPdf({ name: file.name, size: file.size, data });
    errorBox.hidden = true;
    return notes.focus();
  }
  if (/\.(docx?|odt|rtf)$/i.test(file.name)) return showBuilder('Word files are not supported yet. Save it as a PDF or paste the text.');
  if (!isText) return showBuilder('Choose a .txt, .md or PDF file.');
  if (file.size > TEXT_FILE_LIMIT) return showBuilder('That file is larger than 2 MB. Paste the section you want instead.');
  let text;
  try {
    text = await file.text();
  } catch {
    return showBuilder('Could not read that file. Try another one.');
  }
  notes.value = text.slice(0, NOTES_LIMIT);
  updateCount();
  errorBox.hidden = true;
  fileStatus.textContent = text.length > NOTES_LIMIT
    ? 'Loaded the first 8,000 characters of ' + file.name
    : 'Loaded ' + file.name;
  fileStatus.hidden = false;
  notes.focus();
}

/* Screens */

function showPanel(...children) {
  panel.replaceChildren(...children);
  form.hidden = true;
  panel.hidden = false;
  recent.hidden = true;
  const heading = panel.querySelector('h2');
  heading.tabIndex = -1;
  heading.focus();
}

function showBuilder(message = '') {
  panel.hidden = true;
  panel.replaceChildren();
  form.hidden = false;
  errorBox.hidden = !message;
  errorBox.textContent = message;
  renderRecent();
  notes.focus();
}

function runQuiz(quiz, id = newId()) {
  const answers = [];
  let position = 0;
  const sourceLabel = 'Gemini-generated quiz';

  function review() {
    const score = quiz.questions.filter((question, index) => isCorrect(question, answers[index])).length;
    recordResult(id, quiz, score);
    const list = element('ol', '', 'review');
    quiz.questions.forEach((question, index) => {
      const item = element('li', '');
      const correct = isCorrect(question, answers[index]);
      const given = answerText(question, answers[index]);
      item.append(
        element('strong', question.prompt),
        element('p', (correct ? 'Correct. ' : 'Your answer: ') + given, correct ? 'correct' : 'incorrect'),
      );
      if (!correct) item.append(element('p', 'Correct answer: ' + correctText(question), 'correct'));
      item.append(element('p', question.explanation));
      list.append(item);
    });
    const actions = element('div', '', 'actions');
    actions.append(
      button('Replay quiz', () => runQuiz(quiz, id), 'primary'),
      button('Create another quiz', () => showBuilder()),
    );
    showPanel(element('p', sourceLabel, 'quiz-meta'),
      element('h2', 'You scored ' + score + ' out of ' + quiz.questions.length), actions, list);
  }

  function questionPage() {
    const question = quiz.questions[position];
    const type = typeOf(question);
    const last = position === quiz.questions.length - 1;
    const fieldset = element('fieldset', '');
    const progress = element('progress', '');
    progress.max = quiz.questions.length;
    progress.value = position + 1;
    progress.setAttribute('aria-label', 'Question progress');
    const next = button(last ? 'See results' : 'Next question', () => {
      if (last) return review();
      position += 1;
      questionPage();
    }, 'primary');
    fieldset.append(element('legend', question.prompt));
    if (type === 'fill_blank') {
      const input = element('input', '', 'blank-input');
      input.type = 'text';
      input.autocomplete = 'off';
      input.maxLength = 120;
      input.setAttribute('aria-label', 'Your answer');
      input.placeholder = 'Type the missing word or phrase';
      input.value = answers[position] ?? '';
      next.disabled = !input.value.trim();
      input.addEventListener('input', () => {
        answers[position] = input.value;
        next.disabled = !input.value.trim();
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !next.disabled) next.click();
      });
      fieldset.append(input);
    } else {
      next.disabled = answers[position] === undefined;
      question.options.forEach((option, index) => {
        const label = element('label', '', 'choice');
        const radio = element('input', '');
        radio.type = 'radio';
        radio.name = 'answer';
        radio.checked = answers[position] === index;
        radio.addEventListener('change', () => {
          answers[position] = index;
          next.disabled = false;
        });
        label.append(radio, element('span', option));
        fieldset.append(label);
      });
    }
    const actions = element('div', '', 'actions');
    if (position > 0) actions.append(button('Previous question', () => {
      position -= 1;
      questionPage();
    }));
    actions.append(next);
    const meta = [sourceLabel, 'Question ' + (position + 1) + ' of ' + quiz.questions.length, TYPE_LABELS[type]];
    showPanel(element('p', meta.join(' · '), 'quiz-meta'),
      element('h2', quiz.title, 'quiz-title'), progress, fieldset, actions);
    if (type === 'fill_blank') fieldset.querySelector('input').focus();
  }

  questionPage();
}

/* Generating */

async function requestQuiz() {
  if (currentRequest) return;
  if (!attachedPdf && notes.value.trim().length < 80) {
    showBuilder('Add at least 80 characters of lecture notes, or attach a PDF, to generate a quiz.');
    return;
  }
  const controller = new AbortController();
  currentRequest = controller;
  const status = element('span', attachedPdf ? 'Gemini is reading your PDF…' : 'Waiting for Gemini…');
  const loading = element('div', '', 'loading');
  loading.setAttribute('role', 'status');
  const spinner = element('span', '', 'spinner');
  spinner.setAttribute('aria-hidden', 'true');
  loading.append(spinner, status);
  showPanel(element('h2', 'Generating your quiz'), loading,
    button('Cancel', () => {
      controller.abort();
      showBuilder();
    }));
  try {
    const response = await fetch('/api/quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        notes: notes.value,
        ...readSettings(),
        ...(attachedPdf ? { pdf: { data: attachedPdf.data } } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.message || (response.status === 413
        ? 'That PDF is too large to send. Try a file under 3 MB.'
        : 'The quiz server returned an error. Try again.'));
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let result;
    let lastProgress = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === 'progress' && (lastProgress === 0 || event.characters - lastProgress >= 250)) {
            lastProgress = event.characters;
            status.textContent = 'Receiving quiz data · ' + event.characters.toLocaleString() + ' characters';
          }
          if (event.type === 'quiz' || event.type === 'needs_notes' || event.type === 'error') result = event;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (!result) throw new Error('The connection ended early. Try generating again.');
    if (result.type !== 'quiz') throw new Error(result.message);
    runQuiz(result.quiz);
  } catch (error) {
    if (!controller.signal.aborted) {
      showBuilder(error instanceof TypeError ? 'Could not reach the quiz server. Try again.' : error.message);
    }
  } finally {
    currentRequest = undefined;
  }
}

/* Events */

notes.addEventListener('input', () => {
  updateCount();
  errorBox.hidden = true;
  fileStatus.hidden = true;
});
document.querySelector('#load-file').addEventListener('click', () => fileInput.click());
document.querySelector('#remove-pdf').addEventListener('click', () => {
  setPdf(null);
  notes.focus();
});
fileInput.addEventListener('change', () => {
  void loadNotesFile(fileInput.files[0]);
  fileInput.value = '';
});
notes.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  notes.classList.add('dropping');
});
notes.addEventListener('dragleave', () => notes.classList.remove('dropping'));
notes.addEventListener('drop', (event) => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  notes.classList.remove('dropping');
  void loadNotesFile(event.dataTransfer.files[0]);
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  void requestQuiz();
});
renderRecent();
fetch('/api/status').then((response) => response.json()).then(({ configured }) => {
  setup.hidden = configured;
}).catch(() => {});
