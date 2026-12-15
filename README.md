# cliproxy-image-mcp

A local MCP server for generating and editing images through [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI).

It checks your CLIProxyAPI server for whatever image models you have available (Gemini, Nano Banana, GPT Image, and others), sends clean requests without extra chat history, verifies the returned files with `sharp`, and saves them directly to disk as PNG, WebP, or JPEG.

## Requirements

- Node.js 20 or newer
- `pnpm` (or `npm`)
- A running CLIProxyAPI server and its API key

## Install

Give this repo URL to your coding agent along with your CLIProxyAPI URL and API key, or run these steps directly:

```sh
git clone https://github.com/qwertyuiopasdfghjklzxcvbnm4000/cliproxy-image-mcp.git
cd cliproxy-image-mcp
pnpm install
pnpm build
```

Then register `dist/index.js` as a stdio MCP server in your MCP client config:

```json
{
  "mcpServers": {
    "cliproxy-image-gen": {
      "command": "node",
      "args": ["/absolute/path/to/cliproxy-image-mcp/dist/index.js"],
      "env": {
        "CLIPROXY_BASE_URL": "http://127.0.0.1:8317",
        "CLIPROXY_API_KEY": "your-cliproxy-api-key"
      }
    }
  }
}
```

You can also run it directly from GitHub with `npx` without cloning:

```json
{
  "mcpServers": {
    "cliproxy-image-gen": {
      "command": "npx",
      "args": ["-y", "github:qwertyuiopasdfghjklzxcvbnm4000/cliproxy-image-mcp"],
      "env": {
        "CLIPROXY_BASE_URL": "http://127.0.0.1:8317",
        "CLIPROXY_API_KEY": "your-cliproxy-api-key"
      }
    }
  }
}
```

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CLIPROXY_API_KEY` | Yes | - | Your CLIProxyAPI key (`CLIPROXY_CLIENT_API_KEY` also works). |
| `CLIPROXY_BASE_URL` | No | `http://127.0.0.1:8317` | Base URL of your CLIProxyAPI server. |
| `CLIPROXY_DEFAULT_IMAGE_MODEL` | No | `gemini-nano-banana-3` | Default model when `model` is omitted. |
| `CLIPROXY_IMAGE_OUTPUT_DIR` | No | `<system temp>/cliproxy-images` | Folder used when `output_path` is omitted. |

## Tools

### `list_image_models`

Fetches `/v1/models` from your CLIProxyAPI server and returns every image model currently available, so new models show up without updating this server.

### `generate_image`

Generates or edits an image and writes it to disk, returning the saved file path, format, dimensions, and byte size.

Main options:

- `prompt`: What to draw or change.
- `model`: Any model ID from `list_image_models`.
- `output_path`: Where to save the image. Saves to a temp file if omitted.
- `reference_images`: Local image paths to pass as style or edit references.
- `mask_path`: Local PNG mask for masked edits on `gpt-image-*` models.
- `aspect_ratio` / `image_size`: Aspect ratio (like `16:9`) and size (like `1K`, `2K`, `4K`, or `1920x1080`) for Gemini models.
- `size` / `quality`: Dimensions (like `1024x1024`) and quality (`low`, `medium`, `high`, `auto`) for `gpt-image-*` models.
- `background`: `transparent`, `opaque`, or `auto` when the model supports it.
- `output_format`: `png`, `webp`, or `jpeg`. Defaults to the extension of `output_path`, or `png`.
- `n`: Number of variations to generate (`1` to `4`).

## License

MIT
