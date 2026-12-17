# Gravity 本机 ComfyUI 执行器

首轮接入版本：`gravity-comfy-1`。官方 ComfyUI 固定提交：
`b5a432157de6b8884f81104cd02926adf4d597e4`（本机报告 0.43.0）。

## 已接入的范围

- PostgreSQL 持久化任务、排队、租约、进程重启后的查询恢复。
- 实际可执行的 `GravityDiagnostic`、`GravityGenerate`、`GravityDeliver` 节点。
- 图片、视频试片、用户确认后的完整视频执行接口。成片复用已确认的第一镜，不重新生成该镜。
- MiniMax 经 Gravity 的固定服务代理调用；继续使用管理员已保存的密钥、权限、额度与提供方任务记录。
- 视频逐帧解码检查、时长检查、音轨解码检查和保留声音的拼接。要求有声音的工作不能静默交付无音轨结果。
- 结果按实际文件长度和 SHA-256 验证，保存到 Gravity 私有目录后才标记成功。
- 用户下载并回传文件哈希后结算。试片同轮共一次，完整成片再一次；恢复不重置轮次。
- 删除账号/任务后，数据库触发持久化文件清理。处理进程删除 Gravity 文件、ComfyUI 输出及历史；离线时保留待清理记录。

**当前没有迁移现有桌面客户端的生成入口，也没有提交真实收费模型验收。**
新接口已提供，不等于客户端已调用。2026-11-02 补入 Gravity 服务端的声画分析、专业脚本、意图核对与成片声画核对；ComfyUI 负责执行媒体生成与拼接。模型核对能力仍需真实素材验收，技术检查、模型判定和用户确认是独立状态。

## 本机启动

仓库根目录，已安装 `uv`、Node 和项目依赖：

```sh
git clone https://github.com/Comfy-Org/ComfyUI.git work/runtime/comfyui
git -C work/runtime/comfyui checkout b5a432157de6b8884f81104cd02926adf4d597e4
uv venv --python 3.12 work/runtime/comfyui/.venv
uv pip install --python work/runtime/comfyui/.venv/bin/python -r workflows/comfyui/requirements.lock.txt
node scripts/production-worker.mjs --migrate
node scripts/comfy-local.mjs
# 另一个进程：
node scripts/production-worker.mjs --watch
```

Windows PowerShell 使用同一份固定依赖，安装命令中的 Python 路径改为：

```powershell
uv pip install --python "work/runtime/comfyui/.venv/Scripts/python.exe" -r workflows/comfyui/requirements.lock.txt
& "work/runtime/comfyui/.venv/Scripts/python.exe" -B workflows/comfyui/test_nodes.py
& "work/runtime/comfyui/.venv/Scripts/python.exe" -B scripts/test-production-media.py
```

其余 clone、checkout、创建虚拟环境、迁移和 Node 启动命令相同。启动脚本自动选择 Windows 的 `Scripts/python.exe` 或 macOS/Linux 的 `bin/python`，支持中文、空格及 `#` 路径；保留 Windows 系统目录和临时目录变量，但不继承数据库、模型密钥或用户令牌。Windows 的私有存储目录使用绝对盘符路径，并由部署者限制该目录的 Windows ACL；POSIX `mode` 不代替 Windows ACL。

`apps/site/.env.local` 中配置以下值，或者由部署环境注入：

```dotenv
GRAVITY_COMFY_URL=http://127.0.0.1:8188
GRAVITY_COMFY_BROKER_URL=http://127.0.0.1:3000
GRAVITY_COMFY_BROKER_SECRET=<独立随机密钥，至少32字符>
GRAVITY_PRODUCTION_STORAGE=<私有文件目录的绝对路径>
# 复用现有服务端数据库连接与 GRAVITY_AI_CONFIG_KEY，不在此处复制密钥。
```

启动脚本仅把 broker 专用密钥传给 ComfyUI，**不传数据库连接、模型密钥或用户会话令牌**。只加载本仓库的 Gravity 自定义节点，使用 CPU 运行 API 工作流；不需要下载本地生成模型权重。

当前适配器只允许回环地址。服务器部署时，先将 Gravity worker 与 ComfyUI 同机部署并配置进程守护、私有存储、备份与访问控制；跨机部署需要新增经过认证的内网网关，不能直接放开 8188。

## 管理员查看

`/admin/production/workflows`：连接状态、处理进程心跳、固定每页 6 条的执行记录、免费诊断和节点图下载。

- `media.workflow.json` 可导入本机 ComfyUI 查看实际节点。
- `media.api.json`、`diagnostic.api.json` 为 API 格式模板，模板里的 UUID 是占位值。
- 实际提交由 Gravity worker 替换任务 ID。管理员导入图不应填入用户资料或提供方密钥。
- 成片与试片是两次独立入队，等待确认不会占用 ComfyUI 执行槽。

免费检查命令：

```sh
node scripts/production-worker.mjs --diagnostic
node scripts/production-worker.mjs --status
```

## 客户端接入合同

所有 `/api/v1/production` 请求使用现有用户 Bearer 会话。创建任务另校验当前工作空间、档案与任务归属。

1. 视频先 `POST /api/v1/production/prepare`：`taskId`、`requestKey`、`brief`、可选 `referenceVideo`。`brief` 包含用户原话 `intent`、按时间排序的 `revisions`、总时长 `duration`（4–120 整秒）、`ratio`（9:16 / 16:9）、`audio`（native / silent）和可选已确认的 `confirmedSpeech`（shot/kind/speaker/text）。参考为不超过约 7 MB 的 MP4 data URL，客户端可先用既有保声压缩工具处理。
2. 服务端先加密保存原始资料，探测真实媒体时长/音轨，使用现有 Qwen 音视频分析服务观察完整连续画面与声音，再通过现有文本代理生成专业脚本并核对原话。按镜头记录目的、视角、构图、运镜、起始/结束状态、连续动作、声音、参考时间窗口和逐项验收标准。结构或语义核对不通过，不创建试片；最多修订一次。
3. `GET /api/v1/production/prepare/:id` 返回本人资料状态、脚本与版本，不返回源视频字节。状态为 reference / script / compiling / ready / failed，长期未更新显示 interrupted。同 requestKey 只读取原进度，不重复调用模型；明确重试使用新 requestKey。新版资料会使旧版失去创建试片资格。
4. `ready` 后用户决定生成试片，`POST /api/v1/production/jobs {kind: trial, taskId, requestKey, preparationId, version}`。客户端不能替换服务端已核对的镜头请求。每镜最多 15 秒、最多 12 镜，参考窗口暂限 2–6 秒并保留声音。单图仍使用既有 `kind:image` + `payload` 合同，本轮未新增图片创意规划。
5. 同轮试片调整传入 `previousTrialId`。旧版本随新试片创建失去确认资格；已确认的试片不能原地修改。
6. `GET /api/v1/production/jobs/:id` 查询本人任务和加密存储后的声画核对报告；`?artifact=1` 下载保存的文件。`status` 只表示技术执行；`reviewStatus` 单独表示 pending / running / close / different / uncertain / unavailable。管理员仅看到状态，不读取原话、参考或报告正文。
7. 下载并验证后 `POST .../:id {action: delivered, sha256}`。失败或仅提供方返回成功都不结算。试片同轮一次，完整成片再一次。
8. 用户确认试片：`POST .../:id {action: approve, version}`。核对尚在执行时不允许继续；有偏差、不确定或服务不可用时，必须明确附带 `acknowledgeReview:true` 表示用户看过问题仍决定继续。服务器创建成片并复用试片、原始不可变资料；不接受确认请求带入的新脚本。
9. 核对只分析已校验哈希的实际视频，逐镜检查原话、视角、动作、声音与连续性。结果绑定资料版本及成片哈希；不确定不会变为通过，不自动发起收费修复。核对服务中断不自动重试，用户可 `POST .../:id {action: review, sha256}` 重试 unavailable 状态。
10. 生成失败可请求 `{action: resume}`。优先恢复旧 Comfy 任务；已有提供方编号继续查询。提交结果不明且无提供方编号时拒绝再次提交。

客户端迁移时必须同时实现资料版本更新、下载验签、保存回执、试片确认和任务状态显示；不能仅把现有提交地址替换掉。

## 恢复边界

ComfyUI 的 `/prompt` 虽接受客户端 UUID，**不保证重复 UUID 只执行一次**。Gravity 先提交数据库状态转换，再发一次 HTTP；超时只查 `/history/:id` 与 `/queue`。重启后历史不存在时标记“需要核对原任务”，不会猜测为失败后再生成。

提供方代理以 `job + shot` 为固定请求键，提交回执加密保存。同步图片接口在响应丢失且没有可恢复任务编号时不能自动确定是否已生成，保留不确定状态，不自动重复付费请求。

官方协议：[ComfyUI 路由](https://docs.comfy.org/development/comfyui-server/comms_routes)。本实现同时核对了固定版本的 `server.py`。

## 验证

- 真机：持久化队列 → 官方 ComfyUI → 实际测试 PNG → 哈希校验 → Gravity 保存。
- 独立 PostgreSQL：并发去重、租约、超时恢复、不明结果、精确版本确认、同轮调整、交付去重、删除清理记录。
- Python：真实图片输出、真实两镜头拼接、连续帧顺序、两段实际音频、私有下载地址拒绝、复用已确认试片。
- 原 MiniMax 代理回归、站点类型检查；管理面板桌面/手机/离线状态验证。

真实收费图片、H3 原生声音/动作质量、多用户压力、服务器部署和桌面入口迁移尚需分别验收；不把免费连通测试当成这些项目已通过。

## 本轮声画准备与核对验证

`python scripts/test-production-media.py` 使用相同 Comfy 虚拟环境执行，检查真实连续帧、前后两段可解码声音和参考窗口裁切。新 helper 只接收文件，不接收模型密钥；服务端默认使用本地 Comfy Python，也可用 `GRAVITY_MEDIA_PYTHON` 指向部署者配置的绝对 Python 路径。部署必须包含 `scripts/production-media.py` 及 av/imageio-ffmpeg 依赖。

新迁移 `0023_production_creative.sql` 保存加密准备资料、核对状态与加密报告。脚本、准备/核对并发、断线不重提、版本锁定和授权边界由测试替身验证；这些测试不证明模型实际审美或理解质量。真实参考 → 专业脚本 → H3 试片 → 用户确认 → 成片 → Qwen 核对仍需付费联调。

参考接口边界已核对 [MiniMax H3 官方文档](https://platform.minimax.io/docs/api-reference/video-generation-v2-create)；本版主动使用较窄的参考窗口与分辨率合同，不开放任意提供方参数。

内部 broker 连接固定走 loopback 直连，不读取系统代理，也不跟随重定向；供应商错误只保留固定分类。生成记录若提示 MiniMax 余额不足，App 的每日剩余成功次数不会替代上游 H3 按量余额。
