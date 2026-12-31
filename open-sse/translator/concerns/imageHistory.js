// Per-provider image-history policy applied to the source-format request body
// before translation. It removes image blocks from request history (optionally
// only until the serialized body fits a byte limit) while keeping the newest
// image by default. The original body object is never mutated.
import { FORMATS } from "../formats.js";
import { resolveProviderImageHistory } from "../../config/imageHistory.js";

const PLACEHOLDER = "[Previous image omitted from context.]";
const REMOVED = Symbol("image-history-removed");

function jsonBytes(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return 0;
  }
  if (typeof text !== "string") return 0;
  if (typeof Buffer !== "undefined") return Buffer.byteLength(text, "utf8");
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
  return text.length;
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function imagePlaceholder(format) {
  if (format === FORMATS.OPENAI_RESPONSES || format === FORMATS.OPENAI_RESPONSE || format === FORMATS.CODEX) {
    return { type: "input_text", text: PLACEHOLDER };
  }
  if (format === FORMATS.GEMINI || format === FORMATS.GEMINI_CLI || format === FORMATS.VERTEX || format === FORMATS.ANTIGRAVITY) {
    return { text: PLACEHOLDER };
  }
  return { type: "text", text: PLACEHOLDER };
}

function replacementRef(container, index, placeholder, original) {
  return {
    remove() {
      container[index] = placeholder;
    },
    estimateBytes() {
      return Math.max(0, jsonBytes(original) - jsonBytes(placeholder));
    },
  };
}

function arrayRemovalRef(container, index, item, cleanups) {
  let registered = false;
  return {
    remove() {
      container[index] = REMOVED;
      if (!registered) {
        registered = true;
        cleanups.push(() => {
          for (let i = container.length - 1; i >= 0; i--) {
            if (container[i] === REMOVED) container.splice(i, 1);
          }
        });
      }
    },
    estimateBytes() {
      return jsonBytes(item) + (container.length > 1 ? 1 : 0);
    },
  };
}

function propertyRemovalRef(container, key, original, cleanups) {
  let registered = false;
  return {
    remove() {
      delete container[key];
      if (!registered) {
        registered = true;
        cleanups.push(() => {});
      }
    },
    estimateBytes() {
      // Removing an object property also removes its comma when it is not the
      // only field; the exact size is rechecked after the batch.
      return jsonBytes({ [key]: original });
    },
  };
}

function isImageAttachment(attachment) {
  if (!attachment || typeof attachment !== "object") return false;
  const mime = attachment.contentType || attachment.mediaType
    || (typeof attachment.url === "string" ? attachment.url.match(/^data:([^;,]+)/)?.[1] : null);
  if (typeof mime === "string" && mime.startsWith("image/")) return true;
  if (typeof attachment.url === "string" && attachment.url.startsWith("data:image/")) return true;
  return attachment.type === "image" || attachment.type === "image_url";
}

function isImageBlock(block) {
  return Boolean(block && typeof block === "object"
    && (block.type === "image_url" || block.type === "image"));
}

function scanOpenAIContent(blocks, refs) {
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!isImageBlock(block)) continue;
    refs.push(replacementRef(blocks, i, imagePlaceholder(FORMATS.OPENAI), block));
  }
}

function scanOpenAIMessages(body, refs, cleanups) {
  if (!Array.isArray(body?.messages)) return;
  for (const msg of body.messages) {
    if (!msg || typeof msg !== "object") continue;
    if (Array.isArray(msg.images)) {
      for (let i = 0; i < msg.images.length; i++) {
        const item = msg.images[i];
        if (item == null) continue;
        refs.push(arrayRemovalRef(msg.images, i, item, cleanups));
      }
    }
    for (const key of ["experimental_attachments", "attachments"]) {
      if (!Array.isArray(msg[key])) continue;
      for (let i = 0; i < msg[key].length; i++) {
        const item = msg[key][i];
        if (!isImageAttachment(item)) continue;
        refs.push(arrayRemovalRef(msg[key], i, item, cleanups));
      }
    }
    for (const key of ["image_url", "image"]) {
      if (msg[key] == null || typeof msg[key] === "boolean") continue;
      if (Array.isArray(msg.content)) continue;
      refs.push(propertyRemovalRef(msg, key, msg[key], cleanups));
    }
    scanOpenAIContent(msg.content, refs);
  }
}

function scanClaudeBlocks(blocks, refs) {
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block || typeof block !== "object") continue;
    if (block.type === "image") {
      refs.push(replacementRef(blocks, i, imagePlaceholder(FORMATS.CLAUDE), block));
      continue;
    }
    if (block.type === "tool_result" && Array.isArray(block.content)) {
      scanClaudeBlocks(block.content, refs);
    }
  }
}

function scanClaudeMessages(body, refs) {
  if (!Array.isArray(body?.messages)) return;
  for (const msg of body.messages) {
    if (!msg || typeof msg !== "object") continue;
    scanClaudeBlocks(msg.content, refs);
  }
}

function scanResponsesContent(blocks, refs) {
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block || typeof block !== "object") continue;
    if (block.type === "input_image") {
      refs.push(replacementRef(blocks, i, imagePlaceholder(FORMATS.OPENAI_RESPONSES), block));
    }
  }
}

function scanResponses(body, refs) {
  if (!Array.isArray(body?.input)) return;
  for (const item of body.input) {
    if (!item || typeof item !== "object") continue;
    scanResponsesContent(item.content, refs);
    if (Array.isArray(item.output)) scanResponsesContent(item.output, refs);
  }
}

function isGeminiImagePart(part) {
  if (!part || typeof part !== "object") return false;
  const mime = part.inlineData?.mimeType || part.fileData?.mimeType;
  return typeof mime === "string" && mime.startsWith("image/");
}

function scanGeminiParts(contents, refs) {
  if (!Array.isArray(contents)) return;
  for (const content of contents) {
    if (!Array.isArray(content?.parts)) continue;
    for (let i = 0; i < content.parts.length; i++) {
      const part = content.parts[i];
      if (!isGeminiImagePart(part)) continue;
      refs.push(replacementRef(content.parts, i, imagePlaceholder(FORMATS.GEMINI), part));
    }
  }
}

function collectImages(body, sourceFormat) {
  const refs = [];
  const cleanups = [];
  switch (sourceFormat) {
    case FORMATS.CLAUDE:
      scanClaudeMessages(body, refs);
      break;
    case FORMATS.OPENAI_RESPONSES:
    case FORMATS.OPENAI_RESPONSE:
    case FORMATS.CODEX:
      scanResponses(body, refs);
      break;
    case FORMATS.GEMINI:
    case FORMATS.GEMINI_CLI:
    case FORMATS.VERTEX:
      scanGeminiParts(body?.contents, refs);
      break;
    case FORMATS.ANTIGRAVITY:
      scanGeminiParts(body?.request?.contents, refs);
      break;
    default:
      scanOpenAIMessages(body, refs, cleanups);
      break;
  }
  return { refs, cleanup: () => { for (const cleanup of cleanups) cleanup(); } };
}

/**
 * Apply a per-provider image-history policy to a request body.
 *
 * @param {object} body - source-format request body
 * @param {string} sourceFormat - FORMATS value
 * @param {object|string} policy - resolved policy or raw provider setting
 * @returns {{body: object, changed: boolean, dropped: number, remaining: number, mode: string, exceeded: boolean}}
 */
export function applyImageHistoryPolicy(body, sourceFormat, policy) {
  const resolved = resolveProviderImageHistory(policy);
  if (!body || resolved.mode === "all") {
    return { body, changed: false, dropped: 0, remaining: 0, mode: resolved.mode, exceeded: false };
  }

  if (resolved.mode === "max-size" && jsonBytes(body) <= resolved.maxBytes) {
    return { body, changed: false, dropped: 0, remaining: 0, mode: resolved.mode, exceeded: false };
  }

  const work = cloneJson(body);
  if (!work) {
    return { body, changed: false, dropped: 0, remaining: 0, mode: resolved.mode, exceeded: false };
  }

  const first = collectImages(work, sourceFormat);
  if (!first.refs.length) {
    return { body, changed: false, dropped: 0, remaining: 0, mode: resolved.mode, exceeded: false };
  }

  if (resolved.mode === "latest") {
    const removable = first.refs.slice(0, -1);
    for (const ref of removable) ref.remove();
    first.cleanup();
    if (!removable.length) {
      return { body, changed: false, dropped: 0, remaining: first.refs.length, mode: resolved.mode, exceeded: false };
    }
    return {
      body: work,
      changed: true,
      dropped: removable.length,
      remaining: 1,
      mode: resolved.mode,
      exceeded: false,
    };
  }

  // max-size: remove oldest first, never the newest. Estimates keep the common
  // path O(body) instead of re-serializing for every dropped image.
  const removable = first.refs.slice(0, -1);
  let estimatedBytes = jsonBytes(work);
  let dropped = 0;
  for (const ref of removable) {
    if (estimatedBytes <= resolved.maxBytes) break;
    estimatedBytes -= ref.estimateBytes();
    ref.remove();
    dropped++;
  }
  first.cleanup();

  let actualBytes = jsonBytes(work);
  while (actualBytes > resolved.maxBytes) {
    const scan = collectImages(work, sourceFormat);
    if (scan.refs.length <= 1) break;
    scan.refs[0].remove();
    scan.cleanup();
    actualBytes = jsonBytes(work);
    dropped++;
  }

  const remaining = collectImages(work, sourceFormat).refs.length;
  if (!dropped) {
    return {
      body,
      changed: false,
      dropped: 0,
      remaining,
      mode: resolved.mode,
      exceeded: actualBytes > resolved.maxBytes,
    };
  }
  return {
    body: work,
    changed: true,
    dropped,
    remaining,
    mode: resolved.mode,
    exceeded: actualBytes > resolved.maxBytes && remaining <= 1,
  };
}
