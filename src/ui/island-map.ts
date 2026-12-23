// The pictures of an island's map (tools/build_island.py, step maps): the whole at 16 m a pixel, and once zoomed in, the
// blocks in view at 4 m. For src/ui/city-map.ts, which cannot draw the island from its tiles.
import type { IslandIndex } from '../world/island';

type View = [x0: number, z0: number, x1: number, z1: number];
export interface Atlas {
  /** Draws that part of the island onto the canvas, and again as more pictures come. */
  paint(canvas: HTMLCanvasElement, view: View): void;
  zoom: number; // the most the map is enlarged
}

const WIDE = 1600; // pixels of the canvas
const DETAIL = 2.5; // the blocks' pictures come in from this enlargement on

export function createAtlas(base: string, index: IslandIndex & { map?: { blocks: string[]; px: number; far: number } }): Atlas {
  const pictures = new Map<string, HTMLImageElement>(), blocks = new Set(index.map?.blocks ?? []);
  const [bx0, bz0, bx1, bz1] = index.bounds, B = index.block;
  let target: { canvas: HTMLCanvasElement; view: View } | null = null;
  const picture = (name: string) => {
    let img = pictures.get(name);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.onload = () => { if (target) draw(); };
      img.src = `${base}${name}.jpg`;
      pictures.set(name, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  };
  function draw(): void {
    const { canvas, view: [x0, z0, x1, z1] } = target!, g = canvas.getContext('2d')!, k = WIDE / (x1 - x0);
    canvas.width = WIDE;
    canvas.height = Math.round((z1 - z0) * k);
    g.fillStyle = '#84b9c1';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = 'high';
    g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    const whole = picture('map');
    if (whole) g.drawImage(whole, bx0, bz0, bx1 - bx0, bz1 - bz0);
    if ((bx1 - bx0) / (x1 - x0) < DETAIL) return;
    for (let j = Math.floor((z0 - bz0) / B); j <= Math.floor((z1 - bz0) / B); j++) for (let i = Math.floor((x0 - bx0) / B); i <= Math.floor((x1 - bx0) / B); i++) {
      if (!blocks.has(`${i}_${j}`)) continue;
      const img = picture(`map/${i}_${j}`);
      if (img) g.drawImage(img, bx0 + i * B, bz0 + j * B, B, B);
    }
  }
  return {
    zoom: 12,
    paint(canvas, view) {
      target = { canvas, view };
      draw();
    },
  };
}
