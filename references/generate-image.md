# generate_image（文生图 / 参考图生图 / 图生图）

```
POST https://api.jcaigc.cn/v1/images/generations   # JSON，文生图 / 参考图生图
POST https://api.jcaigc.cn/v1/images/edits         # multipart，OpenAI SDK 兼容的图生图
```

> 依据官方文档 https://docs.jcaigc.cn/image/ 整理。
> **这是独立的图像生成网关**：基地址 `https://api.jcaigc.cn/v1`，鉴权用
> `Authorization: Bearer <apiKey>`（也接受 `x-api-key`），与剪映小助手、ASR 都不是同一个服务。

## 功能描述

给一段提示词，直接拿回图片地址；也可以再带一张或多张参考图做改图。接口沿用 OpenAI 图像接口风格，
已习惯 OpenAI SDK 的客户端只需改 Base URL 和密钥。出图是**同步**返回的，不需要轮询。

所有生图模型共用同一套字段和响应结构：**切换模型时只改 `model`，调用代码不用动**。
各模型在单次张数、参考图数量等物理上限上仍有差异，超出时网关直接返回 `400`，不会静默少出图或改字段。

## 默认模型与选择

**用户没有指定模型时，默认使用 `doubao-seedream-5-0-flash`**：0.12 元/张，速度最快、单价最低，
适合大多数配图和批量生成。网关要求显式传 `model`；技能脚本未指定时自动补这个默认值。

调用前必须向用户说明：

1. 本次使用的模型（默认 `doubao-seedream-5-0-flash`）与单价；
2. 生成张数 `n` 与预计费用（`单价 × n`），并确认没有超过该模型的单次上限；
3. 用户可以换其它模型；如需更高质量或参考图改图，列出可选模型、单价与参考图上限让用户选择。

用户明确指定其它模型时，按用户选择执行，不要擅自改回默认模型。

## 按草稿画布选择尺寸/比例

生成图片前先看草稿画布；用户明确指定尺寸/比例时以用户为准：

| 草稿画布 | 优先比例 | 非 Gemini 模型 | Gemini 两条 |
|---|---|---|---|
| 1080×1920 | **9:16** | `size: "1080x1920"`（或 720x1280） | `aspect_ratio: "9:16"`（或 `size: "1080x1920"`） |
| 1920×1080 | **16:9** | `size: "1920x1080"`（或 1280x720） | `aspect_ratio: "16:9"`（或 `size: "1920x1080"`） |

- 非 Gemini 模型用 `size` 控制输出尺寸；`aspect_ratio` 只对 Gemini 两条生效，**其它模型会忽略该字段**。
- Gemini 两条可用 `aspect_ratio` 指定比例；`gemini-3.1-flash-image` 还可以传 `size: "1K"` / `"2K"` / `"4K"`
  决定计费档位；`gemini-3.1-flash-lite-image` **只支持 1K**，请传 1K 档尺寸（如 `1024x1024`、`864x1536`）。
  宽高比会映射到上游最接近的比例。
- 不要默认生成 1:1 再裁切；需要与草稿一致时直接按上表生成。

## 支持的模型

| 模型 | 说明 | 单价 | 单次 `n` 上限 | 参考图上限 |
|------|------|------|---------------|-----------|
| `doubao-seedream-5-0-flash` | **默认**；豆包轻量，能力与 Pro 一致，更快、更便宜，适合批量 | **0.12 元/张** | 4 | 10 |
| `qwen-image-3.0` | 千问生图标准版，批量出图成本最低 | 0.2 元/张 | 6 | 4 |
| `wan2.7-image-pro` | 万相 Pro 档，支持调色盘与多张参考图（价格反而比标准版低） | 0.2 元/张 | 4 | 4 |
| `doubao-seedream-5-0-pro` | 豆包旗舰，文生图、多参考图生图与交互编辑合一，支持图层拆分 | 0.3 元/张 | 4 | 10 |
| `qwen-image-3.0-pro` | 千问生图旗舰，出图质量最高 | 0.5 元/张 | 6 | 4 |
| `wan2.7-image` | 万相文生图 | 0.5 元/张 | 4 | **不支持** |
| `gemini-3.1-flash-lite-image` | Gemini 3.1 轻量文生图（Nano Banana 2 Lite），**只支持 1K 输出** | **0.252 元/张** | 1 | 14 |
| `gemini-3.1-flash-image` | Gemini 3.1 文生图（Nano Banana 2），1K/2K/4K | 0.5 / 0.75 / 1.12 元/张 | 1 | 14 |

> 上表是网关价目表；**实际能用哪些模型取决于账号开通的通道**。可调用
> `GET https://api.jcaigc.cn/v1/models` 获取当前可用清单。价目表里没有条目的模型会被拒绝
> （HTTP 503，`error.type = model_not_priced`），不会回落到默认价。
>
> 注意万相这组是 **Pro 比标准版便宜**，与千问相反，以价目表为准。
> 参考图已对多个模型开放：豆包两条最多 10 张，千问两条与 `wan2.7-image-pro` 最多 4 张，
> `wan2.7-image` 不支持。超出上限返回 HTTP 400。

## 请求参数

| 参数 | 必填 | 说明 |
|------|------|------|
| `model` | 是 | 模型名，取值见上表；技能脚本未指定时补默认 `doubao-seedream-5-0-flash` |
| `prompt` | 条件 | 提示词；缺省且没有参考图时返回 `400 缺少 prompt`，带参考图时可省略 |
| `size` | 否 | 图片尺寸，写成 `1080x1920` / `1920x1080` / `1024x1024`，网关自动转成上游格式；`gemini-3.1-flash-image` 也接受 `1K` / `2K` / `4K`，`gemini-3.1-flash-lite-image` 只支持 `1K` |
| `n` | 否 | 生成张数，**按张数计费**；上限见模型表（千问 6、万相/豆包 4、Gemini 1） |
| `negative_prompt` | 否 | 反向提示词；阿里与 Gemini 支持，豆包按上游能力透传 |
| `image` | 否 | 参考图，用于在原图基础上改图。`/images/generations` 可传公网地址、`data:image/...;base64,...`，或 `{"url": ...}` / `{"base64": ...}` 对象；单张或数组。`/images/edits` 为 multipart 文件。支持参考图的模型见上表 |
| `image_url` / `image_urls` / `images` | 否 | `image` 的别名，效果相同 |
| `aspect_ratio` / `ratio` | 否 | 宽高比，**仅 Gemini 两条**：`1:1`、`1:4`、`1:8`、`2:3`、`3:2`、`3:4`、`4:1`、`4:3`、`4:5`、`5:4`、`8:1`、`9:16`、`16:9`、`21:9`；其它模型忽略该字段，请用 `size` 指定比例 |
| `output_format` | 否 | 输出格式，**仅 Gemini 两条**：`png` / `jpeg`；其它模型忽略，由上游决定 |
| `response_format` | 否 | `url`（默认）或 `b64_json`。**所有模型统一支持**；要 `b64_json` 时网关会代为下载并编码 |
| `seed` | 否 | 随机种子；阿里、豆包与 Gemini 均支持 |
| `enhance_prompt` | 否 | 是否让上游扩写提示词，布尔值；阿里与 Gemini 支持，豆包当前忽略 |
| `watermark` | 否 | 是否添加水印，布尔值，默认关闭；阿里、豆包与 Gemini 均支持 |

> **不认识的参数会直接报错**：归一化后仍不属于上表的字段返回 `400 unsupported_parameter`，
> 不会被静默丢弃。不要传表外字段。

## 请求示例

### 文生图

```bash
curl -X POST https://api.jcaigc.cn/v1/images/generations \
  -H "Authorization: Bearer 123e4567-e89b-12d3-a456-426614174000" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5-0-flash",
    "prompt": "一只在窗台上打盹的橘猫，晨光，浅景深",
    "size": "1080x1920",
    "n": 1
  }'
```

### 参考图改图（豆包）

```bash
curl -X POST https://api.jcaigc.cn/v1/images/generations \
  -H "Authorization: Bearer <apiKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "doubao-seedream-5-0-flash",
    "prompt": "把背景换成海边日落，保留人物",
    "image": "https://example.com/photo.jpg",
    "size": "1080x1920",
    "n": 1
  }'
```

### Gemini 参考图改图 + Base64 返回

```bash
curl -X POST https://api.jcaigc.cn/v1/images/generations \
  -H "Authorization: Bearer <apiKey>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini-3.1-flash-image",
    "prompt": "把背景换成海边日落，保留人物",
    "image_urls": ["https://example.com/photo.jpg"],
    "aspect_ratio": "16:9",
    "size": "2K",
    "response_format": "b64_json",
    "n": 1
  }'
```

### 图生图（multipart，OpenAI SDK 兼容）

```bash
curl -X POST https://api.jcaigc.cn/v1/images/edits \
  -H "Authorization: Bearer <apiKey>" \
  -F 'model=doubao-seedream-5-0-flash' \
  -F 'prompt=把背景换成海边日落，保留人物' \
  -F 'n=1' \
  -F 'image=@./photo.jpg'
```

`/images/edits` 接受 OpenAI SDK 风格的 multipart 文件上传（`image` 字段），内部与
`/images/generations` 走同一套处理，模型、张数、尺寸与计费规则完全相同。

## 响应

出图是**同步**返回的，响应里直接带图片地址：

```json
{
  "created": 1699999999,
  "data": [{ "url": "https://..." }]
}
```

请求里带 `"response_format": "b64_json"` 时，`data` 里对应返回 `b64_json` 而不是 `url`，
所有模型行为一致：

```json
{
  "created": 1699999999,
  "data": [{ "b64_json": "iVBORw0KGgo..." }]
}
```

失败时统一返回 OpenAI 错误信封（阿里、腾讯云、方舟的上游错误也会被转换）：

```json
{
  "error": {
    "message": "参考图过大",
    "type": "invalid_request_error",
    "code": "InvalidParameter"
  }
}
```

Gemini 两条返回的是**临时访问地址，有效期 7 天**；需要长期保存时请及时转存，
或直接使用 `response_format: "b64_json"`。
拿到 `url` 后可直接作为 `add_images` 的 `image_infos[].image_url` 使用。

## 计费

按张计费；默认模型 `doubao-seedream-5-0-flash` 为 **0.12 元/张**。
多数模型一款一个单价，出图尺寸不参与计价；只有 `gemini-3.1-flash-image` 按输出档位（1K / 2K / 4K）分档：

| 模型 | 1K | 2K | 4K |
|------|----|----|----|
| `gemini-3.1-flash-image` | 0.5 元/张 | 0.75 元/张 | 1.12 元/张 |

- `gemini-3.1-flash-lite-image` 只出 1K，统一 **0.252 元/张**，尺寸不参与计价。
- 按 `n` 计费，生成 3 张就是 3 倍；Gemini 两条每次只生成 1 张。
- `gemini-3.1-flash-image` 档位按 `size` 折算：1024×1024 为 1K、2048×2048 为 2K、4096×4096 为 4K；不传按 1K。
  也可以直接传 `size: "1K"` / `"2K"` / `"4K"`。`gemini-3.1-flash-lite-image` 请传 1K 档尺寸（如 `1024x1024`、`864x1536`）。
- 参考图不计费，仍按输出张数与档位计价。
- 上游返回错误不计费。
- 价目表是网关出厂价，**线上实际单价以控制台「模型与定价」为准**。

## 错误与超时

- `prompt` 缺失且没有参考图：HTTP 400，`缺少 prompt`。
- 传了表外参数：HTTP 400，`unsupported_parameter`。
- 超出模型物理上限（张数或参考图数）：HTTP 400。
- 价目表没有该模型：HTTP 503，`error.type = model_not_priced`。
- 同步等待超时：HTTP 504，`image_timeout`。阿里系生图总预算 **240 秒**，Gemini 两条 **600 秒**。
  **超时后任务仍可能由后台继续收口并计费**，不要因为客户端超时就认为一定免费。
- 批量出图建议拆成多次小请求，不要一次提交过多张。

## 注意事项

1. **鉴权**：`Authorization: Bearer <apiKey>`（或 `x-api-key`），apiKey 来自 <https://jcaigc.cn>。
2. **默认模型**：用户未指定时用 `doubao-seedream-5-0-flash`（0.12 元/张）；调用前告知默认模型、
   单价与预计费用，并说明可以换其它模型。
3. **模型可用性**：先查 `GET /v1/models`；不要假设价目表里的模型都一定开通。
4. **比例跟随草稿**：1080×1920 草稿优先生成 9:16（非 Gemini `size: 1080x1920`，
   Gemini `aspect_ratio: 9:16`）；1920×1080 草稿优先 16:9。用户指定时以用户为准。
5. **张数与费用**：调用前先向用户说明按张计费，确认预算与 `n`；不要超过模型表的单次上限，
   超出时拆成多次请求。
6. **参考图**：按模型表选择；`wan2.7-image` 不支持参考图。参考图可传公网 URL、
   `data:image/...;base64,...` 或 `{"url"}/{"base64"}` 对象。
7. **临时链接**：Gemini 结果 URL 默认 7 天；长期使用请转存或改用 `response_format: "b64_json"`。
   `gemini-3.1-flash-lite-image` 只支持 1K 输出，需要 2K/4K 请换 `gemini-3.1-flash-image`。
8. **与草稿配合**：把返回的 `url` 传给 `add_images` 即可把生成图放进剪映草稿。

## 相关接口

* [添加图片](add-images.md)
* [上传文件](upload-file.md)
* [账户余额](get-points.md)
* [图像生成文档](https://docs.jcaigc.cn/image/)
