/**
 * Scene-art manifest. Optional illustrated backdrops live in `public/scenes/` and are pulled in by
 * {@link SceneBackdrop} — nothing renders until a file exists, so the game looks identical without
 * them. Filenames: `room-<kind>` (one per RoomKind), `hero`, `shop`, `rest`.
 *
 * @module ui/art/scenes
 */

import type { RoomKind } from '../../game/dungeon/types';

export const SCENE_BASE = '/scenes/';

export type SceneName = `room-${RoomKind}` | 'hero' | 'shop' | 'rest';

/** Absolute URL for a scene image (webp). The file may not exist — {@link SceneBackdrop} handles that. */
export function sceneUrl(name: SceneName): string {
  return `${SCENE_BASE}${name}.webp`;
}

export const roomSceneName = (kind: RoomKind): SceneName => `room-${kind}`;
