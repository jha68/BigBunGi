import largeAssets from "../generated/r2-manifest.json";
import { serveRunner } from "./http.mjs";

export default {
  fetch(request, env) { return serveRunner(request, env, largeAssets); },
};
