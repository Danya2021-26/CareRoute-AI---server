const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const { JWT_SECRET } = require('../middleware/auth');
const {
  UNRELATED_REFUSAL_MESSAGE,
  validateChatInput,
  detectPromptInjection,
  detectEmergencyLanguage
} = require('../services/aiGuardrails');
const {
  GeminiServiceError,
  getGeminiConfig,
  generateCareRouteChatReply
} = require('../services/geminiService');

function extractOptionalUser(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
  } catch (err) {
    return null;
  }
}

// Public status check (never exposes API keys or secrets)
router.get('/status', (req, res) => {
  const cfg = getGeminiConfig();
  res.json({
    provider: 'google-gemini',
    configured: cfg.configured,
    modelConfigured: cfg.modelExplicitlyConfigured,
    model: cfg.configured ? cfg.model : null
  });
});

// Strict CareRoute AI Assistant Chatbot endpoint (Gemini cloud LLM + backend guardrails)
router.post('/chat', async (req, res) => {
  const validation = validateChatInput(req.body);
  if (!validation.valid) {
    return res.status(400).json({ error: validation.error, code: 'INVALID_INPUT' });
  }

  const { message, history } = validation;
  const userContext = extractOptionalUser(req);
  const emergencyInfo = detectEmergencyLanguage(message);

  // Layer 1: Block prompt injection & secret/system-prompt extraction attempts before LLM call
  if (detectPromptInjection(message)) {
    return res.json({
      reply: UNRELATED_REFUSAL_MESSAGE,
      inScope: false,
      refused: true,
      category: 'prompt_injection',
      urgencyLevel: 'Normal',
      emergencyAlert: false,
      provider: 'guardrail'
    });
  }

  try {
    const result = await generateCareRouteChatReply({
      message,
      history,
      userContext,
      emergencyInfo
    });

    return res.json({
      ...result,
      provider: 'gemini'
    });
  } catch (err) {
    const geminiErr =
      err instanceof GeminiServiceError
        ? err
        : new GeminiServiceError('GEMINI_API_ERROR', 502, 'Gemini AI service error.');

    return res.status(geminiErr.status).json({
      error: geminiErr.message,
      code: geminiErr.code,
      emergencyAlert: emergencyInfo.isEmergency,
      emergencyGuidance: emergencyInfo.isEmergency ? emergencyInfo.emergencyGuidance : undefined
    });
  }
});

module.exports = router;
