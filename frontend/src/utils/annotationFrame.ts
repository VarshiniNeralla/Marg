/**
 * Where a drawing is pinned on a 360 photo.
 *
 * The sphere viewer reports positions in its WORLD frame, which includes the rotation the viewer applies to the
 * picture (the photo's own pose: heading, pitch, roll). Two viewers can show the same photo with a different pose
 * (the stitch data is not loaded yet, or differs between captures), and then a spot saved in world coordinates lands
 * somewhere else on the picture.
 *
 * So drawings are saved in the IMAGE frame instead: a point is (u, v), the fraction across and down the picture
 * itself (0..1). It names a pixel of the photo, whatever pose or starting view a viewer uses. The viewer's own
 * texture functions convert between the two frames.
 *
 * Kept free of React so it is unit-tested with a stand-in viewer.
 */
import type { Pt } from './annotationGeometry';

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** The part of the sphere viewer this file uses. */
export interface FrameViewer {
  dataHelper: {
    sphericalCoordsToTextureCoords(p: { yaw: number; pitch: number }): { textureX?: number; textureY?: number };
    textureCoordsToSphericalCoords(p: { textureX: number; textureY: number }): { yaw: number; pitch: number };
  };
  state: { textureData?: { panoData?: { fullWidth: number; fullHeight?: number } } };
}

function size(viewer: FrameViewer): { w: number; h: number } | null {
  const d = viewer.state?.textureData?.panoData;
  if (!d || !(d.fullWidth > 0)) return null;
  // an equirectangular picture is twice as wide as it is tall unless the viewer says otherwise
  return { w: d.fullWidth, h: d.fullHeight && d.fullHeight > 0 ? d.fullHeight : d.fullWidth / 2 };
}

/** A viewer-world spot (yaw, pitch in degrees) as a spot on the picture (u, v). Null while no picture is loaded. */
export function worldToImage(viewer: FrameViewer, world: Pt): Pt | null {
  const s = size(viewer);
  if (!s) return null;
  try {
    const t = viewer.dataHelper.sphericalCoordsToTextureCoords({ yaw: world[0] * RAD, pitch: world[1] * RAD });
    if (typeof t.textureX !== 'number' || typeof t.textureY !== 'number') return null;
    const u = t.textureX / s.w;
    const v = t.textureY / s.h;
    return Number.isFinite(u) && Number.isFinite(v) ? [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))] : null;
  } catch { return null; }
}

/** A spot on the picture (u, v) as a viewer-world spot (yaw, pitch in degrees). Null while no picture is loaded. */
export function imageToWorld(viewer: FrameViewer, image: Pt): Pt | null {
  const s = size(viewer);
  if (!s) return null;
  try {
    const c = viewer.dataHelper.textureCoordsToSphericalCoords({ textureX: image[0] * s.w, textureY: image[1] * s.h });
    return Number.isFinite(c.yaw) && Number.isFinite(c.pitch) ? [c.yaw * DEG, c.pitch * DEG] : null;
  } catch { return null; }
}
