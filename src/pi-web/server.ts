import {
  PI_WEB_HOST_PI_SESSIONS_CAPABILITY as sessions,
  PI_WEB_HOST_PI_SESSION_EVENTS_CAPABILITY as events,
  PI_WEB_HOST_WORKSPACES_CAPABILITY as workspaces,
} from "@jmfederico/pi-web/server-plugin-api";
import {createControlPlane} from "./control-plane.js";
import {secureControlPlane} from "./secure-control.js";
export default secureControlPlane(createControlPlane({sessions,events,workspaces}));
