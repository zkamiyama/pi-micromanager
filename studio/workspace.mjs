// Wire the Studio host adapters into the shared workspace service.
import { createWorkspaceService } from "../application/workspace.mjs";
import { nodeOperations } from "./roam-node.mjs";
import { commandTarget } from "./command-target.mjs";
import { readProjectMedia } from "./project-media.mjs";
import { homeSessionId, inHomeSession, reviewedHints, usesHomeTranscript } from "./home-session.mjs";
import { diagnosticHome } from "./diagnostic-home.mjs";
import { searchWorkspace } from "./evidence.mjs";
import { evidenceFor, planControls } from "./supervision.mjs";
import { readHomeImage } from "./home-image.mjs";
import { piCatalog, supportsImages } from "./pi-catalog.mjs";
import { createPiAuth } from "./pi-auth.mjs";
import { modelChoices } from "./model-choices.mjs";
import { agyPlanner } from "./agy.mjs";
import { projectProfile, homeModel } from "./profiles.mjs";
import { batchStore } from "./batches.mjs";
import { localEmbeddings } from "./memory-encoder.mjs";
import { projectMemory } from "./project-memory.mjs";
import { draftStore } from "./drafts.mjs";
import { beginPlannerUsage, routingUsage } from "./planner-usage.mjs";
import { localHost } from "./host.mjs";
export { definition } from "../application/workflow.mjs";

export const { workspace, planWithPi } = createWorkspaceService({
  nodeOperations,
  commandTarget,
  readProjectMedia,
  homeSessionId, inHomeSession, reviewedHints, usesHomeTranscript,
  diagnosticHome,
  searchWorkspace,
  evidenceFor, planControls,
  readHomeImage,
  piCatalog, supportsImages,
  createPiAuth,
  modelChoices,
  agyPlanner,
  projectProfile, homeModel,
  batchStore,
  localEmbeddings,
  projectMemory,
  draftStore,
  beginPlannerUsage, routingUsage,
  localHost,
});
