// 3D scene component (docs/plans/viewer.md 3.7). Imports nothing from the app.
import "../theme/tokens.css";
import "./scene.css";

export { createSceneView } from "./view";
export { createLegend } from "./legend";
export type { ColourField, Motion, SceneInput, SceneLink, ScenePart, SceneProbe, SceneView } from "./types";
export type { SceneModel, Segment } from "./model";
