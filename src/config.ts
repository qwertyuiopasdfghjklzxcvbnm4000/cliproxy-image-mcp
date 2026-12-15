import os from "node:os";
import path from "node:path";

export interface ProxyConfig {
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  defaultOutputDir: string;
}

const DEFAULT_BASE_URL = "http://127.0.0.1:8317";
const DEFAULT_IMAGE_MODEL = "gemini-nano-banana-3";

/** Reads and normalizes CLI Proxy connection settings from environment variables. */
export function loadConfig(): ProxyConfig {
  const rawBase = (process.env.CLIPROXY_BASE_URL ?? DEFAULT_BASE_URL).trim();
  const baseUrl = rawBase.replace(/\/+$/, "").replace(/\/v1$/, "");
  const apiKey = (
    process.env.CLIPROXY_API_KEY ??
    process.env.CLIPROXY_CLIENT_API_KEY ??
    ""
  ).trim();

  if (!apiKey) {
    throw new Error(
      "Missing CLI Proxy API key. Set CLIPROXY_API_KEY or CLIPROXY_CLIENT_API_KEY in the environment.",
    );
  }

  const defaultModel = (
    process.env.CLIPROXY_DEFAULT_IMAGE_MODEL ?? DEFAULT_IMAGE_MODEL
  ).trim() || DEFAULT_IMAGE_MODEL;

  const defaultOutputDir = (
    process.env.CLIPROXY_IMAGE_OUTPUT_DIR ??
    path.join(os.tmpdir(), "cliproxy-images")
  ).trim();

  return { baseUrl, apiKey, defaultModel, defaultOutputDir };
}
