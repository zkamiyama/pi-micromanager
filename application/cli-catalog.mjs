// Keep the owner's explicit indexes stable. Never persist SDK objects or keys.
export function withCliModels(config, available) {
  const models = [...config.models];
  const key = (p, m) => JSON.stringify([p, m]);
  const seen = new Set(models.map((x) => key(x.provider, x.model)));
  const additions = [];
  for (const { provider, id } of available) {
    if (provider === "agy" || seen.has(key(provider, id))) continue;
    seen.add(key(provider, id));
    additions.push({ provider, model: id });
  }
  additions.sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  return { ...config, models: models.concat(additions), [cliBase]: config.models };
}
export const cliBase = Symbol("explicit model list");
