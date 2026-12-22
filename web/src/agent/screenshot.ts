// Pictures of the open robot page for the agent's `page_screenshot` tool (#189).

const MAX_WIDTH = 1600;

export interface Screenshot {
  /** Base64, without the `data:` prefix. */
  data: string;
  mimeType: "image/png";
}

/** Draws `source` at most `MAX_WIDTH` wide and encodes it as PNG. */
function encode(source: HTMLCanvasElement): Screenshot {
  let canvas = source;
  if (source.width > MAX_WIDTH) {
    canvas = document.createElement("canvas");
    canvas.width = MAX_WIDTH;
    canvas.height = Math.round((source.height * MAX_WIDTH) / source.width);
    canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  return { data: canvas.toDataURL("image/png").split(",")[1], mimeType: "image/png" };
}

/** `twin`: only the 3D view; `page`: everything the student sees in the window. */
export async function takeScreenshot(target: "page" | "twin"): Promise<Screenshot> {
  if (target === "twin") {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="twin-canvas"] canvas');
    if (!canvas) throw new Error("Open the Robot page first (open_page with subpage robot).");
    return encode(canvas);
  }
  const { toCanvas } = await import("html-to-image");
  return encode(
    await toCanvas(document.body, {
      width: window.innerWidth,
      height: window.innerHeight,
      pixelRatio: 1,
      backgroundColor: getComputedStyle(document.body).backgroundColor,
    }),
  );
}
