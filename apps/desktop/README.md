# Windows 桌面版（V2）

## 日常操作

1. 打开“原创一键发布”。
2. 选择或拖入本人拍摄剪辑的视频。
3. 输入一次标题。
4. 在自动抽取的 6 个关键帧中选择一张。
5. 选择封面是否显示标题、文字颜色和位置。
6. 勾选要发布的抖音、快手和 B站账号。
7. 完成原创与权利确认，点击一键发布。

演示模式会完整执行视频处理和状态流程，但不会发送任何平台请求；结果会明确显示“模拟完成”。正式模式下，平台返回创建成功后显示“等待平台审核”，不会把提交成功误写成已经公开。

## 平台设置

设置页不回显已保存的 Token 或 Secret。输入框留空代表保留原值；新值经主进程校验后使用 Windows 凭据加密保存到 Electron 用户数据目录。

抖音当前需要 Client Key、Access Token 和 Open ID。若希望自动刷新，还需保存 Refresh Token、Client Secret 和到期时间。

快手当前需要 App ID 和 Access Token。若希望自动刷新，还需保存 App Secret、Refresh Token 和到期时间。

B站需要 Access Token，以及应用审核后文档中提供或确认的上传接口和发布接口。因为接口能力与获批应用绑定，代码不硬编码未经批准的私人接口。

不要把真实 Token、Secret、平台密码或 Cookie 写入 `.env`、源码、截图、Issue 或聊天消息。

## 技术结构

- `src/main/main.ts`：窗口、文件选择、安全 IPC、媒体协议和一键发布编排。
- `src/main/media.ts`：FFmpeg 信息读取、关键帧抽取和必要转码。
- `src/main/platforms.ts`：抖音、快手和 B站官方接口适配。
- `src/main/settings.ts`：Windows 本机加密设置存储。
- `src/main/preload.ts`：暴露给页面的最小安全接口。
- `src/renderer`：单窗口 React 界面和关键帧封面 Canvas。
- `scripts`：不进入安装包的桌面渲染与媒体冒烟测试。

主视频不会被修改。抽取帧、封面和兼容版本写入系统临时目录，超过 24 小时会在后续启动时清理。正式发布前若源文件已经是 MP4/H.264/AAC，会直接使用原文件，避免无意义的再次转码。

## 构建与验证

```powershell
pnpm typecheck
pnpm build
pnpm dist:win
```

`dist:win` 需要从 Electron Builder 官方发布源下载 NSIS 辅助文件。在网络无法连接 GitHub Release 时，`release/win-unpacked` 仍是完整可运行应用，可以压缩成免安装版分发。

当前目标为 Windows x64。安装包没有商业代码签名证书，因此在下载分发场景中 Windows 可能显示来源提示；正式对外发布前应配置可信的代码签名证书。
