# 拾幕 · Shimu Remix

拾幕在自己的电脑或服务器上运行。上传有权使用的参考视频和商品图，可以按原片拆镜、替换商品、制作分镜，再交给 Muse 生成动态视频。也可以只用本机模板制作卡点样片。

[安装与启动](#安装与启动) · [配置 Muse API](#配置-muse-api) · [配置制片模型](#配置制片模型与图片编辑) · [服务器部署](#服务器部署) · [排查问题](#常见问题)

## 先选一条使用路径

| 想做什么 | 启动后打开 | 需要配置 |
| --- | --- | --- |
| 先试剪辑，不调用外部模型 | [历史批次](http://127.0.0.1:4386/advanced.html) → 本机模板 + 自动卡点 | 无需密钥 |
| 用商品图生成带原声的视频 | [历史批次](http://127.0.0.1:4386/advanced.html) → 本机模板 + Muse 动态视频 · 原声 | 只需 Muse，网关支持 `muse-video` |
| 按参考片换商品、换人物，先做分镜 | [首页](http://127.0.0.1:4386/) 或 [批量复刻](http://127.0.0.1:4386/factory.html) | 支持视觉输入的制片模型和图片编辑模型 |
| 换品后自动生成视频 | 首页或批量复刻 | 上一行的两项服务，加上支持 `muse-video-2.0` 的 Muse 网关 |
| 生成科普剧本和分镜 | [外星人科普](http://127.0.0.1:4386/science.html) | 制片、联网核查和图片编辑，生成分镜不调用 Muse 视频 |

**只有 Muse 密钥时，请直接打开 [历史批次](http://127.0.0.1:4386/advanced.html)。** 首页的「制片模型」读取 GPT 配置，单独填 Muse 密钥不会让这个列表出现选项。仓库不附带模型账号、密钥或额度。

## 安装与启动

需要 Git、Node.js 22 或更高版本（含 npm）、FFmpeg 和 ffprobe。FFmpeg 需要 `libx264` 编码器和 `scdet` 滤镜。历史批次导出 ZIP 还需要 Python 3。建议用桌面 Chrome。以下命令适用于 macOS、Linux 和 WSL。

- **macOS** 已安装 Homebrew 时可运行 `brew install git node ffmpeg`。
- **Ubuntu / Debian** 运行 `sudo apt update && sudo apt install -y git ffmpeg fonts-noto-cjk python3`，再安装 [Node.js LTS](https://nodejs.org/zh-cn/download)。发行版自带的 Node.js 可能低于 22。
- **Windows** 可使用 WSL 2 的 Ubuntu 环境按上一条安装。使用原生 PowerShell 时，先安装 Git、Node.js 和包含 ffprobe 的 [FFmpeg](https://ffmpeg.org/download.html)，确保三个工具的可执行文件目录都在 PATH 中。下文另列出复制配置文件的命令。

先检查终端能否找到依赖。最后两条应分别输出包含 `libx264` 和 `scdet` 的行。

```sh
git --version
node -v
npm -v
ffmpeg -version
ffprobe -version
ffmpeg -hide_banner -encoders | grep libx264
ffmpeg -hide_banner -filters | grep scdet
```

PowerShell 可把 `grep` 换成 `Select-String`。然后克隆默认分支并按锁文件安装依赖，包括用于画面合成的 `@napi-rs/canvas`。

```sh
git clone https://github.com/DPSDL/shimu-remix.git
cd shimu-remix
npm ci
npm start
```

看到 `拾幕 http://127.0.0.1:4386` 后，保持终端运行。首次试用无需创建 `.env`。开发者可在项目目录另行运行 `npm test` 检查代码，测试不要求真实的 Muse 密钥。

1. 打开 [历史批次](http://127.0.0.1:4386/advanced.html)，上传一条 1–60 秒的 MP4 和一张 JPG 或 PNG 商品图。
2. 选择「本机模板」「自动卡点」「1 版」，不勾选配音或模型质检，点击「生成首条样片」。
3. 能预览并下载 MP4，说明本机上传、分析和编码链路可用。要试 Muse，继续下一节。

按 `Ctrl+C` 停止服务。端口占用时用 `PORT=4387 npm start`，PowerShell 先执行 `$env:PORT = "4387"` 再执行 `npm start`。访问地址也要改成 `http://127.0.0.1:4387`。`PORT` 从进程环境读取，写到 `.env` 不生效。

## 配置 Muse API

### 1. 准备独立的视频网关

`npm start` 只启动拾幕。另行启动自己的 Muse 兼容网关（例如 [muse2api](https://github.com/czg86389-hub/muse2api)），或向服务提供方获取 API 根地址、调用密钥和可用视频模型。自建网关需要先在网关侧配置好有视频权限和额度的账号。拾幕不需要你的账号密码或浏览器 Cookie。

- 网关和拾幕在同一台机器时，示例地址为 `http://127.0.0.1:18610/v1`。请按实际监听端口修改。
- 远程网关使用 `https://muse.example.com/v1` 这样的地址，替换为你的真实域名。地址从**运行拾幕的机器**访问。分属两台机器或两个容器时，`127.0.0.1` 指向拾幕自身。
- 填到 `/v1` 为止，不追加 `/videos`、`/admin`、查询参数或密钥。优先使用仅有调用权限的密钥。

### 2. 在仓库根目录创建配置

新开终端，进入 `shimu-remix`。以下命令只在文件不存在时复制模板。

```sh
test -f .env || cp .env.example .env
chmod 600 .env
```

PowerShell 用 `if (!(Test-Path .env)) { Copy-Item .env.example .env }`。用编辑器打开与 `server.mjs` 同级的 `.env`，修改已有的四行，避免重复添加同名变量。

```dotenv
MUSE_BASE_URL=http://127.0.0.1:18610/v1
MUSE2API_KEY=替换为你自己的网关密钥
MUSE_ALLOW_HTTP=false
MUSE_DEFAULT_VIDEO=false
```

| 变量 | 作用 |
| --- | --- |
| `MUSE_BASE_URL` | 兼容网关根地址。对应视频创建接口为 `POST /v1/videos`。 |
| `MUSE2API_KEY` | 只填密钥本身。拾幕自动添加 `Authorization: Bearer` 前缀。 |
| `MUSE_ALLOW_HTTP` | 保持 `false` 即可使用本机回环 HTTP 和远程 HTTPS。设为 `true` 会允许非回环 HTTP 明文传输密钥和素材，不建议开启。 |
| `MUSE_DEFAULT_VIDEO` | `true` 时历史批次的新批次默认选择 Muse。设为 `false` 仍可手动选择。它不能关闭新版首页和批量页确认后的自动视频生成。 |

拾幕从磁盘上的 `.env` 读取 Muse 配置。保存后刷新页面即可。只修改 `.env.example` 或只在终端导出 Muse 变量不会生效。`.env` 已被 Git 忽略，不要把它打包分享或贴到截图、Issue 和日志里。

### 3. 分两步验证连接

先检查拾幕是否读到了配置。在浏览器打开 [拾幕配置状态](http://127.0.0.1:4386/models)，或在另一个终端运行以下命令。

```sh
curl -fsS http://127.0.0.1:4386/models
```

只配本机 Muse 时，响应示例如下。`localVoice` 随操作系统变化。

```json
{"models":[],"muse":{"enabled":true,"plain":false,"defaultVideo":false,"localVoice":false}}
```

`muse.enabled=true` 只代表拾幕已读取并允许使用这组配置。`models` 是制片模型列表。要验证网关地址和鉴权，可在仓库根目录运行下面的命令。它只查询网关模型列表，不提交生成任务，也不打印密钥。

```sh
node --input-type=module -e '
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
const { MUSE_BASE_URL: base, MUSE2API_KEY: key } = parseEnv(readFileSync(".env", "utf8"));
if (!base || !key) throw Error("请先填写 Muse 地址和密钥");
const url = new URL(base.replace(/\/+$/, "") + "/models");
if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname))) throw Error("远程网关请用 HTTPS");
const res = await fetch(url, {
  headers: { Authorization: "Bearer " + key },
  redirect: "error", signal: AbortSignal.timeout(15000)
});
console.log("HTTP", res.status);
if (res.ok) console.log((await res.json()).data?.map(m => m.id));
'
```

若返回 `200` 且列出 `muse-video`，可到历史批次用一条 5 秒短片、一张商品图和「1 版」试生成。选择「本机模板」和「Muse 动态视频 · 原声」，核对预计任务数后点击「生成首条样片」。**此步骤会向网关发送素材并可能消耗额度。** 短片也可能被切成多镜，每次请求至少 5 秒。首次建议用没有切镜的素材。

部分网关未提供 `GET /v1/models`。此时向提供方确认视频接口和模型支持情况。模型列表本身也不能保证有生成额度。

### 兼容网关需要实现什么

| 步骤 | 拾幕的请求与预期结果 |
| --- | --- |
| 创建 | `POST /v1/videos`，Bearer 鉴权，JSON 含 `model`、`prompt`、`image`（JPEG data URL）、`size` 和 `duration`（整数秒）。响应需包含顶层 `id`。 |
| 查询 | `GET /v1/videos/{id}`，同一密钥。完成状态接受 `succeeded`、`completed` 或 `success`，视频地址取 `result.url` 或 `url`。 |
| 下载 | 支持同源 `/v1/media/文件名` 或相应的完整 URL。若根地址有路径前缀，媒体路径也须保留该前缀。下载不带 Bearer，不跟随重定向，单个视频上限 320 MiB。 |

历史批次请求 `muse-video`，竖屏 `9:16`。新版首页和批量复刻请求 `muse-video-2.0`，按参考片选择 `9:16`、`1:1` 或 `16:9`。如果网关只提供旧模型，先用历史批次。视频模型名由代码选择，`SHIMU_MODEL` 不会改变它。

## 配置制片模型与图片编辑

需要首页或批量换品时，在同一个 `.env` 中设置下面的变量。示例用仓库中的模型名说明格式，**请按服务商实际提供的模型替换**，尤其要检查图片编辑权限。模型出现在下拉框中不代表网关已经授权。

```dotenv
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=替换为制片与图片编辑服务的密钥
SHIMU_MODEL=gpt-4.1-mini
SHIMU_MODELS=gpt-4.1-mini
SHIMU_EDIT_MODEL=gpt-image-2.6-flare
```

- `OPENAI_BASE_URL` 必须是以 `/v1` 结尾的 HTTPS 地址。制片、图片编辑共用此地址和 `OPENAI_API_KEY`。请把密钥写入 `.env`，图片编辑直接从这个文件读取。
- `SHIMU_MODEL` 和 `SHIMU_MODELS` 组成可选名单。后者用英文逗号分隔，当前只接受 `gpt-` 开头且后续为小写字母、数字、点或连字符的 ID。第一次建议两行只填同一个已授权模型。模型需支持 `POST /v1/responses`、图像输入和结构化 JSON 输出。
- `SHIMU_EDIT_MODEL` 指定换品模型。网关需支持 `POST /v1/images/edits`，接受多张 `image[]` 文件和 `1024x1536` 尺寸，直接返回 `data[0].b64_json`。只返回图片链接的网关无法直接使用。**即使 Muse 网关列出了 `muse-image`，填写 `MUSE_BASE_URL` 也不会自动接管换品。**
- 使用科普页时，另设 `SHIMU_RESEARCH_MODEL` 为支持 `web_search` 的模型。未填写时使用代码中的默认值 `gpt-6.3-astra`。请确认网关支持该能力。

保存并刷新后，检查 [配置状态](http://127.0.0.1:4386/models) 中的 `models` 是否包含目标模型，再在页面「制片模型」中选中它。浏览器可能记住上次选择。

## 提交任务与查看结果

1. 在 [首页](http://127.0.0.1:4386/) 上传 1–60 秒的 MP4、MOV 或 WebM，再上传 1–8 张 JPG、PNG 或 WebP 商品图或人物照。请确认素材和肖像授权。先用短片和一张商品图测试。
2. 点击「一键复刻」或「生成分镜」，核对费用提示。制片服务会接收参考帧和替换素材。图片编辑、复审、修图和视频生成均可能计费。**Muse 已启用时，确认后分镜通过检查即可自动提交视频。** 只想生成分镜时，先在专用实例中留空 `MUSE_BASE_URL`，刷新并确认页面显示「生成分镜」。
3. [批量复刻](http://127.0.0.1:4386/factory.html) 将每条视频与每张照片分别组合。例如 2 条视频和 3 张照片会产生 6 个任务，每批最多 36 个组合。每个任务还可能产生多次模型调用。
4. 首页和批量页提示已提交后台后可以关闭页面，服务进程要保持运行。回到 [我的作品](http://127.0.0.1:4386/#works) 查看进度、分镜和成片。请保留原浏览器及任务链接。标为草稿或待核对的视频要先检查商品、人物、动作和原声，再决定是否使用。
5. 暂停或关页无法撤销已经发送的远端请求。遇到「创建结果未知」，先在网关核对时间和任务 ID，避免重复提交。继续原任务时请保持 Muse 网关地址不变。

旧链接 `/batch.html` 现在跳转到首页，`/studio.html` 跳转到「我的作品」。[历史批次](http://127.0.0.1:4386/advanced.html) 仍可单独使用，运行期间需保持页面打开。

## 服务器部署

拾幕适合单人或同一可信工作区。它没有为不同访客隔离素材、作品或调用额度。**仓库可以公开，运行中的实例应限制访问。** 服务绑定 `127.0.0.1`，并校验请求的 Host 和 Origin。推荐用 SSH 隧道访问，无需向公网开放拾幕或 Muse 的端口。

### 从电脑访问 Linux 服务器

1. 用普通用户登录服务器，按上面的步骤安装、克隆、配置并运行 `npm start`。先在服务器上验证 `curl -fsS http://127.0.0.1:4386/models`。
2. 在自己的电脑另开终端，把 `user@server.example.com` 换成 SSH 登录地址，保持此窗口运行。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:4386:127.0.0.1:4386 user@server.example.com
```

3. 在电脑浏览器打开 [http://127.0.0.1:4386](http://127.0.0.1:4386/)。请使用 `127.0.0.1`，不要替换成 `localhost`、服务器 IP 或域名。若电脑已有本地拾幕占用 4386，服务器改用 `PORT=4387`，隧道两端和浏览器也都改成 4387。

### 用 systemd 保持运行（可选）

在服务器项目目录执行 `pwd`、`whoami`、`command -v node`、`command -v ffmpeg` 和 `command -v ffprobe`。按结果替换下面的用户名、项目路径、Node 绝对路径和 PATH。示例假设运行用户为 `shimu`，已执行 `npm ci`，对项目下的 `.data/` 有读写权限，并可读取 `.env`。使用 nvm 时服务不会自动加载交互终端中的 PATH。

将以下内容保存为 `/etc/systemd/system/shimu-remix.service`。先停止前台的 `npm start`，避免端口冲突。

```ini
[Unit]
Description=Shimu Remix
After=network-online.target

[Service]
Type=simple
User=shimu
WorkingDirectory=/home/shimu/shimu-remix
Environment=PORT=4386
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/node /home/shimu/shimu-remix/server.mjs
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now shimu-remix
sudo systemctl status shimu-remix --no-pager
curl -fsS http://127.0.0.1:4386/models
```

查看日志用 `sudo journalctl -u shimu-remix -n 80 --no-pager`。按上节建立隧道后即可从电脑访问。关闭隧道只会断开访问，服务器仍会运行。

## 更新与备份

- 上传、生成文件和后台任务保存在项目的 `.data/`。部分草稿、批次和任务索引保存在浏览器的站点数据中，与访问地址和端口相关。换浏览器、换端口或清除站点数据后，原记录可能无法显示。重要成片请单独下载。
- 更新前等任务结束，停止服务，私下备份 `.env` 和整个 `.data/`。保留原浏览器数据。不要把备份放进 `public/`。重启时后台队列中等待的任务可能自动开始，运行中断的任务需要检查后再继续。
- 在项目目录执行以下命令。用 systemd 部署时，更新前执行 `sudo systemctl stop shimu-remix`，更新成功后执行 `sudo systemctl start shimu-remix`。前台运行则用 `Ctrl+C` 和 `npm start`。

```sh
git pull --ff-only
npm ci
npm test
```

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| `npm ci` 后无法加载 `@napi-rs/canvas` | 核对 Node 版本与系统架构，在目标机器执行 `npm ci --include=optional`。不要跨系统复制 `node_modules`。 |
| 提示缺少 FFmpeg、编码器或滤镜 | 在实际运行服务的用户和 PATH 下检查 `ffmpeg`、`ffprobe`、`libx264`、`scdet`。Linux 中文显示方框时安装中文字体后重启。 |
| 显示「仅允许本机访问」或上传失败 | 使用 `http://127.0.0.1:端口`，确认端口与进程一致。检查上传格式，单文件上传上限 320 MiB。 |
| 首页显示「暂无可用制片模型」 | 查看 `/models` 的 `models` 列表。只有 Muse 时走 `/advanced.html`。需要首页时补齐制片模型、密钥和编辑接口。 |
| `muse.enabled` 为 `false` | 检查根目录 `.env`、地址末尾的 `/v1`、密钥和 HTTP 限制。确认没有多写一层 `/videos`。 |
| Muse 返回 401、403 或 429 | 401/403 查密钥和模型权限，429 查额度、账号和并发限制。先核实原任务再重试。 |
| 关键帧换品失败或没有可用关键帧 | 查 `OPENAI_BASE_URL`、`SHIMU_EDIT_MODEL` 和图片编辑响应的 `b64_json`。视频网关连通无法证明图片编辑可用。 |
| 视频已生成但下载失败 | 检查返回链接的协议、主机、端口和媒体目录。网关需允许按返回地址直接下载，不依赖登录、额外请求头或跳转。 |
| 成片无声、动作偏差或被标为草稿 | 查看单镜原始结果和复审提示。模型可能不返回音轨或漏读台词。核对后再重试相关镜头。 |

## 高级批次（旧流程）

[高级批次](http://127.0.0.1:4386/advanced.html) 支持多条 1–60 秒参考片和多件商品。每张图片对应一件商品，文件名默认作商品名，提交前请核对商品名称与卖点。可选一至三个版本，顺序为正面亮相、细节观察、提问互动。

1. 本机模板按画面变化自动匹配色卡或滑切，也可指定模板。选择 GPT 后会发送参考帧、商品图和文案做改编。选择 Muse 时每镜都用相同的商品图和人物描述约束生成，仍需检查人物、商品和标识。页面估算 GPT 请求数、Muse 任务数与申请秒数，未折算成金额。
2. 首条样片默认使用第一条参考片与第一件商品。预览后点击确认才会执行剩余组合。队列单路串行，运行时保持页面打开。暂停不会撤销已发出的请求。刷新后在原浏览器、原端口继续，本地存储和 .data 目录均须保留。仅保存一个当前批次。新建批次前请先下载。
3. 失败行可单独重试，会复用已完成的剧本、Muse 镜头或本地成片。收费任务出错后队列暂停。Muse 沿用原 token 查询未确认的结果，明确失败后重试会创建新镜头。模型请求中断后请先核实费用。
4. 中文配音使用 macOS Tingting。基础检查包含时长、分辨率、黑屏、停帧、音轨与完全相同的文件。选 GPT 后还可开启抽帧质检，每条成片另发一张商品图和四张成片截图。自动检查可能漏报或误判，发布前需人工验片。
5. ZIP 打包需要 Python 3 标准库。目录按商品、参考片和版本区分，包含已完成和待核对的视频，manifest.json 记录分镜及检查提示。大批次请留足浏览器存储和磁盘空间。

## 示例与旧版功能记录

[首页截图](docs/home.jpg) · [移动端截图](docs/home-mobile.jpg) · [旧版精修界面](docs/studio.jpg) · [耳机样稿](docs/headphones.md) · [同题试写记录](docs/comparison.md)

<details>
<summary>展开旧版编剧、配音与精修说明（仅供查阅历史项目）</summary>

以下内容保留旧版的操作说明、模型名称及限制。旧页面已调整或重定向，新部署请按本文开头的入口表操作。

### 一张商品图自动写科普短剧

打开一图科普（旧入口）。选图或拖入即开始计费，默认由 GPT-6.3 Astra 写稿，可在选图前更换编剧模型。识图和核查固定使用 GPT-6.3 Astra 与 OpenAI 联网检索，需有相应权限。上传的原图留在本机，模型接收缩略图。每批包含一次识图检索、最多五次独立核查、一次批量写稿。工具调用也会产生费用。

只接收检索记录包含的 HTTPS 来源。逐条要求核查模型打开原网页、判断是否支持知识点并摘录短句，服务端比对打开记录和网址。模型负责语义判断和摘录，服务端不对网页全文做逐字比对。没有通过的知识点就停止写稿。每次选取最多三条，单条 30 秒，保留对应出处、复核日期和摘录。来源只支持一般知识，不能证明图中商品实测性能。发布前复核实物、适用条件及最终对白。

同一页面可复用本批资料重新写稿，换图会清空缓存。历史草稿保存在当前浏览器。参见[头戴式耳机三版样稿](docs/headphones.md)。

### 从 8 镜剧本制作 30 秒配音成片

打开耳机导演版（旧入口），或在一图科普中选择有商品图的外星人稿。核对台词和镜头，再点“制作 30 秒配音视频”。弹窗可逐镜上传替换图，确认后才启动收费任务。导演版自带八张专门绘制的分镜参考图和高低两声提示音。普通稿前五镜使用栏目角色参考，后三镜默认采用用户的商品照片。如分镜与默认画面不符，先替换相应首帧。生成模型可能改变人物外观或商品细节。发布前需复核，配音没有逐字口型驱动。

- 每批最多新建 8 个 Muse Video 任务，两个镜头并行。参考图、动作描述和必要的商品资料会发给 Muse。按 3、3、4、6、3、4、3、4 秒分镜，略过首帧停顿，按时长裁切或放慢。台词送入 OpenAI 语音接口，阿禾使用 coral，咕探使用 ash。当前使用 gpt-4o-mini-tts，需有对应模型权限。参考 [OpenAI 配音文档](https://developers.openai.com/api/docs/guides/text-to-speech) 了解接口迁移时间。
- 先调整对白时长和响度，再叠加角色、中文字幕、AI 标识和镜号。使用 25 fps、720 × 1280、H.264 及 AAC，分段使用 PCM 避免重复的 AAC 编码延迟。
- 后台需要本机服务持续运行。刷新会查询原任务，也可以保存进度链接在同一台机器回看。记录保存在被 Git 忽略的 .data 目录。任务暂停时，先检查错误。“继续未完成镜头”跳过已成功和已明确失败的镜头，保留原配音，尝试其余镜头。“用参考图补齐配音预览”只补缺少的语音、用参考图替代缺失画面，结果会明确标明动态镜头数。“重建失败镜头并续做”需额外确认，可能再次计费。创建结果未知时，先核对网关记录，避免重复提交。成片和预览均可逐镜跳转，比对参考图。

### 一个商品批量写剧本

打开 商品写剧本（旧入口）。上传一张商品图或填商品名，不需要参考视频。商品事实、受众和禁用表达可选。选择 1–8 个方向及 15、20、30 或 45 秒时长，一次文字模型调用写出多条独立剧本。默认初稿使用 GPT-6.2 Sol，单条精修优先 GPT-6.3 Astra，均可切换。新模型未出现在列表时检查 .env 中的 SHIMU_MODELS。

先对照前三秒和冲突，再展开编辑分镜、对白和证据。勾选后导出 Markdown，单条重写保留上一稿。草稿按浏览器自动保存最近 20 批。精修沿用原稿的商品资料，左侧新参数用于下一批。时长和禁用词提示为辅助检查，需要人工复核。相同商品的 12 份对比原稿可在页面免费查看。写稿本身不调用 Muse。单独确认制片后才会创建视频。

[批量编剧界面](docs/scripts.jpg) · [同题试写记录](docs/comparison.md)

### 从参考视频开始

上传自有或获授权的参考片和 1–8 张同款商品图。默认「自动卡点」适用 1–60 秒参考片，选择「本机模板」可完全本地运行。GPT 可用于分析关键帧、改编分镜和选图，动效由本地模板绘制，输出 720 × 1280、25 fps 的 MP4。

- 自动模式以每秒 8 帧估计白底比例、色相和画面变化，选择色卡变装或滑切海报。也可手动指定其中一种。色卡标题描述背景配色，不代表商品款式。推荐透明底或纯白背景的商品图。
- 用音量起伏估计 84–156 BPM 的稳定节拍，将显著画面变化对齐节拍，另合成原创配乐。无声或节拍不明确时使用 120 BPM 内置节奏，不复制参考原声。复杂变速音乐和人声可能误判。模板无法复现任意特效或真人动作。
- 「我的作品」保留最近 12 次输出。精修页选择「导出卡点样片」可沿用配乐节奏和模板，按当前分镜时间、商品图和文案导出。替换为视频或另加配音后请使用常规导出。
- 「图文样片」保留原有的静音图文编排。Muse Video 独立生成动态画面。超过 60 秒可选择这两种模式。

### 精修工作台

1. 先在示例「钥匙去哪了」点播放，切换 A/B/C。示例画面为 AI 生成的静态分镜。拖动标尺可跨镜头定位，左右方向键切换镜头，放大预览可隐藏左右面板。
2. 导入 1–360 秒视频，建议 H.264/AAC MP4，单文件上限 320 MB。按画面变化检测切点，人工校正分段并填写原片观察。渐变或长镜头可能只识别一段。
3. 填商品依据或人物设定。在 GPT 改编稿中下载每段中点拼成的关键帧图，按需和任务文字一起交给自己的 GPT。把 JSON 数组贴回，锁定段会保留。图中不含声音，需自行补充口播。精修中的手动交接独立于首页自动改编，未接自动语音转录和投放平台。
4. 按镜头复制 Muse 提示词，回传自己的视频或图片。可加配音替代视频原声，默认从头截取。单版修改保持其他版本不变，共用内容点击同步三版。同步前先检查将被覆盖的内容。支持本次打开项目内的撤销与重做。
5. 核对依据、字幕、动作和声音。可导出带标记的审片稿，正式导出要求每镜都有素材、通过检查并人工确认。9:16、720×1280、25 fps、H.264/AAC。字幕按镜头整段显示，请控制长度并检查排版。SRT 可单独下载。
6. 复盘中手填数据，可另存结构摘要 JSON。项目菜单可复用当前分段和标题新建空白稿，参考片保持关联。比较开头时请确保后续画面、字幕、音频、时长一致。

### 双人口播试听

启动后打开 牙膏示例（旧入口），点击「预览制片设置」再选「本机试听」。macOS 需安装中文系统语音、FFmpeg 和 ffprobe。试听使用静态分镜和系统语音，无需云端配音或视频额度。

外星人剧本可在新建和单条精修时选择自然剧情、快节奏带货、爆款密集科普（默认）或极速吐槽。字数范围是写作目标。每镜可写 1–3 句，用角色名和冒号开头，换人换行。制片时根据各句配音时长分配 30 秒，句内字幕按字数估算时间。原先没有口播模式的草稿仍沿用固定镜头时长。


</details>

### Muse 提示词库

在爆款复刻或批量复刻的上传区下方打开「浏览 Muse 提示词库」。可按分类、标签和原文搜索。视频点击「套用镜头建议」后，页面显示实际发送的摄影建议，同一批所有组合共用，取消后回到跟随原片。仍需参考视频和商品图或人物照。图片条目只提供原文参考。查看、复制和选择不会创建生成任务。

中文文本取自 [Awesome Muse Prompts](https://github.com/museaigen/awesome-muse-prompts/tree/6da824a1cb95ab38b4e851fdbf9f898fe44c4115) 的 data/prompts.json。静态快照与 MIT 声明在 public/muse-catalog.mjs，未打包第三方原视频、封面或照片。「看原作」会离开本站。样例中的品牌、人物或素材用于商业制作前请自行核对授权。

/match 的 inspect 和 inspectBatch 接受可选的 musePrompt 字段（视频 slug）。后端按分类和摄影关键词选用本地编写的提示，保存在任务的 museReference 中。示例原文不作为商品资料，也不会直接进入模型请求。更新目录时需复核新增分类、提示词和许可，重新运行目录及复刻回归测试。

### 快切视频的智能拆镜

爆款复刻和批量复刻沿用 1–60 秒输入。超过 24 个候选镜头或出现连续短于半秒的快切时，不再拒绝上传。先记录检测时间和候选起帧，确认制片后把候选首尾帧缩略图发送给选定的剧本模型，判断哪些边界需要保留。批量同源同模型在进程内共享成功的判断，任务本身也保存合并结果。模型失败或返回非法编号时暂停，人工继续才会重新分析。

合并不会切掉时长。超过 5 秒的连续动作仍拆成多个采样窗交给剧本模型，视频生成另按原有连续动作分组。为兼容剧本接口，超过 80 个采样窗时继续合并相邻总时长最短的窗口，原始切点仍可在详情查看。快切任务及含快切的批次在视频生成前需要再次确认。可在服务端 .env 中配置 MUSE_PRICE_PER_SECOND_CNY（每申请秒的人民币参考价）。未配置时显示请求次数和申请秒数，不推测金额。估算不含剧本、图片、复审及重试。
