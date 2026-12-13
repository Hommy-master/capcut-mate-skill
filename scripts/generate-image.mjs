#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * 简创AIGC 图像生成网关调用器。
 *
 * 独立网关：https://api.jcaigc.cn/v1
 * 鉴权：Authorization: Bearer <apiKey>（也接受 x-api-key）
 * 文生图 / 参考图生图：POST /images/generations，同步返回图片 URL 或 b64_json。
 * 图生图（multipart）：POST /images/edits，兼容 OpenAI SDK 的文件上传。
 *
 * 默认模型：doubao-seedream-5-0-flash（0.12 元/张）。
 * 按张计费，调用前请确认 apiKey 与预算。
 */

export const DEFAULT_BASE_URL = "https://api.jcaigc.cn/v1";

/** 默认图像生成模型：最便宜、速度最快，适合大多数配图。 */
export const DEFAULT_MODEL = "doubao-seedream-5-0-flash";

/** 网关价目表（元/张）；gemini-3.1-flash-image 按 1K/2K/4K 分档，flash-lite 只支持 1K。 */
const IMAGE_PRICES = {
  "doubao-seedream-5-0-flash": { fixed: 0.12 },
  "qwen-image-3.0": { fixed: 0.2 },
  "wan2.7-image-pro": { fixed: 0.2 },
  "doubao-seedream-5-0-pro": { fixed: 0.3 },
  "qwen-image-3.0-pro": { fixed: 0.5 },
  "wan2.7-image": { fixed: 0.5 },
  "gemini-3.1-flash-lite-image": { fixed: 0.252, maxTier: "1K" },
  "gemini-3.1-flash-image": {
    tiers: { "1K": 0.5, "2K": 0.75, "4K": 1.12 },
  },
};

/** 各模型的物理上限；超出时网关返回 400，脚本提前校验。 */
const MODEL_LIMITS = {
  "qwen-image-3.0-pro": { maxN: 6, maxImages: 4 },
  "qwen-image-3.0": { maxN: 6, maxImages: 4 },
  "wan2.7-image": { maxN: 4, maxImages: 0 },
  "wan2.7-image-pro": { maxN: 4, maxImages: 4 },
  "doubao-seedream-5-0-pro": { maxN: 4, maxImages: 10 },
  "doubao-seedream-5-0-flash": { maxN: 4, maxImages: 10 },
  "gemini-3.1-flash-image": { maxN: 1, maxImages: 14 },
  "gemini-3.1-flash-lite-image": { maxN: 1, maxImages: 14 },
};

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

/** 实际基地址。 */
export const BASE_URL = DEFAULT_BASE_URL;

function usage() {
  return [
    "简创AIGC 图像生成网关调用器",
    "",
    "用法：",
    "  node scripts/generate-image.mjs --api-key <uuid> --prompt '<提示词>'",
    "  node scripts/generate-image.mjs --api-key <uuid> --prompt '<提示词>' --image <参考图> [--image ...]",
    "  node scripts/generate-image.mjs --api-key <uuid> --edits --image-file <本地图片> --prompt '<提示词>'",
    "  node scripts/generate-image.mjs --api-key <uuid> --data '<JSON>'",
    "  node scripts/generate-image.mjs --api-key <uuid> --data-file <JSON文件>",
    "  node scripts/generate-image.mjs --api-key <uuid> --prompt '<提示词>' --output ./images",
    "  node scripts/generate-image.mjs --api-key <uuid> --models",
    "",
    `默认模型：${DEFAULT_MODEL}（0.12 元/张）。`,
    "素材比例跟随草稿：1080×1920 草稿用 --size 1080x1920（Gemini 可用 --aspect-ratio 9:16）；",
    "1920×1080 草稿用 --size 1920x1080（Gemini 用 --aspect-ratio 16:9）。",
    "",
    "常用参数：",
    "  --model <模型>           切换模型，如 qwen-image-3.0-pro、gemini-3.1-flash-image",
    "  --size <尺寸>            1080x1920 / 1920x1080 / 1024x1024；Gemini 也接受 1K / 2K / 4K",
    "                           gemini-3.1-flash-lite-image 只支持 1K（2K/4K 请换 gemini-3.1-flash-image）",
    "  --n <张数>               单次上限：千问 6、万相/豆包 4、Gemini 1",
    "  --image <地址>           参考图，公网 URL 或 data:image/...;base64,...，可重复",
    "  --negative-prompt <词>   反向提示词",
    "  --seed <整数>            随机种子（阿里、豆包、Gemini 支持）",
    "  --watermark              添加水印（默认关闭）",
    "  --response-format <格式> url（默认）/ b64_json；b64_json 时 --output 直接保存 Base64 图片",
    "  --edits                  改用 /images/edits 的 multipart 图生图（配合 --image-file）",
    "  --image-file <路径>      本地参考图，可重复；仅与 --edits 一起使用",
    "  --output <目录>          保存生成图片到本地",
    "",
    "示例：",
    `  node scripts/generate-image.mjs --api-key <uuid> --prompt '窗台上的橘猫，晨光，浅景深'`,
    `  node scripts/generate-image.mjs --api-key <uuid> --model qwen-image-3.0-pro --prompt '...' --n 3`,
    `  node scripts/generate-image.mjs --api-key <uuid> --prompt '...' --size 1080x1920`,
    `  node scripts/generate-image.mjs --api-key <uuid> --prompt '改成海边日落' --image https://example.com/photo.jpg`,
    `  node scripts/generate-image.mjs --api-key <uuid> --edits --image-file ./photo.jpg --prompt '改成海边日落'`,
    `  node scripts/generate-image.mjs --api-key <uuid> --model gemini-3.1-flash-image --prompt '...' --aspect-ratio 9:16 --response-format b64_json --output ./images`,
    "",
    "apiKey 也可放在环境变量 JCAIGC_API_KEY。",
    `基地址：${BASE_URL}`,
  ].join("\n");
}

function parseArgs(args) {
  const options = {};
  const valued = [
    "--api-key",
    "--model",
    "--prompt",
    "--size",
    "--aspect-ratio",
    "--n",
    "--image",
    "--image-file",
    "--negative-prompt",
    "--seed",
    "--response-format",
    "--data",
    "--data-file",
    "--output",
    "--prefix",
    "--timeout",
  ];
  const repeatable = new Set(["--image", "--image-file"]);
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      options.help = true;
      continue;
    }
    if (argument === "--models") {
      options.models = true;
      continue;
    }
    if (argument === "--edits") {
      options.edits = true;
      continue;
    }
    if (argument === "--watermark") {
      options.watermark = true;
      continue;
    }
    if (valued.includes(argument)) {
      const value = args[index + 1];
      if (!value) throw new Error(`${argument}缺少参数`);
      const key = argument.slice(2);
      if (repeatable.has(argument)) {
        (options[key] ??= []).push(value);
      } else {
        options[key] = value;
      }
      index += 1;
      continue;
    }
    throw new Error(`未知参数：${argument}`);
  }
  return options;
}

function requireApiKey(options) {
  const apiKey = options["api-key"] || process.env.JCAIGC_API_KEY;
  if (!apiKey || typeof apiKey !== "string") {
    throw new Error("需要 --api-key 或环境变量 JCAIGC_API_KEY");
  }
  return apiKey;
}

function extractError(result, status) {
  if (result && typeof result === "object") {
    const error = result.error;
    if (error && typeof error === "object") {
      const message = error.message ?? error.type ?? JSON.stringify(error);
      const code = error.code ? ` ${error.code}` : error.type ? ` ${error.type}` : "";
      return `HTTP ${status}${code ? ` [${code.trim()}]` : ""}：${message}`;
    }
    const message = result.message ?? result.detail;
    if (typeof message === "string" && message.length > 0) {
      return `HTTP ${status}：${message}`;
    }
  }
  return `HTTP ${status}`;
}

async function requestJson(path, apiKey, init = {}, timeoutMs = 30_000) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(`接口返回的不是JSON（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    throw new Error(extractError(result, response.status));
  }
  return result;
}

function tierForSize(size) {
  if (typeof size !== "string") return "1K";
  const normalized = size.trim().toUpperCase();
  if (["1K", "2K", "4K"].includes(normalized)) return normalized;
  const match = size.match(/(\d+)\s*[x×]\s*(\d+)/i);
  if (!match) return "1K";
  const longest = Math.max(Number(match[1]), Number(match[2]));
  if (longest >= 4096) return "4K";
  if (longest >= 2048) return "2K";
  return "1K";
}

function referenceCount(payload) {
  for (const key of ["image", "image_url", "image_urls", "images"]) {
    const value = payload[key];
    if (value == null) continue;
    return Array.isArray(value) ? value.length : 1;
  }
  return 0;
}

function hasReference(payload) {
  return ["image", "image_url", "image_urls", "images"].some((key) => {
    const value = payload[key];
    return value != null && (!Array.isArray(value) || value.length > 0);
  });
}

function validateLimits(model, n, imageCount) {
  const limits = MODEL_LIMITS[model];
  if (!limits) return;
  if (n > limits.maxN) {
    throw new Error(
      `${model} 单次最多生成 ${limits.maxN} 张（当前 n=${n}），请减少张数或拆成多次请求`,
    );
  }
  if (imageCount > 0 && limits.maxImages === 0) {
    throw new Error(`${model} 不支持参考图，请换用支持参考图的模型`);
  }
  if (imageCount > limits.maxImages) {
    throw new Error(
      `${model} 最多支持 ${limits.maxImages} 张参考图（当前 ${imageCount} 张）`,
    );
  }
}

/** 只支持 1K 输出的模型（gemini-3.1-flash-lite-image），挡掉 2K/4K 请求。 */
function validateOutputTier(model, size) {
  const maxTier = IMAGE_PRICES[model]?.maxTier;
  if (!maxTier) return;
  const order = ["1K", "2K", "4K"];
  const tier = tierForSize(size);
  if (order.indexOf(tier) > order.indexOf(maxTier)) {
    throw new Error(
      `${model} 只支持 ${maxTier} 输出（当前 ${size || "未指定"}）；需要 2K/4K 请换 gemini-3.1-flash-image`,
    );
  }
}

/** 生成给用户看的计费说明；未知模型只提示按网关价目表计费。 */
function formatBilling(model, size, n) {
  const lines = [];
  const defaultTag = model === DEFAULT_MODEL ? "（默认）" : "";
  lines.push(`模型：${model}${defaultTag}`);

  const price = IMAGE_PRICES[model];
  if (price?.fixed != null) {
    lines.push(
      `计费：${price.fixed} 元/张 × ${n} 张 = ${(price.fixed * n).toFixed(2)} 元` +
        (price.maxTier ? `（只支持 ${price.maxTier} 输出）` : ""),
    );
  } else if (price?.tiers) {
    const tier = tierForSize(size);
    const unit = price.tiers[tier];
    lines.push(
      `计费：${tier} 档 ${unit} 元/张 × ${n} 张 = ${(unit * n).toFixed(2)} 元` +
        (n > 1 ? `（注意：Gemini 每条每次只生成 1 张，建议 n=1 或拆成多次请求）` : ""),
    );
  } else {
    lines.push(`计费：按网关价目表计费（${n} 张），具体单价以控制台为准`);
  }

  const limits = MODEL_LIMITS[model];
  if (limits) {
    lines.push(
      `单次上限：${limits.maxN} 张；` +
        (limits.maxImages > 0
          ? `参考图最多 ${limits.maxImages} 张`
          : "不支持参考图"),
    );
  }
  lines.push("可换其它模型；完整价目见 references/generate-image.md。");
  return lines.join("\n");
}

function extensionFor(url, contentType) {
  const fromUrl = extname(new URL(url).pathname).toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(fromUrl)) return fromUrl;
  if (contentType?.includes("png")) return ".png";
  if (contentType?.includes("jpeg") || contentType?.includes("jpg")) return ".jpg";
  if (contentType?.includes("webp")) return ".webp";
  return ".png";
}

function extensionForBuffer(buffer) {
  if (
    buffer.length >= 8 &&
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return ".png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return ".jpg";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  if (buffer.length >= 3 && buffer.subarray(0, 3).toString("ascii") === "GIF") {
    return ".gif";
  }
  return ".png";
}

async function saveImages(result, outputDir, prefix) {
  await mkdir(outputDir, { recursive: true });
  const items = Array.isArray(result.data) ? result.data : [];
  const saved = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const targetIndex = index + 1;

    if (typeof item?.url === "string") {
      const url = item.url;
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) {
        throw new Error(`下载生成图片失败（HTTP ${response.status}）：${url}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const extension = extensionFor(url, response.headers.get("content-type"));
      const target = join(outputDir, `${prefix}-${targetIndex}${extension}`);
      await writeFile(target, buffer);
      saved.push(target);
      continue;
    }

    if (typeof item?.b64_json === "string") {
      const buffer = Buffer.from(item.b64_json, "base64");
      const extension = extensionForBuffer(buffer);
      const target = join(outputDir, `${prefix}-${targetIndex}${extension}`);
      await writeFile(target, buffer);
      saved.push(target);
    }
  }
  return saved;
}

async function buildMultipart(payload, imageFiles) {
  const form = new FormData();
  for (const [key, value] of Object.entries(payload)) {
    if (value == null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  for (const file of imageFiles) {
    const buffer = await readFile(file);
    const type = MIME_BY_EXT[extname(file).toLowerCase()] ?? "application/octet-stream";
    form.append("image", new Blob([buffer], { type }), basename(file));
  }
  return form;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const apiKey = requireApiKey(options);

  if (options.models) {
    const result = await requestJson("/models", apiKey);
    const models = Array.isArray(result.data) ? result.data : [];
    for (const model of models) {
      process.stdout.write(`${model.id ?? JSON.stringify(model)}\n`);
    }
    return;
  }

  if (options.data && options["data-file"]) {
    throw new Error("--data和--data-file不能同时使用");
  }
  let payload = {};
  if (options.data || options["data-file"]) {
    const raw = options["data-file"]
      ? await readFile(options["data-file"], "utf8")
      : options.data;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error("请求数据不是有效JSON");
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("请求数据必须是JSON对象");
    }
  }

  // 显式 --model 优先；否则沿用 --data 里的 model；都没有时用默认模型。
  if (options.model) payload.model = options.model;
  if (!payload.model) payload.model = DEFAULT_MODEL;
  if (typeof payload.model !== "string" || payload.model.length === 0) {
    throw new Error("model 必须是非空字符串");
  }
  if (options.prompt) payload.prompt = options.prompt;
  if (options.size) payload.size = options.size;
  if (options["aspect-ratio"]) {
    if (payload.model.startsWith("gemini-")) {
      payload.aspect_ratio = options["aspect-ratio"];
    } else {
      process.stderr.write(
        "提示：aspect_ratio 仅 Gemini 两条支持，其它模型会忽略；非 Gemini 请用 --size 指定 9:16/16:9 尺寸。\n",
      );
    }
  }
  if (options.n != null) payload.n = Number(options.n);
  if (options.image) {
    if (hasReference(payload)) {
      throw new Error("--image 与 --data 中的参考图字段不能同时使用");
    }
    payload.image = options.image.length === 1 ? options.image[0] : options.image;
  }
  if (options["negative-prompt"]) payload.negative_prompt = options["negative-prompt"];
  if (options.seed != null) {
    const seed = Number(options.seed);
    if (!Number.isInteger(seed) || seed < 0) {
      throw new Error("--seed 必须是非负整数");
    }
    payload.seed = seed;
  }
  if (options.watermark) payload.watermark = true;
  if (options["response-format"]) {
    if (!["url", "b64_json"].includes(options["response-format"])) {
      throw new Error("--response-format 只能是 url 或 b64_json");
    }
    payload.response_format = options["response-format"];
  }

  const imageFiles = options["image-file"] ?? [];
  if (options.edits) {
    if (imageFiles.length === 0) {
      throw new Error("--edits 需要至少一个 --image-file");
    }
    if (hasReference(payload)) {
      throw new Error("--edits 用 --image-file 传图，不要再传 image/image_url 等字段");
    }
  } else if (imageFiles.length > 0) {
    throw new Error("--image-file 只用于 --edits；URL 参考图请用 --image");
  }

  const hasImage = imageFiles.length > 0 || hasReference(payload);
  if (!payload.prompt && !hasImage) {
    throw new Error(
      "缺少提示词：请提供 --prompt，或用 --image / --image-file 提供参考图",
    );
  }
  if (payload.n != null && (!Number.isInteger(payload.n) || payload.n < 1)) {
    throw new Error("--n 必须是大于等于 1 的整数");
  }

  const n = payload.n ?? 1;
  const imageCount = imageFiles.length > 0 ? imageFiles.length : referenceCount(payload);
  validateLimits(payload.model, n, imageCount);
  validateOutputTier(payload.model, payload.size);

  process.stderr.write(`${formatBilling(payload.model, payload.size, n)}\n`);

  const timeoutMs = options.timeout ? Number(options.timeout) : 600_000;
  let result;
  if (options.edits) {
    const form = await buildMultipart(payload, imageFiles);
    result = await requestJson(
      "/images/edits",
      apiKey,
      { method: "POST", body: form },
      timeoutMs,
    );
  } else {
    result = await requestJson(
      "/images/generations",
      apiKey,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
      timeoutMs,
    );
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

  if (options.output) {
    const saved = await saveImages(
      result,
      options.output,
      options.prefix || "image",
    );
    if (saved.length > 0) {
      process.stderr.write(`已保存 ${saved.length} 张：\n${saved.join("\n")}\n`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
