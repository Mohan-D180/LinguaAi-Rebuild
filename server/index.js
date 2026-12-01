import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { createRealtime, rawSql } from '@neon/realtime/server';
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODEL, generateWithModelFallback, getModelCandidates } from './model-fallback.js';
import { selectEnabledGeminiModels } from './neon-ai-gateway.js';
import { CORRECTION_CATEGORIES, parseTutorResponse } from './tutor-response.js';
import { ensureSchemaReady, getPool, pool, withTransaction } from './db.js';

const app = express();
const port = Number(process.env.PORT || 4000);
const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
const jwtSecret = process.env.JWT_SECRET || 'local-development-only-change-this-secret';
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const modelCandidates = getModelCandidates(
  process.env.GEMINI_MODEL || DEFAULT_MODEL,
  (process.env.GEMINI_FALLBACK_MODELS || DEFAULT_FALLBACK_MODELS.join(',')).split(','),
);
const model = modelCandidates[0];
const gatewayBaseUrl = process.env.NEON_AI_GATEWAY_BASE_URL?.replace(/\/+$/, '');
const gatewayToken = process.env.NEON_AI_GATEWAY_TOKEN;
const gatewayAi = gatewayBaseUrl && gatewayToken
  ? new GoogleGenAI({
    apiKey: gatewayToken,
    httpOptions: {
      baseUrl: `${gatewayBaseUrl}/gemini`,
      timeout: 15000,
      retryOptions: { attempts: 1 },
    },
  })
  : null;
const gatewayModelCooldowns = new Map();
let gatewayModelCache = { models: [], expiresAt: 0 };
const databaseName = process.env.DATABASE_URL
  ? decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.split('/').filter(Boolean)[0] || '')
  : '';
const realtime = process.env.NEON_REALTIME_SECRET && process.env.NEON_REALTIME_URL && databaseName
  ? createRealtime({ secret: process.env.NEON_REALTIME_SECRET, db: databaseName })
  : null;

app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(',') || 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));

const directAi = process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'replace_with_your_google_ai_studio_key'
  ? new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 15000, retryOptions: { attempts: 1 } },
  })
  : null;

async function getGatewayModelCandidates() {
  if (!gatewayAi || !gatewayBaseUrl || !gatewayToken) return [];
  if (gatewayModelCache.expiresAt > Date.now()) return gatewayModelCache.models;

  try {
    const response = await fetch(`${gatewayBaseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`Model discovery returned HTTP ${response.status}.`);
    }
    const models = selectEnabledGeminiModels(await response.json(), modelCandidates);
    gatewayModelCache = { models, expiresAt: Date.now() + 60000 };
    if (!models.length) {
      console.warn('Neon AI Gateway has no enabled Gemini models; Google AI Studio will be used if configured.');
    }
    return models;
  } catch (error) {
    console.warn('Neon AI Gateway model discovery failed; Google AI Studio will be used if configured:', error.message);
    gatewayModelCache = { models: [], expiresAt: Date.now() + 10000 };
    return [];
  }
}

async function generateTutorResponse(contents, config) {
  const gatewayModels = await getGatewayModelCandidates();
  if (gatewayAi && gatewayModels.length) {
    try {
      return await generateWithModelFallback(gatewayAi, gatewayModels, contents, config, gatewayModelCooldowns);
    } catch (error) {
      console.warn('Neon AI Gateway generation failed; falling back to Google AI Studio if configured:', error.message);
    }
  }
  if (directAi) {
    return generateWithModelFallback(directAi, modelCandidates, contents, config);
  }
  const error = new Error('No AI models are currently available. Enable Neon AI Gateway models or configure GEMINI_API_KEY.');
  error.code = 'AI_MODELS_UNAVAILABLE';
  throw error;
}

function sendApiError(res, error, context) {
  console.error(`${context}:`, error);
  if (error.code === 'DATABASE_NOT_CONFIGURED') {
    return res.status(503).json({ error: error.message });
  }
  if (error.code === 'DATABASE_SCHEMA_NOT_READY' || error.code === '42P01') {
    return res.status(503).json({ error: 'The database is not initialized. Run npm run migrate and try again.' });
  }
  if (error.code?.startsWith('08') || ['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND'].includes(error.code)) {
    return res.status(503).json({ error: 'The database is temporarily unavailable. Please try again shortly.' });
  }
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

async function prepareDatabase(res) {
  try {
    await ensureSchemaReady();
    return true;
  } catch (error) {
    sendApiError(res, error, 'Database is unavailable');
    return false;
  }
}

function createSessionToken(user) {
  return jwt.sign({ sub: user.id }, jwtSecret, { expiresIn: '7d' });
}

function ensureJwtConfigured(res) {
  if (isProduction && !process.env.JWT_SECRET) {
    res.status(503).json({ error: 'Authentication is not configured. Set JWT_SECRET in the Vercel environment variables.' });
    return false;
  }
  return true;
}

function requireAuth(req, res, next) {
  if (!ensureJwtConfigured(res)) return;
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Please log in to continue.' });
  try {
    const payload = jwt.verify(token, jwtSecret);
    if (typeof payload.sub !== 'string' || !uuidPattern.test(payload.sub)) {
      return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
    }
    req.userId = payload.sub;
    next();
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
  }
}

app.get('/api/health', (_req, res) => {
  const missingConfiguration = [];
  if (!pool) missingConfiguration.push('DATABASE_URL');
  if (isProduction && !process.env.JWT_SECRET) missingConfiguration.push('JWT_SECRET');
  res.status(missingConfiguration.length ? 503 : 200).json({
    status: missingConfiguration.length ? 'configuration_required' : 'ok',
    service: 'linguaai',
    ...(missingConfiguration.length
      ? { error: `Missing required environment variables: ${missingConfiguration.join(', ')}.` }
      : {}),
    model,
    geminiConfigured: Boolean(directAi || gatewayAi),
    aiGatewayConfigured: Boolean(gatewayAi),
    databaseConfigured: Boolean(pool),
    realtimeConfigured: Boolean(realtime),
  });
});

app.post('/api/auth/register', async (req, res) => {
  if (!ensureJwtConfigured(res)) return;
  if (!await prepareDatabase(res)) return;
  try {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const profession = String(req.body?.profession || '').trim();
    const contact = String(req.body?.contact || '').trim();
    const password = String(req.body?.password || '');
    if (!name || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254
      || !profession || profession.length > 120
      || !/^\+?[\d\s().-]{7,40}$/.test(contact)
      || contact.replace(/\D/g, '').length < 7
      || contact.replace(/\D/g, '').length > 20
      || password.length < 10 || password.length > 128) {
      return res.status(400).json({ error: 'Enter your name, email, profession, phone number, and a password of at least 10 characters.' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await getPool().query(
      `INSERT INTO users (id, name, email, profession, contact, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, name, email, profession, contact`,
      [randomUUID(), name, email, profession, contact, passwordHash],
    );
    if (result.rowCount === 0) return res.status(409).json({ error: 'An account with this email already exists.' });
    const user = result.rows[0];
    return res.status(201).json({ token: createSessionToken(user), user });
  } catch (error) {
    return sendApiError(res, error, 'Registration failed');
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (!ensureJwtConfigured(res)) return;
  if (!await prepareDatabase(res)) return;
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const result = await getPool().query(
      'SELECT id, name, email, profession, contact, password_hash FROM users WHERE email = $1',
      [email],
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    const { password_hash: _passwordHash, ...publicUser } = user;
    return res.json({ token: createSessionToken(user), user: publicUser });
  } catch (error) {
    return sendApiError(res, error, 'Login failed');
  }
});

app.get('/api/dashboard', requireAuth, async (req, res) => {
  if (!await prepareDatabase(res)) return;
  try {
    const database = getPool();
    const userId = req.userId;
    const [profileResult, summaryResult, activityResult, grammarResult, mistakesResult] = await Promise.all([
      database.query(
        'SELECT id, name, email, profession, contact FROM users WHERE id = $1',
        [userId],
      ),
      database.query(
        `SELECT
           COUNT(DISTINCT c.id)::int AS conversations,
           COUNT(DISTINCT t.id)::int AS turns,
           COUNT(DISTINCT m.id)::int AS corrections,
           COUNT(DISTINCT m.id) FILTER (WHERE m.mastered)::int AS mastered,
           COUNT(DISTINCT t.id) FILTER (
             WHERE t.id IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM mistakes mm WHERE mm.turn_id = t.id
             )
           )::int AS correction_free_turns,
           (
             SELECT COUNT(DISTINCT created_at::date)::int
             FROM turns
             WHERE user_id = $1 AND created_at >= CURRENT_DATE - INTERVAL '6 days'
           ) AS active_days
         FROM conversations c
         LEFT JOIN turns t ON t.conversation_id = c.id
         LEFT JOIN mistakes m ON m.turn_id = t.id
         WHERE c.user_id = $1`,
        [userId],
      ),
      database.query(
        `WITH days AS (
           SELECT generate_series(CURRENT_DATE - 6, CURRENT_DATE, INTERVAL '1 day')::date AS day
         )
         SELECT days.day::text AS date, TO_CHAR(days.day, 'Dy') AS label, COUNT(t.id)::int AS turns
         FROM days
         LEFT JOIN turns t ON t.user_id = $1 AND t.created_at::date = days.day
         GROUP BY days.day
         ORDER BY days.day`,
        [userId],
      ),
      database.query(
        `SELECT category, COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE mastered)::int AS mastered
         FROM mistakes
         WHERE user_id = $1
         GROUP BY category
         ORDER BY total DESC, category ASC
         LIMIT 8`,
        [userId],
      ),
      database.query(
        `SELECT id, category, original_text AS "originalText",
           corrected_text AS "correctedText", explanation, mastered,
           created_at AS "createdAt"
         FROM mistakes
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 8`,
        [userId],
      ),
    ]);

    if (!profileResult.rowCount) return res.status(404).json({ error: 'Account not found.' });
    const summary = summaryResult.rows[0];
    const turns = summary.turns || 0;
    const corrections = summary.corrections || 0;
    return res.json({
      profile: profileResult.rows[0],
      summary: {
        conversations: summary.conversations,
        turns,
        corrections,
        mastered: summary.mastered,
        activeDays: summary.active_days,
        correctionFreePercent: turns ? Math.round((summary.correction_free_turns / turns) * 100) : 0,
        masteryPercent: corrections ? Math.round((summary.mastered / corrections) * 100) : 0,
      },
      activity: activityResult.rows,
      grammarProgress: grammarResult.rows,
      recentMistakes: mistakesResult.rows,
    });
  } catch (error) {
    return sendApiError(res, error, 'Loading dashboard failed');
  }
});

app.get('/api/dashboard/live-query', requireAuth, async (req, res) => {
  if (!realtime) return res.status(503).json({ error: 'Neon Realtime is not configured.' });
  if (!await prepareDatabase(res)) return;
  try {
    const query = rawSql(
      `SELECT id, created_at
       FROM turns
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 100`,
      [req.userId],
    );
    const sealedQuery = await realtime.seal({ query });
    return res.json({ url: process.env.NEON_REALTIME_URL, query: sealedQuery });
  } catch (error) {
    return sendApiError(res, error, 'Creating live dashboard query failed');
  }
});

app.patch('/api/mistakes/:id', requireAuth, async (req, res) => {
  if (!await prepareDatabase(res)) return;
  if (!uuidPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid mistake id.' });
  if (typeof req.body?.mastered !== 'boolean') return res.status(400).json({ error: 'Mastered status must be true or false.' });
  try {
    const result = await getPool().query(
      `UPDATE mistakes
       SET mastered = $1
       WHERE id = $2 AND user_id = $3
       RETURNING id, mastered`,
      [req.body.mastered, req.params.id, req.userId],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Mistake not found.' });
    return res.json(result.rows[0]);
  } catch (error) {
    return sendApiError(res, error, 'Updating mistake failed');
  }
});

app.post('/api/chat', requireAuth, async (req, res) => {
  if (!await prepareDatabase(res)) return;
  try {
    if (!directAi && !gatewayAi) return res.status(503).json({ error: 'Gemini is not configured.' });
    const message = String(req.body?.message || '').trim();
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-16) : [];
    const language = String(req.body?.language || 'English').slice(0, 40);
    const mode = String(req.body?.mode || 'conversation').slice(0, 40);
    if (!message) return res.status(400).json({ error: 'Message cannot be empty.' });
    if (message.length > 6000) return res.status(413).json({ error: 'Message is too long. Keep it under 6,000 characters.' });

    const requestedConversationId = req.body?.conversationId;
    if (requestedConversationId && !uuidPattern.test(String(requestedConversationId))) {
      return res.status(400).json({ error: 'Invalid conversation id.' });
    }
    if (requestedConversationId) {
      const ownerCheck = await getPool().query(
        'SELECT id FROM conversations WHERE id = $1 AND user_id = $2',
        [requestedConversationId, req.userId],
      );
      if (!ownerCheck.rowCount) return res.status(404).json({ error: 'Conversation not found.' });
    }

    const systemInstruction = `You are LinguaAI, a patient and encouraging ${language} speaking partner and language tutor. The learner's target language is ${language}. Mode: ${mode}. Speak naturally and primarily in ${language}, adapting to the learner's level. Keep the spoken reply concise, conversational, and easy to say aloud. Do not overcorrect. Identify only clear, useful errors in the learner's latest message. Return JSON matching the provided schema: "reply" is the natural spoken tutor response; "corrections" is an array containing category, original, corrected, and concise explanation for each meaningful error. Use only these categories: ${CORRECTION_CATEGORIES.join(', ')}. Return an empty corrections array when there is no meaningful error. Never claim to have heard audio; the browser transcribes speech before sending text.`;
    const contents = [
      ...history.filter((item) => item && ['user', 'model'].includes(item.role) && typeof item.text === 'string')
        .map((item) => ({ role: item.role, parts: [{ text: item.text.slice(0, 6000) }] })),
      { role: 'user', parts: [{ text: message }] },
    ];
    const result = await generateTutorResponse(contents, {
      systemInstruction,
      temperature: 0.75,
      maxOutputTokens: 900,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          reply: { type: 'STRING' },
          corrections: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                category: { type: 'STRING', enum: CORRECTION_CATEGORIES },
                original: { type: 'STRING' },
                corrected: { type: 'STRING' },
                explanation: { type: 'STRING' },
              },
              required: ['category', 'original', 'corrected', 'explanation'],
            },
          },
        },
        required: ['reply', 'corrections'],
      },
    });
    const tutorResponse = parseTutorResponse(result.response.text || '');
    const conversationId = requestedConversationId || randomUUID();

    await withTransaction(async client => {
      if (requestedConversationId) {
        await client.query(
          'UPDATE conversations SET updated_at = NOW() WHERE id = $1 AND user_id = $2',
          [conversationId, req.userId],
        );
      } else {
        await client.query(
          `INSERT INTO conversations (id, user_id, title, language, mode)
           VALUES ($1, $2, $3, $4, $5)`,
          [conversationId, req.userId, message.replace(/\s+/g, ' ').slice(0, 180), language, mode],
        );
      }

      const turnId = randomUUID();
      await client.query(
        `INSERT INTO turns (id, conversation_id, user_id, user_text, assistant_text, model)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [turnId, conversationId, req.userId, message, tutorResponse.reply, result.model],
      );
      for (const correction of tutorResponse.corrections) {
        await client.query(
          `INSERT INTO mistakes (id, turn_id, user_id, category, original_text, corrected_text, explanation)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [randomUUID(), turnId, req.userId, correction.category, correction.original, correction.corrected, correction.explanation],
        );
      }
    });

    return res.json({ ...tutorResponse, model: result.model, conversationId });
  } catch (error) {
    if (error.code === 'DATABASE_NOT_CONFIGURED' || error.code === 'DATABASE_SCHEMA_NOT_READY' || error.code === '42P01'
      || error.code?.startsWith('08') || ['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND'].includes(error.code)) {
      return sendApiError(res, error, 'Saving learning activity failed');
    }
    if (error.code === 'AI_MODELS_UNAVAILABLE') {
      return res.status(503).json({ error: error.message });
    }
    console.error('Gemini request failed:', error);
    const status = error.status === 429 ? 429 : error.name?.toLowerCase().includes('timeout') ? 504 : 502;
    const errorMessage = status === 429
      ? 'All configured Gemini models are busy or quota-limited. Try again shortly.'
      : status === 504
        ? 'Gemini timed out across the available models. Please retry.'
        : 'Gemini could not complete this response. Check model access and try again.';
    return res.status(status).json({ error: errorMessage });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export default app;

if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'test') {
  app.listen(port, '0.0.0.0', () => {
    console.log(`LinguaAI API listening on http://localhost:${port}`);
    console.log(`Gemini configured: ${Boolean(directAi || gatewayAi)} | Neon AI Gateway: ${Boolean(gatewayAi)} | Models: ${modelCandidates.join(', ')}`);
  });
}
