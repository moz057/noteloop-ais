# Noteloop

Noteloop is a formative quiz web app for UN SDG 4, Quality Education. Students paste lecture notes, answer five questions, and review their score with explanations.

[Open the live demo](https://noteloop-ais.vercel.app)

## Run locally

Use Node.js 22 or newer. Run this from the project folder in PowerShell:

```powershell
npm.cmd start
```

Open [Noteloop on your computer](http://127.0.0.1:3000). Paste your lecture notes and select **Generate quiz**. You can copy the Newton’s laws notes from the request example below for a demo. After scoring, **Replay quiz** starts a fresh attempt with the same questions and does not call Gemini again.

For live generation, create a key on the [Google AI Studio API keys page](https://aistudio.google.com/apikey). Make a local copy of the environment template:

```powershell
Copy-Item .env.example .env
notepad .env
```

Paste the key after `GEMINI_API_KEY=`, save, and restart the server. Keep the key in `.env` on your machine. Git ignores that file. The default model is Gemini 3.5 Flash-Lite. If you test a different supported model in AI Studio, put its model ID in `GEMINI_MODEL` and record the change. [Google’s API key guide](https://aistudio.google.com/docs/api-key) · [Gemini models](https://aistudio.google.com/docs/models)

## Deploy to Vercel

Vercel serves the static interface from `public/` and runs the quiz API as Node.js functions. Use the **Other** framework preset. The project configuration supplies the output directory and function timeout.

Add `GEMINI_API_KEY` to the project's **Production** environment variables, then run `vercel deploy --prod` in the linked project directory. If the deployment predates the secret, redeploy so production picks it up. The hosted app uses the same quiz logic and schema as the local app. [Vercel CLI deployment](https://vercel.com/docs/projects/deploy-from-cli) · [Vercel environment variables](https://vercel.com/docs/environment-variables)

## What to do in Google AI Studio

Open a new prompt in [Google AI Studio](https://aistudio.google.com/prompts/new_chat). Use a separate prompt for each phase so the results are easy to document.

| Phase | What to run or configure | Evidence to save |
| --- | --- | --- |
| 1. Planning | **Prompt:** “For UN SDG 4, help our group scope a web app that turns pasted STEM lecture notes into five multiple-choice practice questions. Students answer before seeing explanations. Identify a target persona, three user stories, minimum requirements, and constraints for a student-team demo.” | Exact prompt, output, team decisions, and a two-paragraph SDG target statement about your users’ problem and how the app addresses it. |
| 2. Design | Paste [quiz-system.txt](quiz-system.txt) into System instructions and [quiz-schema.json](quiz-schema.json) into Structured output. Select Gemini 3.5 Flash-Lite. Set temperature to **0.3** and Top-P to **0.95** where available. Record the displayed Top-K or note that it was unavailable. Use the request example below to run the configuration. | System instructions, schema, model and parameter screenshot, sample response, and an architecture diagram. |
| 3. Prototype | **Prompt:** “Propose a responsive web interface for pasting lecture notes, waiting for generation, answering five questions one at a time, and reviewing the score and explanations. Include keyboard navigation and clear messages for invalid input.” | Prompt, response, mockup or app screenshots, and the changes your group chose. |
| 4. Implementation | Use **Get code** on the configured prompt if available and save its REST or JavaScript export. **Prompt:** “Outline how a Node.js backend should call Gemini’s streaming REST endpoint with a server-side environment key and structured JSON. How should the browser handle progress, cancellation, and malformed output?” | Studio export, exact prompt, output, and how your group reconciled it with the repository implementation. |
| 5. Testing | Configure the four safety categories in Studio and record the effective settings. The app requests **Block some** (medium and above) for harassment, hate speech, sexually explicit content, and dangerous content. **Prompt:** “Propose a test matrix for a notes-to-quiz app. Include valid notes, brief and repetitive notes, unrelated requests, and an interrupted network connection. Specify the expected response for each.” | Safety screenshot, exact prompt, iteration, and a test matrix of inputs, expected results, actual results, and pass/fail. Run the applicable tests in Studio and repeat them in the app. |

For Phase 2, paste this into the prompt input after configuring system instructions and structured output:

```json
{
  "notes": "Newton’s first law says an object keeps its velocity unless a net external force acts on it. The second law states that net force equals mass times acceleration. At fixed force, more mass means less acceleration. The third law says interacting objects exert equal and opposite forces on each other. These forces act on different objects. Force is measured in newtons."
}
```

A valid result has `status: "ok"` and five distinct questions. Each question has four options, an answer index from zero to three, and an explanation. Try a second run with an unrelated request or insufficient material and check for `status: "needs_notes"`.

Record the exact prompts and real outcomes as you work:

| SDLC phase | Selected SDG | Purpose | Exact AI Studio input | Actual output summary | Team change or decision |
| --- | --- | --- | --- | --- | --- |
|  | 4 · Quality Education |  |  |  |  |

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>Notes, quiz, and review"] <-->|"POST /api/quiz · streamed progress and final quiz"| Server["Node.js server<br/>Input and output validation"]
  Server <-->|"Gemini REST SSE · server-side API key"| Gemini["Gemini<br/>System instructions and JSON schema"]
```

The server receives Gemini’s JSON stream and sends progress to the browser. It loads the question view after validation, and the quiz UI displays the solutions after submission. Grading runs in the browser for self-study. The local server binds to loopback. On Vercel, functions handle the same API routes and read the key from the project environment. [Streaming API reference](https://aistudio.google.com/api-reference/generate-content/stream-generate-content) · [Structured output guide](https://aistudio.google.com/docs/structured-output)
