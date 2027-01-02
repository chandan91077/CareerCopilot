# CareerCopilot - AI Interview & Coding Preparation Platform

Use the website to create an account, manage your profile and download the Windows installer. Authorized administrators can open `/admin`. Questions, microphone and system audio, screen analysis, sharing and watching a stream run in the Windows app.

## How It Works (High Level)

The platform is split into four main parts:

1. `client/` (web portal and separate desktop renderer)
2. `admin/` (admin dashboard)
3. `server/` (Express + MongoDB API)
4. `desktop/` (Electron shell/overlay)

Core runtime flow:

1. User logs in on the client app (`/api/auth`).
2. JWT token is stored in localStorage and sent in `Authorization: Bearer <token>` for protected API calls.
3. In the Windows app under **Settings → Persona**, the user can upload a résumé (`/api/resume/upload`), server parses PDF text, then OpenAI analyzes and stores summary/skills.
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

1. Launch the Windows app and sign in. Use the source menu beside **Transcript** to select **Microphone**, **System audio** or **Mic + system audio**. The slider next to it adjusts the whole overlay from 30% to 100% opacity.
2. Use **Settings → Sound → Test input** for a local meter check. Stop the test before starting live transcription. On Windows, play speech on the active output. A headset helps avoid echo.
3. With everyone's permission, press **Listen** and check for **Live**. Play a spoken question and allow a short pause. The green meter shows input. **Transcript** shows recognized words. **Settings → Speech** controls automatic answers. Switching sources during a live session restarts capture on the selected source. Changing the microphone device, language or pause length stops capture.
4. **Analyze** or **Ctrl + Enter** previews one screenshot. Choose a model and press **Send** to upload that image or **Esc** to discard it. If analysis fails, **Retry screenshot** resends the same capture using the current model. The most recent failed request is kept in memory until the next question or session reset. Sharing and listening have separate stop controls. Hiding the overlay keeps both running.

### Speech and overlay controls

- Choose **Microphone**, select your input device in **Settings → Sound** and check the input meter. Under **Speech**, choose **English** for short English questions or **Auto-detect** if you switch languages. Edit **Technical terms** for names and acronyms. This list accompanies audio sent to the transcription provider for this session.
- With Groq configured, **Higher accuracy** opts into the full Whisper V3 model. It can cost more than the default Turbo model.
- Turn off **Answer spoken questions automatically** to check and correct the transcript in the question box before sending. Use **Transcript → Edit and ask** for another phrase. With automatic answers enabled, use **Edit question** on a spoken answer to correct and resubmit it.
- **Pause** stops audio capture and finishes transcribing the last recorded phrase. Clearing the session cancels pending requests. The top-left **×** opens a quit confirmation. **−** hides the desktop app while the session continues.
- **Copy code** copies just that snippet, including indentation, without the explanation or Markdown fences.

### Interview answer length

Choose **Short**, **Medium** or **Long** beside the model menu or under **Settings → Style → Answer length**. The choice is saved on this device and applies to typed questions, spoken questions and screenshots. **Font size** changes only the text on screen.

- **Short** is the default for new users. It asks for one or two spoken sentences, up to 40 words. Expand **Code** separately for coding questions.
- **Medium** asks for 60–100 words with an example. **Long** asks for 150–250 words with more detail. Actual responses vary by model.
- **Show full answer** expands an overlong response locally. **Copy all** includes the entire response and code. To generate a different version, change the length and press **Rewrite** beside the question. This sends the question and previous explanation to the selected model, keeps the original in history and does not upload the screenshot again.

### Assistant provider configuration

Configure keys on the backend only. On Render, use the service's **Environment** settings and deploy the updated server. For local development, use `server/.env` and restart the server. Each provider is optional.

| Bottom menu | Server key | Optional model override |
| --- | --- | --- |
| GPT | `OPENAI_API_KEY` | `OPENAI_MODEL` |
| Claude | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` |
| Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` |
| Groq | `GROQ_API_KEY` | `GROQ_MODEL` and `GROQ_VISION_MODEL` |

- **Auto** can try another configured provider. Choosing a provider restricts typed questions, transcribed questions and screenshots to that provider. Select an image-capable model for screenshots. The menu indicates configured keys. A provider may still reject a key or hit a quota.
- Audio transcription is separate. It uses Groq Whisper first, then OpenAI Whisper. When neither key is set, a Gemini key enables WAV transcription. Claude alone supports answers and screenshots and requires a separate speech provider for listening.
- Deploy the server and restart the client after changing configuration. On a previous server version, choose **Auto** for screenshots. No provider secrets belong in Vite, desktop settings or Git.

### Audio troubleshooting

- If the meter stays flat, check the selected input and Windows **Privacy & security → Microphone → Let desktop apps access your microphone**. For system sound, play audio on your output device.
- A moving meter with a transcription error indicates that capture is working. Check the API URL, provider key, quota and server connection. The local input test does not call the provider.
- During browser development, Vite proxies `/api` and `/socket.io` to port 5000. Production builds use `VITE_API_URL` or the existing hosted API. For a local Windows build, run `$env:VITE_API_URL="http://127.0.0.1:5000"` in PowerShell before building the client. Rebuild the desktop installer after changes to the client or Electron.

### Screen sharing

- In the Windows app, use **Share**, select one source, then start sharing. Give the session ID and temporary password privately to one signed-in viewer using **Share → Watch Stream** in their Windows app. The session expires in 60 minutes. Stop sharing to end it earlier. The stream is video only. Windows remote control requires the presenter to grant it per viewer. It controls the entire desktop, so leave it off unless you trust the viewer.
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

On a Windows device, check the meter for all three modes separately. Start a share and use a second signed-in Windows app as the viewer, pause and resume audio, disconnect the viewer and rejoin, then stop the share. Check that sharing stops on the viewer and that live captions stop on pause.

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

The web dashboard runs on port 5173. Use `npm run dev` for the website and `npm --prefix ../desktop run electron` for the desktop app. The Electron launcher starts Vite in desktop mode on a free local port.

### Web and desktop deployment

- On Vercel, use root `client`, build command `npm run build` and output `dist`. Keep the SPA rewrite for bookmarked routes such as `/admin/users`. Old links to `/assistant`, `/screen-share` and `/screen-share/view` return to the dashboard or sign-in. The web build excludes the live tools.
- On Render, use root `server`, build command `npm ci && npm run build` and start command `npm start`. A stale API or an HTML response from a misconfigured API URL can cause the admin panel to show a retry message. Check `VITE_API_URL` and the server build, then retry.
- Set `VITE_DESKTOP_DOWNLOAD_URL` before building the website to override the default GitHub Releases download. Publish the rebuilt installer with the asset name `CareerCopilotSetup.exe` in the latest release before directing users to it.
- The assistant routes, sharing routes and signalling namespace check for a local Electron renderer. This blocks ordinary browser clients, including cached web builds. Origin and user-agent headers can be imitated. Keep the account checks and session tickets enabled. A reverse proxy must preserve these headers.

### 3. Admin dashboard and user management

1. Deploy the web client and rebuild the server from source (`npm run build` in `server` before `npm start`). Sign in on the website with your own existing account. In **Settings**, copy the **Account ID**. If the profile is missing, use that account's `users._id` in MongoDB.
2. In the backend environment (Render or `server/.env`), set `ADMIN_OWNER_ID` to that single 24-character ID. For Compose, use the root `.env`. Keep a stable private `JWT_SECRET` on the server. You can also configure a separate private `JWT_REFRESH_SECRET`. Do not put these settings in the client.
3. Restart the backend, sign out and sign in again. Open **Admin Dashboard** or `/admin/users`. Check for the Owner badge. `node server/create_admin.js` optionally checks the configured account without writing to the database.
4. Review existing admin roles after updating. Previously assigned roles remain in MongoDB. Rotate any password used by the old setup script and revoke unneeded admin access. Sign-in no longer grants privileges based on an email address.

| Role | Permissions |
| --- | --- |
| User | Own workspace only. No admin access. |
| Admin | View overview, user list, activity and AI prompts. Search and filter users. Suspend or reactivate ordinary accounts. |
| Owner | All admin permissions, plus assign or remove admin roles, manage plan access and email verification, revoke sessions, archive or restore accounts, and edit AI prompts. |

Under **Users**, select a count to open that group. Current users excludes the archive. Search by email or full account ID. Combine the role, plan, status and verification filters and sort by join date or email. **Reset** clears the filters.

Open **Manage** for account controls or use the history icon for the selected account's last 100 admin changes. **View** identifies a protected account. Confirm each change before saving. Your own account and the owner are protected. Remove admin access before suspending an admin or changing their plan. Role changes and suspension invalidate previous sessions. The assistant requires sign-in and a working database for its account checks.

- **Sign out all** invalidates existing sessions on the next protected request and ends hosted shares. The user can sign in again.
- **Verify email** is a manual override. Independently confirm control of the mailbox first. Entering the address confirms the target and does not send a verification message.
- **Archive** blocks access and retains records. Type the account email to confirm. To reverse this, choose **Archived → Manage → Restore**, then **Suspended → Manage → Reactivate** when sign-in should resume.
- Under **Plan access**, choose Free, Basic, Premium or **Use subscription** and select **Change plan**. A manual plan changes the account tier and blocks new checkouts until **Use subscription** is restored. These actions do not charge, refund, cancel existing billing, or create usage quotas. **Activity** shows the last 100 logged admin changes.

The main website includes the admin console. To run the separate admin app locally, install its dependencies and launch it on port 5174 from the repository root.

```bash
npm --prefix admin ci
npm --prefix admin run dev
```

Both dev servers proxy to the local backend on port 5000. For a hosted API, set `VITE_API_URL` to the public backend origin before starting Vite or building the app. The standalone admin app can use `VITE_MAIN_APP_URL` to link back to the main website.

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

### 3. Generate the Windows desktop installer

Close CareerCopilot. In Windows PowerShell, run these commands one at a time from the repository root. If your terminal is already in `desktop`, use `cd ..` first. Set the public API origin to your deployed server and keep provider keys on the backend.

```powershell
$env:VITE_API_URL = "https://careercopilot-hu7q.onrender.com"
npm --prefix client ci
npm --prefix desktop ci
npm --prefix desktop run dist
Get-Item .\desktop\release\CareerCopilotSetup.exe
```

Stop if any command fails. The `predist` script runs `npm --prefix client run build:desktop` from the project root automatically. Electron Builder bundles `client/dist-desktop` into the Windows NSIS installer. Rebuild the installer after changing the interface or API origin. The installed app serves its own UI without a separate Vite process. It still needs the deployed backend for sign-in and AI features.

The existing `postdist` step also replaces the **local** copy at `server/public/downloads/CareerCopilotSetup.exe`. Building the installer does not deploy the server or website.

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
5. Sign in with your web account. Try a typed question or use **Settings → Sound** to test your audio.
