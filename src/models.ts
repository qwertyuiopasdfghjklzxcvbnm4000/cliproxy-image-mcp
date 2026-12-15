import type { ProxyConfig } from "./config.js";

export type ImageTransport = "chat" | "images";

export interface ImageModelEntry {
  id: string;
  ownedBy: string;
  transport: ImageTransport;
  supportsReferenceImages: boolean;
  notes: string;
}

interface RawModelList {
  data?: Array<{
    id?: unknown;
    owned_by?: unknown;
  }>;
}

const IMAGE_MODEL_PATTERN = /(image|banana|imagen|dall-e|flux|recraft|ideogram|seedream)/i;

/** Returns true when a CLI Proxy model ID looks like an image generation or editing model. */
export function isImageModelId(modelId: string): boolean {
  return IMAGE_MODEL_PATTERN.test(modelId);
}

/** Chooses the CLI Proxy route that works for a given image model ID. */
export function detectImageTransport(modelId: string): ImageTransport {
  const lower = modelId.toLowerCase();
  if (lower.includes("gemini") || lower.includes("banana")) {
    return "chat";
  }
  return "images";
}

function describeModel(id: string, ownedBy: string, transport: ImageTransport): string {
  const lower = id.toLowerCase();
  if (lower === "gemini-nano-banana-3") {
    return "Default high-detail Gemini image gen & style-matched editing (supports multiple reference images, aspect_ratio, image_size up to 8K).";
  }
  if (lower.includes("flash-image")) {
    return "Fast Gemini image generation and editing with reference image support.";
  }
  if (lower.startsWith("gpt-image-2.6")) {
    return "Latest OpenAI GPT Image 2.6 generation & editing (supports transparent background, size, quality, mask).";
  }
  if (lower.startsWith("gpt-image-")) {
    return "OpenAI GPT Image generation & editing (supports transparent background, size, quality, mask).";
  }
  if (transport === "chat") {
    return `Multimodal chat-routed image model (${ownedBy || "unknown"}).`;
  }
  return `OpenAI-compatible /v1/images model (${ownedBy || "unknown"}).`;
}

/** Queries CLI Proxy live so newly added image models appear automatically without updating the MCP. */
export async function fetchImageModels(config: ProxyConfig): Promise<ImageModelEntry[]> {
  const res = await fetch(`${config.baseUrl}/v1/models`, {
    headers: { Authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GET /v1/models failed (${res.status}): ${body.slice(0, 400)}`);
  }

  const parsed = (await res.json()) as RawModelList;
  const rows = parsed.data ?? [];

  const entries: ImageModelEntry[] = [];
  for (const row of rows) {
    if (typeof row.id !== "string" || !isImageModelId(row.id)) continue;
    const ownedBy = typeof row.owned_by === "string" ? row.owned_by : "unknown";
    const transport = detectImageTransport(row.id);
    entries.push({
      id: row.id,
      ownedBy,
      transport,
      supportsReferenceImages: true,
      notes: describeModel(row.id, ownedBy, transport),
    });
  }

  return entries.sort((a, b) => a.id.localeCompare(b.id));
}
