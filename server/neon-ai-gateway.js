export function selectEnabledGeminiModels(payload, preferredModels = []) {
  if (!Array.isArray(payload?.data)) return [];
  const available = payload.data
    .filter(model => model?.enabled === true && typeof model.id === 'string' && /gemini/i.test(model.id))
    .map(model => model.id);
  const availableSet = new Set(available);
  return [...new Set([...preferredModels.filter(model => availableSet.has(model)), ...available])];
}
