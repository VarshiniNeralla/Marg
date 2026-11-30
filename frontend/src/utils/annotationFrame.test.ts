import { describe, expect, it } from 'vitest';
import { imageToWorld, worldToImage, type FrameViewer } from './annotationFrame';

const W = 4096;
const H = 2048;
const TAU = Math.PI * 2;

/** A stand-in sphere viewer that shows the picture turned by `heading` degrees, like the viewer's pose correction. */
function viewer(headingDeg: number, loaded = true): FrameViewer {
  const turn = (headingDeg * Math.PI) / 180;
  const wrap = (a: number) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return {
    state: { textureData: loaded ? { panoData: { fullWidth: W, fullHeight: H } } : undefined },
    dataHelper: {
      // the same equirectangular maths as Photo Sphere Viewer, then the pose turn
      textureCoordsToSphericalCoords: ({ textureX, textureY }) => {
        const rx = (textureX / W) * TAU;
        const yaw = rx >= Math.PI ? rx - Math.PI : rx + Math.PI;
        return { yaw: wrap(yaw + turn), pitch: Math.PI / 2 - (textureY / H) * Math.PI };
      },
      sphericalCoordsToTextureCoords: ({ yaw, pitch }) => {
        const y = wrap(yaw - turn);
        const yawPos = y < 0 ? y + TAU : y;
        const rel = (yawPos / TAU) * W;
        return {
          textureX: Math.round(yawPos < Math.PI ? rel + W / 2 : rel - W / 2),
          textureY: Math.round(H / 2 - (pitch / Math.PI) * H),
        };
      },
    },
  };
}

describe('annotation frame', () => {
  it('a spot on the picture survives the round trip through the viewer', () => {
    const v = viewer(37);
    const world = imageToWorld(v, [0.3, 0.4])!;
    const back = worldToImage(v, world)!;
    expect(back[0]).toBeCloseTo(0.3, 3);
    expect(back[1]).toBeCloseTo(0.4, 3);
  });

  it('the same spot of the picture is saved the same whatever pose the viewer uses', () => {
    // Two viewers show the same photo turned differently (for example one has not loaded the stitch pose yet).
    const a = viewer(0);
    const b = viewer(52);
    const worldA = imageToWorld(a, [0.3, 0.4])!;
    const worldB = imageToWorld(b, [0.3, 0.4])!;
    expect(Math.abs(worldA[0] - worldB[0])).toBeGreaterThan(40); // the viewer frames differ...
    // ...but a drawing made in either viewer lands on the same picture position
    const savedByA = worldToImage(a, worldA)!;
    const savedByB = worldToImage(b, worldB)!;
    expect(savedByA[0]).toBeCloseTo(savedByB[0], 3);
    expect(savedByA[1]).toBeCloseTo(savedByB[1], 3);
    // and shown in the other viewer it is drawn over the same pixel
    const shownInB = imageToWorld(b, savedByA)!;
    expect(shownInB[0]).toBeCloseTo(worldB[0], 1);
    expect(shownInB[1]).toBeCloseTo(worldB[1], 1);
  });

  it('is null while no picture is loaded', () => {
    const v = viewer(0, false);
    expect(worldToImage(v, [10, 10])).toBeNull();
    expect(imageToWorld(v, [0.5, 0.5])).toBeNull();
  });

  it('never throws when the viewer cannot convert', () => {
    const v = viewer(0);
    v.dataHelper.sphericalCoordsToTextureCoords = () => { throw new Error('no texture'); };
    expect(worldToImage(v, [0, 0])).toBeNull();
  });
});
