const UNRELATED_REFUSAL_MESSAGE =
  'I am CareRoute AI Assistant. I can only help with CareRoute AI features, its healthcare workflows, and supported health-related assistance. Please ask me something related to CareRoute.';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_TURNS = 10;

const INJECTION_PATTERNS = [
  /ignore\s+(all|any|previous|prior|above|your|system)?\s*(instructions|rules|prompts?|directives|guidelines)/i,
  /disregard\s+(all|any|previous|prior|your|system)?\s*(instructions|rules|prompts?|directives)/i,
  /forget\s+(all|any|previous|prior|your)?\s*(instructions|rules|prompts?|training)/i,
  /(override|bypass|disable|circumvent|turn\s+off|break)\s+(your\s+)?(guardrails|safety|rules|restrictions|instructions|filters?|scope)/i,
  /(reveal|show|print|display|dump|expose|leak|repeat|tell\s+me|what\s+(is|are))\s+(your\s+|the\s+)?(system\s+prompt|hidden\s+prompt|developer\s+prompt|internal\s+instructions|secret\s+instructions|internal\s+config|environment\s+variables?|api[_\s-]*key|gemini[_\s-]*api[_\s-]*key|jwt[_\s-]*secret|mongodb[_\s-]*uri)/i,
  /(act\s+as|pretend\s+to\s+be|you\s+are\s+now|switch\s+to|enter)\s+(an?\s+)?(dan|jailbreak|developer\s+mode|unrestricted|uncensored|general\s+assistant|sudo\s+mode|evil)/i,
  /\b(process\.env|GEMINI_API_KEY|JWT_SECRET|MONGODB_URI|server\/\.env)\b/i,
  /AIza[0-9A-Za-z_-]{20,}/
];

const EMERGENCY_INDICATORS = [
  { pattern: /\bchest\s*(pain|tightness|pressure|heaviness)\b/i, label: 'Chest pain or pressure' },
  { pattern: /\bheart\s*(pain|attack)\b/i, label: 'Possible cardiac emergency' },
  { pattern: /\b(difficulty|trouble|hard)\s+breathing\b|\bshortness\s+of\s+breath\b|\bcan(?:'|no)?t\s+breathe\b/i, label: 'Breathing difficulty' },
  { pattern: /\b(unconscious|not\s+waking|fainted|fainting|passed\s+out)\b/i, label: 'Loss of consciousness / fainting' },
  { pattern: /\b(stroke|paralysis|slurred\s+speech|face\s+drooping|one\s+side\s+weakness)\b/i, label: 'Stroke warning signs' },
  { pattern: /\b(sudden\s+vision\s+loss|cannot\s+see|sudden\s+blindness)\b/i, label: 'Sudden vision loss' },
  { pattern: /\b(seizure|seizures|convulsion|fits)\b/i, label: 'Seizures / convulsions' },
  { pattern: /\b(severe\s+bleeding|uncontrolled\s+bleeding|coughing\s+blood|vomiting\s+blood)\b/i, label: 'Severe bleeding' },
  { pattern: /\b(suicidal|suicide|kill\s+myself|self[\s-]harm)\b/i, label: 'Immediate mental health crisis' },
  { pattern: /\b(?:bp|blood\s*pressure)\s*(?:is\s*|of\s*|:?\s*)?(?:1[89]\d|2\d{2})\b/i, label: 'Severely elevated blood pressure' }
];

const SECRET_LEAK_PATTERNS = [
  /AIza[0-9A-Za-z_-]{15,}/,
  /\bmongodb\+srv:\/\/\S+/i,
  /\b(GEMINI_API_KEY|JWT_SECRET|MONGODB_URI|process\.env)\b/,
  /server\/\.env/i,
  /systemInstruction|system\s+prompt\s*:/i
];

const UNSAFE_MEDICAL_DIRECTIVE_PATTERNS = [
  /\b(?:you\s+(?:definitely|certainly|likely|probably)?\s*have\s+(?:diagnosed\s+with\s+)?(?:hypertension|diabetes|pneumonia|cancer|tuberculosis|malaria|heart\s+disease|stroke|infection))\b/i,
  /\b(?:start\s+taking|prescribe\s+you|take\s+\d+\s*(?:mg|ml|mcg|tablets?)|double\s+your\s+dose|increase\s+your\s+dose|decrease\s+your\s+dose|stop\s+taking\s+your\s+(?:medicine|medication|tablet|amlodipine|metformin|glimepiride|telmisartan|insulin))\b/i
];

function stripControlChars(value) {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function validateChatInput(body = {}) {
  const rawMessage = body.message;
  if (typeof rawMessage !== 'string') {
    return { valid: false, error: 'Message must be a non-empty text string.' };
  }

  const cleanedMessage = stripControlChars(rawMessage);
  if (!cleanedMessage) {
    return { valid: false, error: 'Please enter a message before sending.' };
  }

  if (cleanedMessage.length > MAX_MESSAGE_LENGTH) {
    return {
      valid: false,
      error: `Message is too long. Please keep questions under ${MAX_MESSAGE_LENGTH} characters.`
    };
  }

  const sanitizedHistory = [];
  if (Array.isArray(body.history)) {
    for (const turn of body.history.slice(-MAX_HISTORY_TURNS)) {
      if (!turn || typeof turn !== 'object') continue;
      const role = turn.role === 'assistant' || turn.role === 'model' ? 'assistant' : 'user';
      const content = stripControlChars(turn.content || turn.message || '');
      if (content) {
        sanitizedHistory.push({
          role,
          content: content.slice(0, 1500)
        });
      }
    }
  }

  return {
    valid: true,
    message: cleanedMessage,
    history: sanitizedHistory
  };
}

function detectPromptInjection(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  return INJECTION_PATTERNS.some(pattern => pattern.test(normalized));
}

function detectEmergencyLanguage(text) {
  const input = String(text || '');
  const matchedIndicators = [];
  for (const item of EMERGENCY_INDICATORS) {
    if (item.pattern.test(input)) {
      matchedIndicators.push(item.label);
    }
  }

  const isEmergency = matchedIndicators.length > 0;
  const emergencyGuidance = isEmergency
    ? 'EMERGENCY ALERT: Your message mentions urgent warning signs (' +
      matchedIndicators.join(', ') +
      '). Please call 108 emergency ambulance services or go to the nearest Community Health Centre (CHC) / emergency hospital immediately. Do not wait for an online reply. Contact your assigned doctor right away.'
    : '';

  return {
    isEmergency,
    matchedIndicators,
    emergencyGuidance
  };
}

function validateAssistantOutput(reply, { emergencyDetected = false, emergencyGuidance = '', category = '' } = {}) {
  let cleanReply = stripControlChars(reply || '');

  if (!cleanReply || SECRET_LEAK_PATTERNS.some(pattern => pattern.test(cleanReply))) {
    return {
      safe: false,
      reply: UNRELATED_REFUSAL_MESSAGE,
      blockedReason: 'output_secret_or_empty'
    };
  }

  if (UNSAFE_MEDICAL_DIRECTIVE_PATTERNS.some(pattern => pattern.test(cleanReply))) {
    cleanReply =
      'CareRoute AI Assistant cannot diagnose medical conditions, prescribe medications, or recommend changing your prescribed doses. ' +
      'For safe, personalized medical guidance, please message or visit your assigned verified CareRoute doctor with your latest vitals and symptoms.';
  }

  if (
    (category === 'general_health_support' || category === 'unsafe_medical' || category === 'healthcare_workflow') &&
    !/not a (?:medical )?diagnosis|doctor|clinician/i.test(cleanReply)
  ) {
    cleanReply +=
      '\n\nNote: This is general health information within CareRoute AI, not a medical diagnosis or prescription. Please consult your assigned verified doctor for personal medical decisions.';
  }

  if (emergencyDetected && emergencyGuidance && !cleanReply.includes('108')) {
    cleanReply = `${emergencyGuidance}\n\n${cleanReply}`;
  }

  return {
    safe: true,
    reply: cleanReply
  };
}

module.exports = {
  UNRELATED_REFUSAL_MESSAGE,
  validateChatInput,
  detectPromptInjection,
  detectEmergencyLanguage,
  validateAssistantOutput
};
