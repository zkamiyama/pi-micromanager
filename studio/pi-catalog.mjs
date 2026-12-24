import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

// Discovery must not authenticate, read private custom endpoints, broaden
// the host allowlist, or contact any provider.
export const localRuntime = () => ModelRuntime.create({
  credentials: new InMemoryCredentialStore(),
  modelsPath: null,
  allowModelNetwork: false,
  refreshOnCreate: false,
});
export async function supportsImages({ provider, model }) {
  const selected = (await localRuntime()).getModel(provider, model);
  return selected?.input?.includes("image") === true;
}
let snapshot;
export async function piCatalog() {
  if (!snapshot)
    snapshot = localRuntime()
      .then((runtime) =>
        runtime
          .getProviders()
          .map(({ id }) => ({
            provider: id,
            models: runtime
              .getModels(id)
              .map((m) => m.id)
              .sort(),
          }))
          .filter((item) => item.models.length)
          .sort((a, b) => a.provider.localeCompare(b.provider)),
      )
      .catch(() => {
        snapshot = undefined;
        throw Error("Could not load the local Pi catalog");
      });
  return snapshot;
}
