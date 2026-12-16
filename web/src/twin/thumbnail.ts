// Renders the twin's thumbnail (the robot's picture on the home page cards).
import * as THREE from "three";
import { modelStore, MAX_THUMBNAIL_BYTES } from "./model-store";
import { THUMBNAIL_SAVED_EVENT } from "./ThumbnailProvider";

const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 240;
/** Size of the square "Set cover photo" capture (#115). */
export const SQUARE_SIZE = { width: 256, height: 256 };

/**
 * Renders `scene` from `camera` at 320 x 240 (or `size`) on a transparent background into an
 * offscreen render target and encodes it as WebP (quality 0.8), or PNG when the
 * browser cannot encode WebP.
 */
export async function renderThumbnail(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, size: { width: number; height: number } = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }): Promise<Blob> {
  const { width: WIDTH, height: HEIGHT } = size;
  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { samples: 4 });
  const prevTarget = gl.getRenderTarget();
  const prevClear = gl.getClearAlpha();
  const prevBackground = scene.background;
  const cam = camera.clone() as THREE.PerspectiveCamera;
  if (cam.isPerspectiveCamera) {
    cam.aspect = WIDTH / HEIGHT;
    cam.updateProjectionMatrix();
  }
  try {
    scene.background = null; // transparent
    gl.setRenderTarget(target);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(scene, cam);
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
    gl.readRenderTargetPixels(target, 0, 0, WIDTH, HEIGHT, pixels);

    // readPixels is bottom-up; flip rows while copying into a 2D canvas for encoding.
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(WIDTH, HEIGHT);
    for (let y = 0; y < HEIGHT; y++) {
      img.data.set(pixels.subarray((HEIGHT - 1 - y) * WIDTH * 4, (HEIGHT - y) * WIDTH * 4), y * WIDTH * 4);
    }
    ctx.putImageData(img, 0, 0);
    return await encode(canvas);
  } finally {
    gl.setRenderTarget(prevTarget);
    gl.setClearAlpha(prevClear);
    scene.background = prevBackground;
    target.dispose();
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** WebP when the browser really produced WebP, otherwise PNG. */
async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  const webp = await toBlob(canvas, "image/webp", 0.8);
  if (webp && webp.type === "image/webp") return webp;
  const png = await toBlob(canvas, "image/png");
  if (!png) throw new Error("Could not encode the thumbnail");
  return png;
}

/** Stores a thumbnail for the robot and tells the home-page cards to refresh. */
export async function saveThumbnail(robotId: string, blob: Blob): Promise<void> {
  if (blob.size > MAX_THUMBNAIL_BYTES) return; // too detailed to keep; the old picture stays
  await modelStore.putThumbnail(robotId, blob);
  window.dispatchEvent(new Event(THUMBNAIL_SAVED_EVENT));
}
