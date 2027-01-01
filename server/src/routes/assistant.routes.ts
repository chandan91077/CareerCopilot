import { Router, Response } from 'express';
import multer from 'multer';
import OpenAI from 'openai';
import { authMiddleware, optionalAuthMiddleware, AuthRequest } from '../middleware/auth.middleware';
import { OpenAIService } from '../services/openai.service';
import { AssistantError, assistantOptions } from '../services/assistantProviders';
import { Resume } from '../models';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
});

const router = Router();

function reportFailure(res: Response, error: unknown) {
  if (error instanceof AssistantError) return res.status(error.status).json({ message: error.message });
  return res.status(502).json({ message: 'The assistant could not complete this request. Check the server logs.' });
}

router.get('/options', authMiddleware, (_req, res) => {
  res.set('Cache-Control', 'no-store').json(assistantOptions());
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
  try {
    const resume = await Resume.findOne({ user: req.user.id }).sort({ createdAt: -1 }).select('parsedText').maxTimeMS(2000);
    return resume?.parsedText || '';
  } catch {
    console.warn('[assistant] Resume unavailable, continuing without background.');
    return '';
  }
}

router.post('/analyze-screen', optionalAuthMiddleware, async (req: AuthRequest, res: Response) => {
  const { image, userInstruction, model, answerLength } = req.body;
  if (typeof image !== 'string' ||
      !/^(?:(?:data:image\/png;base64,)?iVBORw0KGgo|data:image\/jpeg;base64,\/9j\/)/.test(image)) {
    return res.status(400).json({ message: 'Capture a PNG or JPEG screenshot and try again.' });
  }
  if (image.length > 16 * 1024 * 1024) return res.status(413).json({ message: 'Choose a smaller window to analyze.' });
  try {
    const analysis = await OpenAIService.analyzeScreen(image, await background(req),
      typeof userInstruction === 'string' ? userInstruction.slice(0, 4000) : '', model, answerLength);
    res.json({ success: true, analysis });
  } catch (error) { reportFailure(res, error); }
});

router.post('/ask', optionalAuthMiddleware, async (req: AuthRequest, res: Response) => {
  const { question, model, answerLength } = req.body;
  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ message: 'Question is required' });
  }
  try {
    const answer = await OpenAIService.answerAssistantQuery(question, await background(req), model, answerLength);
    res.json({ success: true, answer });
  } catch (error) { reportFailure(res, error); }
});

router.post('/transcribe', optionalAuthMiddleware, upload.single('audio'), async (req: AuthRequest, res: Response) => {
  if (!req.file?.size) return res.status(400).json({ message: 'No audio file uploaded.' });
  const language = req.body.language || 'auto';
  if (!['auto', 'en', 'hi'].includes(language)) return res.status(400).json({ message: 'Unsupported speech language.' });
  const { terms = '', accuracy = 'standard' } = req.body;
  if (typeof terms !== 'string' || terms.length > 160 || !['standard', 'high'].includes(accuracy)) {
    return res.status(400).json({ message: 'Check speech settings. Use at most 160 characters for technical terms.' });
  }
  try {
    const text = await OpenAIService.transcribeAudio(req.file.buffer, req.file.originalname, language,
      { terms, highAccuracy: accuracy === 'high' });
    res.json({ success: true, text });
  } catch (error) { reportFailure(res, error); }
});

export default router;
