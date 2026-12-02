export function orderConfiguredLlmModels(requestedModel: string, configuredModels: unknown): string[] {
  const configured = Array.isArray(configuredModels)
    ? configuredModels
    : String(configuredModels || '').split(/[\n,]/);
  const models = configured.map((model) => String(model || '').trim()).filter(Boolean);
  const requested = String(requestedModel || '').trim();
  return models.includes(requested) ? [requested, ...models.filter((model) => model !== requested)] : models;
}

export function resolveConfiguredLlmModel(requestedModel: string, configuredModels: unknown): string {
  return orderConfiguredLlmModels(requestedModel, configuredModels)[0] || '';
}
