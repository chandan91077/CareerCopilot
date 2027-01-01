import OpenAI from 'openai';
import { PromptConfig } from '../models';
import dns from 'dns';

// Ensure IPv4 first on Windows to avoid IPv6 socket timeout/delays
try {
  dns.setDefaultResultOrder('ipv4first');
} catch (_) {}


interface AIClientConfig {
  client: OpenAI;
  model: string;
  visionModel: string;
}

const GROQ_TEXT_FALLBACKS = [
  'llama-3.3-70b-versatile',
  'gemma2-9b-it',
  'llama-3.2-3b-preview',
  'mixtral-8x7b-32768',
  'llama-3.2-1b-preview'
];

let cachedGroqModels: string[] | null = null;
let lastModelFetchTime = 0;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

async function getActiveGroqModels(ai: AIClientConfig): Promise<string[]> {
  const now = Date.now();
  if (cachedGroqModels && cachedGroqModels.length > 0 && (now - lastModelFetchTime < CACHE_TTL_MS)) {
    return cachedGroqModels;
  }

  try {
    const list = await ai.client.models.list();
    const activeTextModels = list.data
      .map((m: any) => m.id)
      .filter((id: string) =>
        !id.includes('whisper') &&
        !id.includes('vision') &&
        !id.includes('guard') &&
        !id.includes('safeguard') &&
        !id.includes('decommissioned')
      );

    if (activeTextModels.length > 0) {
      console.log('[AI-Fallback] Live active Groq text models retrieved:', activeTextModels);
      cachedGroqModels = activeTextModels;
      lastModelFetchTime = now;
      return activeTextModels;
    }
  } catch (err: any) {
    console.warn('[AI-Fallback] Dynamic model list fetch failed, utilizing static fallback list:', err?.message || err);
  }

  return GROQ_TEXT_FALLBACKS;
}

interface ProviderConfig {
  provider: 'openai' | 'gemini' | 'groq';
  client: OpenAI;
  models: string[];
}

function getAllTextProviderConfigs(): ProviderConfig[] {
  const configs: ProviderConfig[] = [];
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = (process.env.GROQ_API_KEY || process.env.GROK_API_KEY)?.trim();

  // Priority 1: Gemini (Ultra-fast, high limits, active models via Google AI Studio OpenAI-compatible endpoint)
  if (geminiKey && geminiKey.length > 0) {
    configs.push({
      provider: 'gemini',
      client: new OpenAI({
        apiKey: geminiKey,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/'
      }),
      models: [process.env.GEMINI_MODEL || 'gemini-flash-latest']
    });
  }

  // Priority 2: OpenAI (Reliable fallback if quota/credits active)
  if (openaiKey && openaiKey.length > 0) {
    configs.push({
      provider: 'openai',
      client: new OpenAI({ apiKey: openaiKey }),
      models: ['gpt-4o-mini', 'gpt-4o']
    });
  }

  // Priority 3: Groq (Open-source fallback)
  if (groqKey && groqKey.length > 0) {
    configs.push({
      provider: 'groq',
      client: new OpenAI({ apiKey: groqKey, baseURL: 'https://api.groq.com/openai/v1' }),
      models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', ...GROQ_TEXT_FALLBACKS]
    });
  }

  return configs;
}

const getOpenAIClient = (): AIClientConfig | null => {
  const providers = getAllTextProviderConfigs();
  if (providers.length === 0) {
    console.warn('[AI-KEY-CHECK] ⚠️ No valid OPENAI_API_KEY, GEMINI_API_KEY or GROQ_API_KEY found in process.env — falling back to deterministic mock service');
    return null;
  }

  const primary = providers[0];
  console.log(`[AI-KEY-CHECK] ✅ Active primary AI provider: ${primary.provider.toUpperCase()} (${primary.models[0]})`);
  return {
    client: primary.client,
    model: primary.models[0],
    visionModel: primary.models[0]
  };
};

async function createChatCompletionWithFallback(
  ai: AIClientConfig,
  payload: any,
  fallbackModels: string[] = GROQ_TEXT_FALLBACKS,
  onlyTheseModels = false
) {
  let modelsToTry: string[];
  const isGroq = ai.client.baseURL?.includes('groq.com');

  if (fallbackModels !== GROQ_TEXT_FALLBACKS) {
    // Caller passed an explicit model list (e.g., vision models) — preserve caller's list and priority order
    modelsToTry = Array.from(new Set(fallbackModels));
  } else {
    let activeFallbacks = fallbackModels;
    if (isGroq) {
      activeFallbacks = await getActiveGroqModels(ai);
    }
    modelsToTry = Array.from(new Set([ai.model, ...activeFallbacks]));
  }

  let lastError: any;
  // 1. Try models on current provider
  for (const modelName of modelsToTry) {
    try {
      console.log(`[AI-Fallback] Attempting model: ${modelName}`);
      let res: any;
      try {
        res = await ai.client.chat.completions.create({ ...payload, model: modelName });
      } catch (firstErr: any) {
        if (payload.response_format && (firstErr?.status === 400 || firstErr?.statusCode === 400) &&
            (firstErr?.message?.includes('response_format') || firstErr?.message?.includes('json_object'))) {
          console.warn(`[AI-Fallback] Model "${modelName}" does not support response_format: json_object. Retrying without response_format...`);
          const { response_format, ...strippedPayload } = payload;
          res = await ai.client.chat.completions.create({ ...strippedPayload, model: modelName });
        } else {
          throw firstErr;
        }
      }
      console.log(`[AI-Fallback] ✅ Success with model: ${modelName}`);
      return res;
    } catch (err: any) {
      lastError = err;
      const status = err?.status || err?.statusCode || 'unknown';
      const msg = err?.message || String(err);
      console.warn(`[AI-Fallback] ❌ Model "${modelName}" failed (status: ${status}, message: ${msg}). Falling back to next model...`);
    }
  }

  if (onlyTheseModels) throw lastError;

  // 2. Cross-provider fallback: If primary provider completely failed, attempt remaining configured providers (OpenAI -> Gemini -> Groq)
  const allProviders = getAllTextProviderConfigs();
  const alternativeProviders = allProviders.filter(p => p.client.apiKey !== ai.client.apiKey);

  for (const altProvider of alternativeProviders) {
    console.warn(`[AI-Fallback] ⚠️ Switching to fallback provider "${altProvider.provider}"...`);
    for (const modelName of altProvider.models) {
      try {
        console.log(`[AI-Fallback] Attempting fallback model: ${modelName} on ${altProvider.provider}`);
        let res: any;
        try {
          res = await altProvider.client.chat.completions.create({ ...payload, model: modelName });
        } catch (firstErr: any) {
          if (payload.response_format && (firstErr?.status === 400 || firstErr?.statusCode === 400) &&
              (firstErr?.message?.includes('response_format') || firstErr?.message?.includes('json_object'))) {
            const { response_format, ...strippedPayload } = payload;
            res = await altProvider.client.chat.completions.create({ ...strippedPayload, model: modelName });
          } else {
            throw firstErr;
          }
        }

        console.log(`[AI-Fallback] ✅ Success with fallback provider "${altProvider.provider}", model: ${modelName}`);
        return res;
      } catch (err: any) {
        lastError = err;
        const status = err?.status || err?.statusCode || 'unknown';
        console.warn(`[AI-Fallback] ❌ Fallback model "${modelName}" on "${altProvider.provider}" failed (status: ${status}): ${err?.message || err}`);
      }
    }
  }

  console.error('[AI-Fallback] ❌ All providers and fallback models failed! Last raw error:', lastError?.message || lastError);
  throw new Error(`AI service temporarily unavailable — all fallback providers failed (${lastError?.message || 'unknown'}).`);
}

// Fallback Mock Responses for development if API key is not present or fails
const mocks = {
  resumeReview: {
    summary: "Senior Software Engineer with solid experience in building scalable web applications. Strong expertise in TypeScript, React, Node.js, and cloud architectures. Demonstrated history of leading small teams and delivering robust code.",
    skills: ["TypeScript", "React", "Node.js", "Express", "MongoDB", "REST APIs", "Docker", "Git"],
    detectedGaps: ["No direct mention of Cloud providers like AWS/GCP in detail", "CI/CD pipeline configuration", "System design scale specifications"],
    suggestedAdditions: ["Add specific AWS services utilized (e.g. S3, EC2, ECS)", "Mention experience with GitHub Actions or Jenkins", "Detail scale of traffic handled in previous projects"]
  },
  compareJD: {
    compareMatchScore: 78,
    missingSkillsMatched: ["Docker", "CI/CD Pipelines", "Redis"],
    suggestions: ["Highlight containerization skills in the projects section", "Incorporate caching technologies such as Redis under backend skills", "Add automated testing methodologies to your summary"]
  },
  codingReview: {
    timeComplexity: "O(N) - Linear time complexity since we iterate through the list exactly once.",
    spaceComplexity: "O(N) - Linear space complexity due to the storing of seen numbers in a Hash Map.",
    betterSolution: "The current hash map lookup solution is optimal. For an unsorted array, it is not possible to perform faster than O(N). Ensure you check for edge cases such as empty input arrays or cases where no solution adds up to the target.",
    mistakesExplanation: "The syntax looks correct. No logical bugs were detected in the core array loop. One minor detail is that the helper array check could return early if target matches.",
    score: 95,
    isPassed: true
  },
  behavioralReview: {
    score: 85,
    feedback: "The answer follows the STAR pattern well. Situation and Task were clearly described. Actions could have been slightly more descriptive regarding personal technical contributions rather than focusing on group actions.",
    metrics: {
      technicalAccuracy: 80,
      communication: 90,
      grammar: 95,
      completeness: 82
    }
  }
};

const DEFAULT_PROMPTS = {
  resume_review: `You are an expert ATS parser and resume coach.
Analyze the following resume text. Output your analysis strictly as JSON matching this format:
{
  "summary": "Professional summary...",
  "skills": ["Skill1", "Skill2"],
  "detectedGaps": ["Gap1", "Gap2"],
  "suggestedAdditions": ["Addition1", "Addition2"]
}`,
  resume_compare: `You are an expert recruiter.
Compare the resume text with the job description text. Output the analysis strictly as JSON matching this format:
{
  "compareMatchScore": 85,
  "missingSkillsMatched": ["Skill1", "Skill2"],
  "suggestions": ["Suggestion1", "Suggestion2"]
}`,
  interview_question: `You are an expert technical interviewer.
Based on the category, experience level, and previous question history, generate the single next best interview question. Do not include any filler text. Return ONLY the question.`,
  answer_evaluator: `You are a strict technical interviewer.
Evaluate the user's answer to the given question. Provide scores and suggestions. Output strictly as JSON matching this format:
{
  "score": 85,
  "feedback": "Detailed overall feedback...",
  "metrics": {
    "technicalAccuracy": 85,
    "communication": 80,
    "grammar": 90,
    "completeness": 85
  }
}`,
  coding_evaluator: `You are a Senior Principal Engineer grading coding interview submissions.
Analyze the problem description, code content, and programming language. Output strictly as JSON matching this format:
{
  "timeComplexity": "O(N) explanation...",
  "spaceComplexity": "O(1) explanation...",
  "betterSolution": "Code block or description of optimal solution...",
  "mistakesExplanation": "Detailed list of syntactic or logical mistakes...",
  "score": 90,
  "isPassed": true
}`
};

async function getSystemPrompt(key: keyof typeof DEFAULT_PROMPTS): Promise<string> {
  try {
    const config = await PromptConfig.findOne({ key });
    if (config) return config.content;
  } catch (err) {
    // Ignore and fallback
  }
  return DEFAULT_PROMPTS[key];
}

interface VisionClientOption {
  provider: 'openai' | 'gemini' | 'groq';
  client: OpenAI;
  models: string[];
}

function getVisionClientOptions(): VisionClientOption[] {
  const options: VisionClientOption[] = [];
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = (process.env.GROQ_API_KEY || process.env.GROK_API_KEY)?.trim();

  // Priority 1: Gemini Vision (Google AI Studio OpenAI-compatible endpoint: ultra-fast, high-resolution OCR, verified active)
  if (geminiKey && geminiKey.length > 0) {
    options.push({
      provider: 'gemini',
      client: new OpenAI({
        apiKey: geminiKey,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/'
      }),
      models: [process.env.GEMINI_MODEL || 'gemini-flash-latest']
    });
  }

  // Priority 2: OpenAI (gpt-4o flagship, with gpt-4o-mini as fallback)
  if (openaiKey && openaiKey.length > 0) {
    options.push({
      provider: 'openai',
      client: new OpenAI({ apiKey: openaiKey }),
      models: ['gpt-4o', 'gpt-4o-mini']
    });
  }

  // Priority 3: Groq (active models from live Groq catalog)
  if (groqKey && groqKey.length > 0) {
    options.push({
      provider: 'groq',
      client: new OpenAI({ apiKey: groqKey, baseURL: 'https://api.groq.com/openai/v1' }),
      models: [process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b']
    });
  }

  return options;
}

export class OpenAIService {
  static async reviewResume(resumeText: string) {
    const ai = getOpenAIClient();
    if (!ai) {
      return mocks.resumeReview;
    }

    try {
      const systemPrompt = await getSystemPrompt('resume_review');
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Resume text:\n${resumeText}` }
        ],
        response_format: { type: 'json_object' }
      }, GROQ_TEXT_FALLBACKS);

      return JSON.parse(response.choices[0].message.content || '{}');
    } catch (err) {
      console.warn('[OpenAIService.reviewResume] AI error, returning fallback parsed resume:', err);
      return mocks.resumeReview;
    }
  }

  static async compareResumeWithJD(resumeText: string, jdText: string) {
    const ai = getOpenAIClient();
    if (!ai) {
      return mocks.compareJD;
    }

    try {
      const systemPrompt = await getSystemPrompt('resume_compare');
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Resume:\n${resumeText}\n\nJob Description:\n${jdText}` }
        ],
        response_format: { type: 'json_object' }
      }, GROQ_TEXT_FALLBACKS);

      return JSON.parse(response.choices[0].message.content || '{}');
    } catch (err) {
      console.warn('[OpenAIService.compareResumeWithJD] AI error, returning fallback comparison:', err);
      return mocks.compareJD;
    }
  }

  static async generateNextQuestion(category: string, experience: string, questionHistory: string[] = []): Promise<string> {
    const ai = getOpenAIClient();
    const defaultQuestions = [
      "What are the differences between SQL and NoSQL databases?",
      "Explain how the Event Loop works in Node.js.",
      "How would you optimize web app performance?",
      "Describe a time when you solved a complex production bug."
    ];

    if (!ai) {
      const unused = defaultQuestions.filter(q => !questionHistory.includes(q));
      return unused.length > 0 ? unused[0] : defaultQuestions[0];
    }

    try {
      const systemPrompt = await getSystemPrompt('interview_question');
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `Category: ${category}\nExperience: ${experience}\nHistory of asked questions: ${JSON.stringify(questionHistory)}`
          }
        ]
      }, GROQ_TEXT_FALLBACKS);

      return response.choices[0].message.content?.trim() || "Can you describe your project experiences?";
    } catch (err) {
      console.warn('[OpenAIService.generateNextQuestion] AI error, returning default question:', err);
      const unused = defaultQuestions.filter(q => !questionHistory.includes(q));
      return unused.length > 0 ? unused[0] : defaultQuestions[0];
    }
  }

  static async evaluateAnswer(question: string, userAnswer: string, category: string) {
    const ai = getOpenAIClient();
    if (!ai) {
      return mocks.behavioralReview;
    }

    try {
      const systemPrompt = await getSystemPrompt('answer_evaluator');
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Question: ${question}\nUser Answer: ${userAnswer}\nCategory: ${category}` }
        ],
        response_format: { type: 'json_object' }
      }, GROQ_TEXT_FALLBACKS);

      return JSON.parse(response.choices[0].message.content || '{}');
    } catch (err) {
      console.warn('[OpenAIService.evaluateAnswer] AI error, returning fallback evaluation:', err);
      return mocks.behavioralReview;
    }
  }

  static async evaluateCodingSolution(questionTitle: string, description: string, code: string, language: string) {
    const ai = getOpenAIClient();
    if (!ai) {
      return mocks.codingReview;
    }

    try {
      const systemPrompt = await getSystemPrompt('coding_evaluator');
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `Question Title: ${questionTitle}\nDescription: ${description}\nLanguage: ${language}\nCode:\n${code}`
          }
        ],
        response_format: { type: 'json_object' }
      }, GROQ_TEXT_FALLBACKS);

      return JSON.parse(response.choices[0].message.content || '{}');
    } catch (err) {
      console.warn('[OpenAIService.evaluateCodingSolution] AI error, returning fallback coding evaluation:', err);
      return mocks.codingReview;
    }
  }

  static async evaluateBehavioralAnswer(question: string, userAnswer: string) {
    const ai = getOpenAIClient();
    if (!ai) {
      return mocks.behavioralReview;
    }

    try {
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          {
            role: 'system',
            content: `You are an expert HR coach specialized in the STAR method (Situation, Task, Action, Result).
Evaluate the user response against the STAR method for behavioral answers. Highlight the rating, score, and constructive tips. Output strictly as JSON:
{
  "score": 88,
  "feedback": "Comprehensive review of STAR method coverage...",
  "metrics": {
    "technicalAccuracy": 85,
    "communication": 90,
    "grammar": 90,
    "completeness": 88
  }
}`
          },
          { role: 'user', content: `Behavioral Question: ${question}\nAnswer: ${userAnswer}` }
        ],
        response_format: { type: 'json_object' }
      }, GROQ_TEXT_FALLBACKS);

      return JSON.parse(response.choices[0].message.content || '{}');
    } catch (err) {
      console.warn('[OpenAIService.evaluateBehavioralAnswer] AI error, returning fallback behavioral review:', err);
      return mocks.behavioralReview;
    }
  }

  static assistantModels() {
    return getAllTextProviderConfigs().map(config => config.models[0]);
  }

  static async analyzeScreen(base64Image: string, resumeText: string, userInstruction?: string) {
    const visionOptions = getVisionClientOptions();
    if (!visionOptions.length) throw new Error('Vision unavailable');
    const cleanBase64 = base64Image.replace(/^data:image\/png;base64,/, '').trim();

    const instructionPrompt = userInstruction && userInstruction.trim().length > 0
      ? `USER TYPED INSTRUCTION: "${userInstruction.trim()}"`
      : 'No specific instruction typed. Provide the full solution and analysis for the exact problem visible on screen.';

    const systemPrompt = `You are a Principal Technical Interviewer and elite Competitive Programmer analyzing a live, high-resolution screen capture image.

MANDATORY ACCURACY & OCR PROTOCOL:
1. READ ALL VISIBLE TEXT IN THE SCREENSHOT EXACTLY:
   - Carefully transcribe the exact problem title (e.g. "LeetCode 75. Sort Colors", "Two Sum"), problem statement, all constraints (e.g., 0 <= nums[i] <= 2, n <= 10^5), examples (Input, Output, Explanation), and any visible pre-existing code editor lines or function signatures.
   - NEVER substitute, guess, or switch to a generic question (e.g., do NOT answer "second largest element" if the screen shows "Sort Colors"). Rely 100% on the visible pixels.

2. STRUCTURED RESPONSE BASED ON QUESTION TYPE:
   A. CODING PROBLEM (LeetCode / HackerRank / Codeforces / Online Assessment):
      - In "questionDetected": State the exact problem title and number visible on screen.
      - In "hint": 
        * Algorithm: State the optimal algorithm / approach (e.g., "Dutch National Flag algorithm (3-way partition)", "Two Pointers with Hash Map", "Monotonic Stack").
        * Logic: Give step-by-step reasoning explaining HOW and WHY the algorithm works.
        * Complexity: Explicitly state Time Complexity (e.g. O(N)) and Space Complexity (e.g. O(1) in-place auxiliary) with clear justification.
      - In "codeSnippet": Output complete, clean, production-ready, bug-free code solving the exact problem. If the user specified a language in USER INSTRUCTION (e.g. Python, Java, C++, JavaScript), write in that language. Otherwise, default to Python 3 or Java. Include the exact function signature shown on screen.
   
   B. MULTIPLE CHOICE QUESTION (MCQ):
      - In "questionDetected": Transcribe the exact question text.
      - In "hint": 
        * State the correct option clearly: "Correct Option: [Option Letter] - [Option Text]".
        * Provide a 2-4 sentence explanation detailing why that option is correct and why the alternatives are incorrect.
      - In "codeSnippet": Leave empty ("") unless the question specifically requires code.

   C. CONCEPTUAL / ARCHITECTURE QUESTION:
      - In "questionDetected": State the concept or system design topic.
      - In "hint": Provide a direct, structured answer covering Definition, Core Architecture/Components, Key Trade-offs, and 3-4 bullet points tailored for an interview.
      - In "codeSnippet": Include code only if relevant or requested.

3. IF SCREEN IS LEGITIMATELY UNREADABLE:
   - If the image contains zero legible text or content, set "questionDetected" to "Screen Unclear" and state what was observed. Never guess.

Output strictly valid JSON matching this schema:
{
  "questionDetected": "Exact problem name or question visible on screen",
  "hint": "Optimal algorithm, step-by-step logic, Time/Space Complexity O(...), or MCQ correct option with justification",
  "codeSnippet": "Complete working solution code for the VISIBLE problem, or empty string if not a coding problem"
}`;

    for (const option of visionOptions) {
      try {
        const dummyConfig: AIClientConfig = {
          client: option.client,
          model: option.models[0],
          visionModel: option.models[0]
        };

        const imageUrlPayload: any = {
          url: `data:image/png;base64,${cleanBase64}`
        };
        // OpenAI detail='high' enables 512x512 multi-tile OCR; other providers expect standard image_url
        if (option.provider === 'openai') {
          imageUrlPayload.detail = 'high';
        }

        const messages = [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `${instructionPrompt}\n\n[Candidate Resume Context for style/background]:\n${resumeText ? resumeText.slice(0, 1000) : 'Standard software engineering profile'}`
              },
              {
                type: 'image_url',
                image_url: imageUrlPayload
              }
            ]
          }
        ];

        const response = await createChatCompletionWithFallback(
          dummyConfig,
          {
            messages,
            response_format: { type: 'json_object' },
            max_tokens: 4096
          },
          option.models,
          true
        );

        const content = response.choices[0]?.message?.content || '{}';
        const parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
        if (typeof parsed.hint !== 'string' || !parsed.hint.trim()) continue;
        return {
          questionDetected: typeof parsed.questionDetected === 'string' ? parsed.questionDetected : '',
          hint: parsed.hint,
          codeSnippet: typeof parsed.codeSnippet === 'string' ? parsed.codeSnippet : ''
        };
      } catch {
        console.warn('[AI-Vision] No usable answer from', option.provider);
      }
    }
    throw new Error('Vision unavailable');
  }

  static async answerAssistantQuery(question: string, resumeText: string, model?: string) {
    const providers = getAllTextProviderConfigs();
    const selected = model ? providers.find(p => p.models[0] === model) : providers[0];
    if (!selected) throw new Error('Model unavailable');
    const ai = { client: selected.client, model: selected.models[0], visionModel: selected.models[0] };
    try {
      const response = await createChatCompletionWithFallback(ai, {
        messages: [
          {
            role: 'system',
            content: `Coach the user through a practice interview. Follow their requested language, tone, role and response length.
For behavioural questions give a natural first-person answer based only on the supplied background. Never invent experience.
For coding questions use the requested programming language, include complete working code and explain complexity and key edge cases.
Return JSON with "text" for the answer and "code" for code only (an empty string for non-coding questions).`
          },
          {
            role: 'user',
            content: `Candidate's Resume:\n${resumeText}\n\nTranscribed Audio/Question:\n${question}`
          }
        ],
        response_format: { type: 'json_object' }
      }, model ? [model] : selected.models, !!model);

      const parsed = JSON.parse(response.choices[0].message.content || '{}');
      if (typeof parsed.text !== 'string' || !parsed.text.trim()) throw new Error('Empty answer');
      return { text: parsed.text, code: typeof parsed.code === 'string' ? parsed.code : '' };
    } catch (err: any) {
      console.error('[OpenAIService.answerAssistantQuery] Live AI generation error:', err?.message || err);
      throw err;
    }
  }

  static async transcribeAudio(audioBuffer: Buffer, filename: string, language = 'auto'): Promise<string> {
    const groqKey = (process.env.GROQ_API_KEY || process.env.GROK_API_KEY)?.trim();
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    const providers = [
      { apiKey: groqKey, baseURL: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
      { apiKey: openaiKey, baseURL: undefined, model: 'whisper-1' },
    ];
    let failure: unknown = new Error('No speech provider configured');
    for (const { apiKey, baseURL, model } of providers) {
      if (!apiKey) continue;
      try {
        const client = new OpenAI({ apiKey, baseURL, timeout: 15000, maxRetries: 0 });
        const result = await client.audio.transcriptions.create({
          file: await OpenAI.toFile(audioBuffer, filename),
          model,
          ...(language === 'auto' ? {} : { language }),
          temperature: 0,
        });
        return result.text.trim();
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
export { DEFAULT_PROMPTS };
