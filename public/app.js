const form = document.querySelector('#builder');
const notes = document.querySelector('#notes');
const count = document.querySelector('#count');
const errorBox = document.querySelector('#error');
const setup = document.querySelector('#setup');
const panel = document.querySelector('#quiz-panel');
let currentRequest;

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

function showPanel(...children) {
  panel.replaceChildren(...children);
  form.hidden = true;
  panel.hidden = false;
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
  notes.focus();
}

function runQuiz(quiz) {
  const answers = [];
  let position = 0;
  const sourceLabel = 'Gemini-generated quiz';

  function review() {
    const score = answers.filter((answer, index) => answer === quiz.questions[index].answerIndex).length;
    const list = element('ol', '', 'review');
    quiz.questions.forEach((question, index) => {
      const item = element('li', '');
      const correct = answers[index] === question.answerIndex;
      item.append(
        element('strong', question.prompt),
        element('p', (correct ? 'Correct. ' : 'Your answer: ') + question.options[answers[index]], correct ? 'correct' : 'incorrect'),
      );
      if (!correct) item.append(element('p', 'Correct answer: ' + question.options[question.answerIndex], 'correct'));
      item.append(element('p', question.explanation));
      list.append(item);
    });
    const actions = element('div', '', 'actions');
    actions.append(
      button('Replay quiz', () => runQuiz(quiz), 'primary'),
      button('Create another quiz', () => showBuilder()),
    );
    showPanel(element('p', sourceLabel, 'quiz-meta'),
      element('h2', 'You scored ' + score + ' out of ' + quiz.questions.length), actions, list);
  }

  function questionPage() {
    const question = quiz.questions[position];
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
    next.disabled = answers[position] === undefined;
    fieldset.append(element('legend', question.prompt));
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
    const actions = element('div', '', 'actions');
    if (position > 0) actions.append(button('Previous question', () => {
      position -= 1;
      questionPage();
    }));
    actions.append(next);
    showPanel(element('p', sourceLabel + ' · Question ' + (position + 1) + ' of ' + quiz.questions.length, 'quiz-meta'),
      element('h2', quiz.title, 'quiz-title'), progress, fieldset, actions);
  }

  questionPage();
}

async function requestQuiz() {
  if (currentRequest) return;
  if (notes.value.trim().length < 80) {
    showBuilder('Add at least 80 characters of lecture notes to generate a quiz.');
    return;
  }
  const controller = new AbortController();
  currentRequest = controller;
  const status = element('span', 'Waiting for Gemini…');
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
      body: JSON.stringify({ notes: notes.value }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error((await response.json()).message);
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

notes.addEventListener('input', () => {
  count.textContent = notes.value.length.toLocaleString() + ' / 8,000';
  errorBox.hidden = true;
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  void requestQuiz();
});
fetch('/api/status').then((response) => response.json()).then(({ configured }) => {
  setup.hidden = configured;
}).catch(() => {});
