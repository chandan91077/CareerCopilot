import { Router, Response } from 'express';
import multer from 'multer';
import OpenAI from 'openai';
import { authMiddleware, optionalAuthMiddleware, AuthRequest } from '../middleware/auth.middleware';
import { OpenAIService } from '../services/openai.service';
import { Resume } from '../models';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

const router = Router();

function speechConfigured() {
  return !!(process.env.OPENAI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim() || process.env.GROK_API_KEY?.trim());
}

router.get('/options', authMiddleware, (_req, res) => {
  res.json({ models: OpenAIService.assistantModels(), speech: speechConfigured() });
});

// GET /assistant/groq-models - List live active models from Groq
router.get('/groq-models', async (req: AuthRequest, res: Response) => {
  try {
    const groqKey = process.env.GROQ_API_KEY || process.env.GROK_API_KEY;
    if (!groqKey) return res.json({ success: false, message: 'No GROQ_API_KEY found in server env' });
    const client = new OpenAI({ apiKey: groqKey, baseURL: 'https://api.groq.com/openai/v1' });
    const list = await client.models.list();
    return res.json({
      success: true,
      count: list.data.length,
      models: list.data.map((m: any) => ({ id: m.id, active: m.active }))
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Guest requests never use another candidate's resume. A missing database
// should not interrupt transcription or unpersonalised coaching.
async function background(req: AuthRequest) {
  if (!req.user?.id || req.body.useResume === false || Resume.db.readyState !== 1) return '';
  const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 }).select('parsedText');
  return resume?.parsedText || '';
}

router.post('/analyze-screen', optionalAuthMiddleware, async (req: AuthRequest, res: Response) => {
  const { image, userInstruction } = req.body;
  if (typeof image !== 'string' || !/^(?:data:image\/png;base64,)?iVBORw0KGgo/.test(image)) {
    return res.status(400).json({ message: 'No valid PNG received. Capture your screen again.' });
  }
  try {
    const analysis = await OpenAIService.analyzeScreen(image, await background(req),
      typeof userInstruction === 'string' ? userInstruction.slice(0, 4000) : '');
    res.json({ success: true, analysis });
  } catch {
    res.status(502).json({ message: 'Screen analysis failed. Check the vision provider configuration or try again.' });
  }
});

router.post('/ask', optionalAuthMiddleware, async (req: AuthRequest, res: Response) => {
  const { question, model } = req.body;
  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ message: 'Question is required' });
  }
  const models = OpenAIService.assistantModels();
  if (!models.length) return res.status(503).json({ message: 'Configure an AI provider in server/.env to get answers.' });
  if (model && !models.includes(model)) return res.status(400).json({ message: 'Model unavailable. Choose Auto.' });
  try {
    const answer = await OpenAIService.answerAssistantQuery(question, await background(req), model);
    res.json({ success: true, answer });
  } catch {
    res.status(502).json({ message: 'The model could not answer. Try again or select Auto.' });
  }
});

router.post('/transcribe', optionalAuthMiddleware, upload.single('audio'), async (req: AuthRequest, res: Response) => {
  if (!req.file?.size) return res.status(400).json({ message: 'No audio file uploaded.' });
  if (!speechConfigured()) {
    return res.status(503).json({ message: 'Set GROQ_API_KEY or OPENAI_API_KEY in server/.env and restart the server for transcription.' });
  }
  const language = req.body.language || 'auto';
  if (!['auto', 'en', 'hi'].includes(language)) return res.status(400).json({ message: 'Unsupported speech language.' });
  try {
    const text = await OpenAIService.transcribeAudio(req.file.buffer, req.file.originalname, language);
    res.json({ success: true, text });
  } catch (error: any) {
    const status = error?.status;
    const message = status === 429 ? 'Transcription rate limit reached. Wait a moment and try again.'
      : status === 401 || status === 403 ? 'The speech provider rejected its API key. Check the server configuration.'
      : 'The speech provider could not transcribe this audio. Check the connection and retry.';
    res.status(status === 429 ? 429 : 502).json({ message });
  }
});

export default router;
