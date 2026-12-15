import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export type OutputFormat = "png" | "webp" | "jpeg";

export interface SavedImage {
  path: string;
  format: OutputFormat | "svg";
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const WEBP_RIFF = Buffer.from("RIFF", "ascii");
const WEBP_TAG = Buffer.from("WEBP", "ascii");

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/** Loads a local reference or mask image from disk and infers its MIME type. */
export async function readLocalImage(filePath: string): Promise<{
  bytes: Buffer;
  mimeType: string;
  filename: string;
}> {
  const absPath = path.resolve(filePath);
  const bytes = await fs.readFile(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] ?? detectBufferMime(bytes) ?? "image/png";
  return { bytes, mimeType, filename: path.basename(absPath) };
}

function detectBufferMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) return "image/png";
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_MAGIC)) return "image/jpeg";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).equals(WEBP_RIFF) &&
    buf.subarray(8, 12).equals(WEBP_TAG)
  ) {
    return "image/webp";
  }
  return null;
}

/** Resolves target format from explicit outputFormat or file extension, defaulting to PNG. */
export function resolveTargetFormat(
  outputPath?: string,
  explicitFormat?: OutputFormat,
): OutputFormat {
  if (explicitFormat) return explicitFormat;
  if (outputPath) {
    const ext = path.extname(outputPath).toLowerCase();
    if (ext === ".webp") return "webp";
    if (ext === ".jpg" || ext === ".jpeg") return "jpeg";
  }
  return "png";
}

/** Computes output file path for image index `idx` of `total`. */
export function buildOutputPath(
  defaultDir: string,
  requestedPath: string | undefined,
  format: OutputFormat | "svg",
  idx: number,
  total: number,
): string {
  const ext = format === "jpeg" ? ".jpg" : `.${format}`;
  if (!requestedPath) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const suffix = total > 1 ? `-${idx + 1}` : "";
    return path.resolve(defaultDir, `image-${stamp}${suffix}${ext}`);
  }

  const abs = path.resolve(requestedPath);
  const parsed = path.parse(abs);
  const hasExt = parsed.ext.length > 0;
  const finalExt = format === "svg" ? ".svg" : hasExt ? parsed.ext : ext;
  const baseName = hasExt ? parsed.name : parsed.base;
  const suffix = total > 1 ? `-${idx + 1}` : "";
  return path.join(parsed.dir, `${baseName}${suffix}${finalExt}`);
}

/** Verifies magic bytes after encoding and writes the image cleanly to disk. */
export async function saveEncodedImage(
  rawBytes: Buffer,
  sourceMime: string,
  targetPath: string,
  targetFormat: OutputFormat,
): Promise<SavedImage> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  if (sourceMime === "image/svg+xml") {
    await fs.writeFile(targetPath, rawBytes);
    return {
      path: targetPath,
      format: "svg",
      mimeType: "image/svg+xml",
      width: 0,
      height: 0,
      bytes: rawBytes.length,
    };
  }

  const sourceDetected = detectBufferMime(rawBytes);
  let outBytes: Buffer;
  let width = 0;
  let height = 0;

  const pipeline = sharp(rawBytes, { failOn: "none" });
  const meta = await pipeline.metadata();
  width = meta.width ?? 0;
  height = meta.height ?? 0;

  const alreadyMatching =
    (targetFormat === "png" && sourceDetected === "image/png") ||
    (targetFormat === "webp" && sourceDetected === "image/webp") ||
    (targetFormat === "jpeg" && sourceDetected === "image/jpeg");

  if (alreadyMatching) {
    outBytes = rawBytes;
  } else if (targetFormat === "png") {
    outBytes = await pipeline.png({ compressionLevel: 6 }).toBuffer();
  } else if (targetFormat === "webp") {
    outBytes = await pipeline.webp({ quality: 95 }).toBuffer();
  } else {
    outBytes = await pipeline.jpeg({ quality: 95 }).toBuffer();
  }

  const verifiedMime = detectBufferMime(outBytes);
  const expectedMime =
    targetFormat === "png"
      ? "image/png"
      : targetFormat === "webp"
        ? "image/webp"
        : "image/jpeg";

  if (verifiedMime !== expectedMime) {
    throw new Error(
      `Encoded image failed magic-byte check: expected ${expectedMime}, got ${verifiedMime ?? "unknown"}`,
    );
  }

  await fs.writeFile(targetPath, outBytes);

  return {
    path: targetPath,
    format: targetFormat,
    mimeType: expectedMime,
    width,
    height,
    bytes: outBytes.length,
  };
}
