# CareerCopilot - AI Interview & Coding Preparation Platform

CareerCopilot is a full-stack, monorepo platform designed to help candidates practice interviews, audit resumes against Job Descriptions, solve algorithm tasks using an integrated code sandbox editor, practice STAR behavioral questions, and review detailed grading reports.

## How It Works (High Level)

The platform is split into four main parts:

1. `client/` (candidate web app)
2. `admin/` (admin dashboard)
3. `server/` (Express + MongoDB API)
4. `desktop/` (Electron shell/overlay)

Core runtime flow:

1. User logs in on the client app (`/api/auth`).
2. JWT token is stored in localStorage and sent in `Authorization: Bearer <token>` for protected API calls.
3. User uploads resume (`/api/resume/upload`), server parses PDF text, then OpenAI analyzes and stores summary/skills.
4. User uses practice modules (interview, behavioral, coding, assistant overlay), which call API routes and receive AI feedback.
5. Results are saved in MongoDB (`Interview`, `CodingSession`, `Resume`, etc.) and shown back in UI.

## Question Processing Flow (Detailed)

This section explains exactly how a question moves through the system.

### A) Mock Interview Question Loop

Request path: `client -> /api/interview/start -> /api/interview/answer (repeat)`

1. Start session:

- Client sends category, experience, duration to `POST /interview/start`.
- Server calls `OpenAIService.generateNextQuestion(...)`.
- First question is saved in an `Interview` document with empty answer.

2. Submit answer:

- Client sends `interviewId`, `answerText`, `timeSpentSeconds` to `POST /interview/answer`.
- Server finds current unanswered question.
- Server calls `OpenAIService.evaluateAnswer(question, answer, category)`.
- Score + metrics (technicalAccuracy, communication, grammar, completeness) are stored.

3. Next question or finish:

- If under duration-based question limit, server calls `generateNextQuestion(...)` again with question history (to reduce duplicates).
- Otherwise server computes final aggregate score and feedback summary, marks interview as completed, returns final report.

### B) Behavioral (STAR) Question Evaluation

Request path: `client -> POST /api/interview/behavioral`

1. User picks or enters a behavioral question.
2. User submits answer text.
3. Server calls `OpenAIService.evaluateBehavioralAnswer(question, answer)`.
4. JSON result returned with score, feedback, and STAR-related metrics.

### C) Coding Question Processing

Request paths:

- `GET /api/coding/questions` -> fetch question bank
- `POST /api/coding/run` -> run sample test in sandbox (JS real VM, others mocked)
- `POST /api/coding/submit` -> full test + AI review + save session

Flow:

1. Client loads question and starter template.
2. On Run:

- For JavaScript, server executes code in Node `vm` sandbox with timeout.
- For non-JS languages, server currently returns simulated compiler output.

3. On Submit:

- Server runs all test cases.
- Server calls `OpenAIService.evaluateCodingSolution(...)` for complexity/mistakes/score.
- Combined result saved as `CodingSession` and returned to client.

### D) Real-Time Assistant Question Help

Request paths:

- `POST /api/assistant/transcribe` (audio -> text)
- `POST /api/assistant/ask` (question text -> guidance)
- `POST /api/assistant/analyze-screen` (screen image -> detected question + hints)

Flow:

1. Open **AI Assistant** on the dashboard or launch the Windows desktop app. Start in **Settings → Sound**. Choose **Microphone**, **System audio**, or **Mic + system audio**.
2. Click **Test input** and speak or play sound. This meter works locally without uploading audio. Stop the test, then press **Paused** to start live transcription. Changing the source, microphone, language or pause time stops capture. Start again after the change.
3. For browser audio, use HTTPS or localhost, choose a tab or display in Chrome or Edge, and enable audio in the picker. Windows desktop uses loopback capture. A headset helps avoid echo in combined mode.
4. With permission from everyone involved, use **Live** to send speech for transcription. The app sends mono WAV audio after a pause and splits long speech into segments. **Transcript** contains captions. **Speech** lets you turn off automatic answers or select English, Hindi or automatic detection.
5. **Persona** controls résumé context and session guidelines. **Analyze** or **Ctrl + Enter** previews a screenshot. Press **Send** to upload it or **Esc** to discard it. The app no longer writes debug screenshots. Live sharing and audio have separate stop buttons. Hiding the window does not stop capture.

### Audio configuration and troubleshooting

- Add a real `GROQ_API_KEY` or `OPENAI_API_KEY` in `server/.env` for speech and restart the API. A Gemini key alone can serve text and vision. The **Auto** menu uses configured text providers. A named model restricts the text request to that model.
- If the meter stays flat, check the selected input and Windows **Privacy & security → Microphone → Let desktop apps access your microphone**. For system sound, play audio on your output device. In the browser, reselect a tab with audio if no track is returned.
- A moving meter with a transcription error indicates that capture is working. Check the API URL, provider key, quota and server connection. The local input test does not call the provider.
- During browser development, Vite proxies `/api` and `/socket.io` to port 5000. Production builds use `VITE_API_URL` or the existing hosted API. For a local Windows build, run `$env:VITE_API_URL="http://127.0.0.1:5000"` in PowerShell before building the client. Rebuild the desktop installer after changes to the client or Electron.

### Screen sharing

- Use **Share**, select one source, then start sharing. Give the session ID and temporary password privately to one signed-in viewer using **Watch Stream**. The session expires in 60 minutes. Stop sharing to end it earlier. The stream is video only. Windows remote control requires the presenter to grant it per viewer. It controls the entire desktop, so leave it off unless you trust the viewer.
- Deploy the updated server, client and desktop build together. The signalling server issues session tickets after authentication. Use one server process for this in-memory signalling implementation. Proxy WebSocket and polling requests at `/socket.io/`.
- For networks that block direct WebRTC connectivity, configure `TURN_URLS` (comma-separated TURN URLs) and `TURN_SECRET` on the server for a coturn REST relay. Keep the shared secret out of the client. Without a relay the app attempts direct connectivity using STUN.
- Set a private, stable `JWT_SECRET` before deployment. With no secret the server generates a temporary one and users must sign in again after a restart. Docker Compose reads the server settings from the shell or root `.env`.

### Regression checks

From the repository root after installing client and server dependencies, run

```bash
npm --prefix server run build
npm --prefix client run build
node --test client/tests/*.mjs server/tests/*.cjs desktop/*.test.js
```

On a Windows device, check the meter for all three modes separately. Start a share in another signed-in browser, pause and resume audio, disconnect the viewer and rejoin, then stop the share. Check that sharing stops on the viewer and that live captions stop on pause.

## Current Wiring Status

The API server now mounts all core route groups in `server/src/server.ts`:

- `/api/auth`
- `/api/profile`
- `/api/resume`
- `/api/assistant`
- `/api/interview`
- `/api/coding`
- `/api/payment`
- `/api/admin`

---

## 📂 Project Structure

```
/ai-interview-platform
  ├── /client             # Candidate User portal (React + Vite + Tailwind CSS)
  ├── /admin              # System analytics control dashboard (React + Vite + Tailwind)
  ├── /server             # Core Express API (TypeScript + MongoDB + Socket.IO + Node VM)
  ├── /desktop            # Desktop installer shell configuration (Electron + Builder)
  ├── /shared             # Types and seed problems data library
  ├── docker-compose.yml  # Multi-container local/production setup
  ├── nginx.conf          # Reverse proxy routing for frontend & API paths
  └── ecosystem.config.js # Process management process configurations for VPS
```

---

## 🛠️ Prerequisites

Ensure the following tools are set up locally:

- **Node.js**: `v20.x` or later
- **MongoDB**: `v6.x` or later running on `127.0.0.1:27017`
- **Git**

---

## 🚀 Installation & Local Development

### 1. Core Server APIs Setup

Navigate to the server folder and configure connection keys:

```bash
cd server
npm install
cp .env.example .env
```

Update variables in `.env` (such as `OPENAI_API_KEY` to enable active AI reviews).

Start server API in hot-reload development mode:

```bash
npm run dev
```

_Port mapping: API starts listening on port `5000`._

### 2. Frontend Client Setup

Install dependencies and initiate the client development server:

```bash
cd ../client
npm install
npm run dev
```

_Port mapping: Client dashboard mounts on port `5173`._

### 3. System Admin Dashboard Setup

Install dependencies and run the admin control dashboard:

```bash
cd ../admin
npm install
npm run dev
```

_Port mapping: Admin panel starts on port `5174`._

### 4. Desktop Client Launch (Electron)

From the repository root, run these commands in PowerShell. If an older copy is running, right-click its system tray icon and choose **Quit CareerCopilot** first.

```powershell
cd desktop
npm install
npm run electron
```

The first launch installs missing client dependencies. Each launch starts its own local frontend, prints the assistant URL and opens Electron. Keep the terminal open. If port 5173 is occupied, the launcher selects an available port. Quitting the app stops this frontend.

Desktop development uses the hosted API at `https://careercopilot-hu7q.onrender.com` by default. To use another backend, set `$env:VITE_API_URL="http://127.0.0.1:5000"` to your API address before running `npm run electron`. Set only the public API URL here. Provider keys belong on the server.

The assistant accepts clicks once the login form or assistant has rendered. **Ctrl + /** toggles visibility. If a previous version leaves a blank area blocking clicks, hide it, quit it from the system tray and restart with the commands above. If client installation was interrupted, run `npm --prefix ../client install` from the desktop directory before restarting.

---

## 📦 Production Builds

### 1. Compile Backend REST APIs

```bash
cd server
npm run build
npm start
```

### 2. Build Web Clients

Compile candidate user portal:

```bash
cd client
npm run build
```

Compile admin dashboard panel:

```bash
cd admin
npm run build
```

### 3. Generate Windows Desktop installer (.exe)

To package client assets inside a single native Windows installer:

1. Make sure client assets are compiled (`npm run build` in `/client`).
2. Navigate to the desktop package and run the packaging command:

```bash
cd desktop
npm run dist
```

 This generates the installer in `desktop/release/CareerCopilotSetup.exe`.

---

## 🐳 Docker Deployment

To launch all backend components, databases, React panels, and Nginx proxy in Docker:

```bash
docker-compose up --build -d
```

Access points:

- **Candidate User Portal**: `http://localhost/`
- **System Admin Dashboard**: `http://localhost/admin/`
- **Core APIs**: `http://localhost/api/`

---

## 🪟 Windows Installation Guide (End-User)

1. **Download**: Obtain the compiled `CareerCopilotSetup.exe` from the target distribution server or web dashboard.
2. **Execute**: Double-click `CareerCopilotSetup.exe` to trigger NSIS installation.
3. **Accept**: Approve license arrangements and select target folder paths (creates Desktop & Start menu shortcuts automatically).
4. **Launch**: Launch CareerCopilot from shortcuts.
5. **Practice**: Set up candidate profiles, sync PDF resumes, start mock voice interviews, and solve algorithm sheets!
