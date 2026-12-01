export const CORRECTION_CATEGORIES = [
  'verb_tense',
  'articles',
  'prepositions',
  'word_order',
  'agreement',
  'vocabulary',
  'spelling',
  'other',
];

export function parseTutorResponse(rawText) {
  let value;
  try {
    value = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned an invalid tutoring response.');
  }

  if (!value || typeof value.reply !== 'string' || !value.reply.trim() || !Array.isArray(value.corrections)) {
    throw new Error('Gemini returned an incomplete tutoring response.');
  }

  const corrections = value.corrections.map((item) => {
    if (!item || !CORRECTION_CATEGORIES.includes(item.category)
      || typeof item.original !== 'string'
      || typeof item.corrected !== 'string'
      || typeof item.explanation !== 'string') {
      throw new Error('Gemini returned an invalid grammar correction.');
    }

    return {
      category: item.category,
      original: item.original.trim(),
      corrected: item.corrected.trim(),
      explanation: item.explanation.trim(),
    };
  });

  return { reply: value.reply.trim(), corrections };
}
