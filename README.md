# 原创一键发布

一个只面向本人拍摄、本人剪辑并拥有完整发布权的视频的多平台分发工具。

当前推荐使用 V2 Windows 桌面版。它把日常操作压缩成一个窗口：选择视频、输入标题、从视频关键帧中选择封面，然后一键提交到抖音、快手和 B站。视频号和小红书暂不出现在这一版中，将在后续版本单独优化。

## V2 Windows 桌面版

已实现：

- 点击选择或拖入 MP4、MOV、MKV、AVI、WebM 视频。
- 自动读取时长、分辨率和编码信息，并抽取 6 个候选关键帧。
- 从关键帧制作 1080×1440 封面，可选白色/黄色标题及居中/靠下排版。
- 视频不兼容时，使用应用内置 FFmpeg 自动转为 H.264/AAC MP4。
- 同一页面选择抖音、快手和 B站，查看各平台独立上传进度与结果。
- 演示模式明确标注“不会上传”，用于无账号配置时验证完整流程。
- 正式模式只调用获批的官方接口；未配置的平台不能被误选或伪装成功。
- 平台 Token 和应用密钥由 Electron `safeStorage` 使用 Windows 本机凭据加密保存，不写入仓库。
- 渲染页面启用上下文隔离和沙箱，不具有 Node.js 或任意文件系统权限。

### 使用免安装版

开发机生成的文件位于 `apps/desktop/release/OriginalPublisher-0.2.0-Windows-x64-portable.zip`。解压后双击 `原创一键发布.exe` 即可运行。

首次使用建议保持“演示模式”，完成一次视频选择、封面生成和模拟发布。申请并获得平台应用发布权限后，再进入“平台设置”填写官方授权参数并切换到“正式发布”。应用不保存平台密码或 Cookie。

### 本地开发

需要 Node.js、pnpm 和 Windows 10/11。FFmpeg 会作为项目依赖下载，不要求系统单独安装。

```powershell
pnpm install
pnpm desktop:dev
```

构建桌面应用：

```powershell
pnpm desktop:build
```

生成 x64 NSIS 安装器：

```powershell
pnpm desktop:dist
```

更详细的桌面版配置和架构说明见 [`apps/desktop/README.md`](apps/desktop/README.md)。

## 正式发布的前置条件

- 抖音：获批用户 OAuth、视频上传和 `video.create.bind` 等发布权限。
- 快手：获批 `user_video_publish`，并完成发起上传、分片上传和发布所需授权。
- B站：完成开放平台身份及应用审核，再按获批文档配置上传、发布和 Token 刷新接口。

如果平台没有批准自动发布权限，本项目不会使用 Cookie、模拟点击、绕过验证码或其他非官方自动化方式。

## 原创与权利边界

每次发布前必须确认视频由本人拍摄和剪辑，并拥有完整发布权。即使视频主体是本人创作，背景音乐、他人肖像、场地、字体和第三方素材仍需分别确认授权。系统只做格式兼容、关键帧抽取、封面排版和字段适配，不下载、搬运、去水印或二次发布他人作品。

## V1 管理端

原有的 Next.js 管理端、NestJS API、Worker、PostgreSQL、Redis、MinIO 和 Docker Compose 实现仍完整保留在 `apps/web`、`apps/api`、`apps/worker` 与 `packages` 中，便于将来需要多账号团队审核、排期和审计时继续演进。V2 桌面版不依赖这些服务。
