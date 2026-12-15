#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { generateImages } from "./client.js";
import { loadConfig } from "./config.js";
import { fetchImageModels } from "./models.js";

const server = new McpServer({
  name: "cliproxy-image-gen",
  version: "1.0.0",
});

server.registerTool(
  "list_image_models",
  {
    title: "List CLI Proxy Image Models",
    description:
      "Queries the configured CLI Proxy live and returns every currently available image generation and editing model (for example gemini-nano-banana-3, gemini-3.1-flash-image, gpt-image-2.6, etc.). Call this whenever you want to see newly added image models or pick between providers.",
    inputSchema: {},
  },
  async () => {
    const config = loadConfig();
    const models = await fetchImageModels(config);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              defaultModel: config.defaultModel,
              count: models.length,
              models,
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.registerTool(
  "generate_image",
  {
    title: "Generate or Edit Image via CLI Proxy",
    description:
      "Generates or edits an image through CLI Proxy with a clean, tool-free payload so image models never hit context/token limits. Works with all CLI Proxy image models (call list_image_models to see the live list): gemini-nano-banana-3 (default, great for style-matched sprites & edits), gemini-3.1-flash-image, gpt-image-2.6 / 2.6-flare / 2.6-sunburst, gpt-image-2.5*, gpt-image-2, gpt-image-1.5, and any future image models. Writes verified PNG/WebP/JPEG files directly to output_path and returns their absolute paths and dimensions.",
    inputSchema: {
      prompt: z
        .string()
        .min(1)
        .describe("Detailed image generation or editing prompt."),
      model: z
        .string()
        .optional()
        .describe(
          "Image model ID on CLI Proxy (e.g. 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'gpt-image-2.6'). Defaults to CLIPROXY_DEFAULT_IMAGE_MODEL or 'gemini-nano-banana-3'. Call list_image_models for the live catalog.",
        ),
      output_path: z
        .string()
        .optional()
        .describe(
          "Absolute or working-directory-relative file path to save the image (e.g. './output.png'). If omitted, saves to a temp PNG and returns its path. When n > 1, suffixes -1, -2, etc. before the extension.",
        ),
      reference_images: z
        .array(z.string())
        .optional()
        .describe(
          "Optional local image file paths to attach as style or edit references (e.g. style-approved.png first, scale reference second).",
        ),
      mask_path: z
        .string()
        .optional()
        .describe(
          "Optional local PNG mask path for masked edits on gpt-image-* models.",
        ),
      aspect_ratio: z
        .string()
        .optional()
        .describe(
          "Aspect ratio for Gemini/Nano Banana models (e.g. '1:1', '16:9', '4:3', '3:2').",
        ),
      image_size: z
        .string()
        .optional()
        .describe(
          "Resolution tier or custom WIDTHxHEIGHT for Gemini/Nano Banana models (e.g. '1K', '2K', '4K', '8K', '1920x1080').",
        ),
      size: z
        .string()
        .optional()
        .describe(
          "Pixel dimensions for OpenAI gpt-image-* models (e.g. '1024x1024', '1536x1024', '1024x1536', 'auto').",
        ),
      quality: z
        .enum(["low", "medium", "high", "auto"])
        .optional()
        .describe("Quality preset for OpenAI gpt-image-* models."),
      background: z
        .enum(["transparent", "opaque", "auto"])
        .optional()
        .describe("Background transparency mode when supported by the chosen model."),
      output_format: z
        .enum(["png", "webp", "jpeg"])
        .optional()
        .describe(
          "Output file format written to disk. Defaults to the extension of output_path, or 'png' if unspecified.",
        ),
      task: z
        .enum(["UPSCALE", "SVG_LAYERING"])
        .optional()
        .describe("Optional Nano Banana 3 special task mode."),
      n: z
        .number()
        .int()
        .min(1)
        .max(4)
        .optional()
        .describe("Number of variations to generate (1 to 4, default 1)."),
    },
  },
  async (args) => {
    const config = loadConfig();
    const result = await generateImages(config, {
      prompt: args.prompt,
      model: args.model?.trim() || config.defaultModel,
      outputPath: args.output_path,
      referenceImages: args.reference_images,
      maskPath: args.mask_path,
      aspectRatio: args.aspect_ratio,
      imageSize: args.image_size,
      size: args.size,
      quality: args.quality,
      background: args.background,
      outputFormat: args.output_format,
      task: args.task,
      n: args.n,
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("cliproxy-image-gen MCP server listening on stdio");
}

main().catch((err) => {
  console.error("cliproxy-image-gen MCP fatal error:", err);
  process.exit(1);
});
