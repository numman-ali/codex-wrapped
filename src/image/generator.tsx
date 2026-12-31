import satori from "satori";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import { WrappedTemplate } from "./template";
import { ComparisonTemplate, comparisonCanvas } from "./comparison";
import type { Comparison } from "../comparison";
import type { ReactElement } from "react";
import type { CodexStats } from "../types";
import { loadFonts } from "./fonts";
import { layout } from "./design-tokens";

export interface GeneratedImage {
  /** Full resolution PNG buffer for saving/clipboard */
  fullSize: Buffer;
  /** Scaled PNG buffer for terminal display (75% of full size) */
  displaySize: Buffer;
}

export function generateImage(stats: CodexStats): Promise<GeneratedImage> {
  return render(<WrappedTemplate stats={stats} />, layout.canvas);
}

export function generateComparisonImage(report: Comparison): Promise<GeneratedImage> {
  return render(<ComparisonTemplate report={report} />, comparisonCanvas);
}

let wasmReady: Promise<void> | undefined;

async function render(element: ReactElement, canvas: { width: number; height: number }) {
  await (wasmReady ??= initWasm(Bun.file(resvgWasm).arrayBuffer()));
  const svg = await satori(element, {
    width: canvas.width,
    height: canvas.height,
    fonts: await loadFonts(),
  });

  const [fullSize, displaySize] = [1, 0.75].map((v) => {
    const resvg = new Resvg(svg, {
      fitTo: {
        mode: "zoom",
        value: v,
      },
    });
    return Buffer.from(resvg.render().asPng());
  });

  return { fullSize, displaySize };
}
