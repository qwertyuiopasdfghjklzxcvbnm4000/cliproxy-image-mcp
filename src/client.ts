import type { ProxyConfig } from "./config.js";
import {
  buildOutputPath,
  readLocalImage,
  resolveTargetFormat,
  saveEncodedImage,
  type OutputFormat,
  type SavedImage,
} from "./images.js";
import { detectImageTransport, type ImageTransport } from "./models.js";

export interface GenerateImageParams {
  prompt: string;
  model: string;
  outputPath?: string;
  referenceImages?: string[];
  maskPath?: string;
  aspectRatio?: string;
  imageSize?: string;
  size?: string;
  quality?: "low" | "medium" | "high" | "auto";
  background?: "transparent" | "opaque" | "auto";
  outputFormat?: OutputFormat;
  task?: "UPSCALE" | "SVG_LAYERING";
  n?: number;
}

export interface GenerateImageResult {
  model: string;
  transport: ImageTransport;
  images: SavedImage[];
  textNotes: string[];
  usage?: Record<string, unknown>;
}

interface RawImagePayload {
  bytes: Buffer;
  mimeType: string;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
      images?: Array<{
        image_url?: { url?: string };
        url?: string;
      }>;
    };
  }>;
  usage?: Record<string, unknown>;
}

interface OpenAIImagesResponse {
  data?: Array<{
    b64_json?: string;
    url?: string;
    mime_type?: string;
    revised_prompt?: string;
  }>;
  usage?: Record<string, unknown>;
}

const DATA_URL_RE = /^data:([^;]+);base64,(.+)$/s;

async function decodeUrlOrDataUrl(url: string): Promise<RawImagePayload> {
  const match = DATA_URL_RE.exec(url.trim());
  if (match && match[1] && match[2]) {
    return {
      mimeType: match[1],
      bytes: Buffer.from(match[2], "base64"),
    };
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    throw new Error(`Failed downloading image URL (${res.status})`);
  }
  const arr = await res.arrayBuffer();
  return {
    mimeType: res.headers.get("content-type") ?? "image/png",
    bytes: Buffer.from(arr),
  };
}

async function runChatImageCall(
  config: ProxyConfig,
  params: GenerateImageParams,
  loadedRefs: Array<{ bytes: Buffer; mimeType: string }>,
): Promise<{ payloads: RawImagePayload[]; notes: string[]; usage?: Record<string, unknown> }> {
  const contentParts: Array<Record<string, unknown>> = [];
  for (const ref of loadedRefs) {
    contentParts.push({
      type: "image_url",
      image_url: { url: `data:${ref.mimeType};base64,${ref.bytes.toString("base64")}` },
    });
  }
  contentParts.push({ type: "text", text: params.prompt });

  const imageConfig: Record<string, unknown> = {};
  if (params.aspectRatio) imageConfig.aspect_ratio = params.aspectRatio;
  if (params.imageSize) imageConfig.image_size = params.imageSize;
  else if (params.size) imageConfig.size = params.size;
  if (params.background) imageConfig.background = params.background;
  if (params.task) imageConfig.task = params.task;
  if (params.outputFormat) imageConfig.output_format = params.outputFormat;

  const body: Record<string, unknown> = {
    model: params.model,
    modalities: ["text", "image"],
    messages: [{ role: "user", content: contentParts }],
  };
  if (Object.keys(imageConfig).length > 0) {
    body.image_config = imageConfig;
  }

  const res = await fetch(`${config.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `CLI Proxy chat image request failed (${res.status}) for ${params.model}: ${errText.slice(0, 600)}`,
    );
  }

  const parsed = (await res.json()) as ChatCompletionResponse;
  const payloads: RawImagePayload[] = [];
  const notes: string[] = [];

  for (const choice of parsed.choices ?? []) {
    const msg = choice.message;
    if (!msg) continue;

    for (const img of msg.images ?? []) {
      const url = img.image_url?.url ?? img.url;
      if (url) payloads.push(await decodeUrlOrDataUrl(url));
    }

    if (typeof msg.content === "string" && msg.content.trim()) {
      const inlineMatches = [...msg.content.matchAll(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g)];
      for (const m of inlineMatches) {
        payloads.push(await decodeUrlOrDataUrl(m[0]));
      }
      const cleaned = msg.content.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, "").trim();
      if (cleaned) notes.push(cleaned);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (typeof part !== "object" || part === null) continue;
        const p = part as Record<string, unknown>;
        if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
          notes.push(p.text.trim());
        } else if (p.type === "image_url" && typeof p.image_url === "object" && p.image_url !== null) {
          const url = (p.image_url as Record<string, unknown>).url;
          if (typeof url === "string") payloads.push(await decodeUrlOrDataUrl(url));
        }
      }
    }
  }

  return { payloads, notes, usage: parsed.usage };
}

async function runOpenAIImagesCall(
  config: ProxyConfig,
  params: GenerateImageParams,
  loadedRefs: Array<{ bytes: Buffer; mimeType: string; filename: string }>,
): Promise<{ payloads: RawImagePayload[]; notes: string[]; usage?: Record<string, unknown> }> {
  const isEdit = loadedRefs.length > 0 || Boolean(params.maskPath);
  const url = `${config.baseUrl}${isEdit ? "/v1/images/edits" : "/v1/images/generations"}`;

  let res: Response;
  if (isEdit) {
    const form = new FormData();
    form.append("model", params.model);
    form.append("prompt", params.prompt);
    if (params.size) form.append("size", params.size);
    if (params.quality) form.append("quality", params.quality);
    if (params.background) form.append("background", params.background);
    if (params.outputFormat) form.append("output_format", params.outputFormat);
    if (params.n && params.n > 1) form.append("n", String(params.n));

    const imageField = loadedRefs.length > 1 ? "image[]" : "image";
    for (const ref of loadedRefs) {
      form.append(
        imageField,
        new Blob([new Uint8Array(ref.bytes)], { type: ref.mimeType }),
        ref.filename,
      );
    }

    if (params.maskPath) {
      const mask = await readLocalImage(params.maskPath);
      form.append(
        "mask",
        new Blob([new Uint8Array(mask.bytes)], { type: mask.mimeType }),
        mask.filename,
      );
    }

    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });
  } else {
    const body: Record<string, unknown> = {
      model: params.model,
      prompt: params.prompt,
    };
    if (params.size) body.size = params.size;
    if (params.quality) body.quality = params.quality;
    if (params.background) body.background = params.background;
    if (params.outputFormat) body.output_format = params.outputFormat;
    if (params.n && params.n > 1) body.n = params.n;

    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `CLI Proxy images request failed (${res.status}) for ${params.model}: ${errText.slice(0, 600)}`,
    );
  }

  const parsed = (await res.json()) as OpenAIImagesResponse;
  const payloads: RawImagePayload[] = [];
  const notes: string[] = [];

  for (const item of parsed.data ?? []) {
    if (item.revised_prompt) notes.push(item.revised_prompt);
    if (item.b64_json) {
      payloads.push({
        bytes: Buffer.from(item.b64_json, "base64"),
        mimeType: item.mime_type ?? "image/png",
      });
    } else if (item.url) {
      payloads.push(await decodeUrlOrDataUrl(item.url));
    }
  }

  return { payloads, notes, usage: parsed.usage };
}

/** Generates or edits one or more images via CLI Proxy and writes verified files to disk. */
export async function generateImages(
  config: ProxyConfig,
  params: GenerateImageParams,
): Promise<GenerateImageResult> {
  const transport = detectImageTransport(params.model);
  const loadedRefs = await Promise.all(
    (params.referenceImages ?? []).map((p) => readLocalImage(p)),
  );
  const targetFormat = resolveTargetFormat(params.outputPath, params.outputFormat);
  const count = params.n ?? 1;

  let payloads: RawImagePayload[] = [];
  let notes: string[] = [];
  let usage: Record<string, unknown> | undefined;

  if (transport === "chat") {
    if (count > 1) {
      const runs = await Promise.all(
        Array.from({ length: count }, () => runChatImageCall(config, params, loadedRefs)),
      );
      for (const run of runs) {
        payloads.push(...run.payloads);
        notes.push(...run.notes);
        if (run.usage) usage = run.usage;
      }
    } else {
      const run = await runChatImageCall(config, params, loadedRefs);
      payloads = run.payloads;
      notes = run.notes;
      usage = run.usage;
    }
  } else {
    const run = await runOpenAIImagesCall(config, params, loadedRefs);
    payloads = run.payloads;
    notes = run.notes;
    usage = run.usage;
  }

  if (payloads.length === 0) {
    const hint = notes.length > 0 ? ` Model replied: ${notes.join(" | ")}` : "";
    throw new Error(`Model ${params.model} returned no images.${hint}`);
  }

  const saved: SavedImage[] = [];
  for (let i = 0; i < payloads.length; i++) {
    const payload = payloads[i]!;
    const outFormat = payload.mimeType === "image/svg+xml" ? "svg" : targetFormat;
    const outPath = buildOutputPath(
      config.defaultOutputDir,
      params.outputPath,
      outFormat,
      i,
      payloads.length,
    );
    saved.push(await saveEncodedImage(payload.bytes, payload.mimeType, outPath, targetFormat));
  }

  return {
    model: params.model,
    transport,
    images: saved,
    textNotes: notes,
    usage,
  };
}
