# AI Passport 普通版整机对照

[打开本机模拟器](http://127.0.0.1:4173/?lang=zh-CN)。首次启动进入普通版「即刻开玩」。从本机历史恢复的设备会先运行上次安装的固件。点击「恢复默认固件」可回到公开默认版本。

## 以哪台机器为准

本地预览采用 FoloToy 的普通版硬件配置。结合[官方产品规格](https://ai-passport.folotoy.cn/product/)、[首次使用指南](https://ai-passport.folotoy.cn/guides/getting-started/)、[默认固件发布包](https://github.com/FoloToy/ai-passport-default-firmware/releases/tag/v0.9.0-preview.3)和[仓库板级参数](../boards/ai-passport.toml)核对。Motion 版配备 QMI8658A 六轴传感器，本配置没有该器件。早期身份卡固件的首页与公开预览版不同。尚未接入购买的实物或取得该机的同版记录。

| 项目 | 普通版依据 | 模拟器已验证的行为 | 边界 |
|---|---|---|---|
| 主控和闪存 | ESP32-C3，8 MiB | 原始引导程序、分区表、应用和安装器按发布包地址装载。串口报告普通版，进入六格首页 | 验证了主应用启动，安装器无线换装流程未验证 |
| 屏幕和背光 | ST7789P3，240×320，GPIO21 | 实际固件绘制开机标志、首页和番茄钟，关机后屏幕熄灭 | 未测亮度、色差和刷新延迟 |
| 电源与功能键 | 左侧电源键，右侧三键，GPIO0 分压 | 按住电源键约 2 秒关机，约 0.5 秒开机。用右键导航进入番茄钟。Key Check 依次按上、上、下、确认，计数为 1、2、1、0 | 按压手感、组合键和实物消抖误差待测 |
| 供电和电量计 | 官网标称 500 mAh，CW2017 | 网页以标称容量积分。切换 USB 会改变净电流。换固件保留电量、温度、USB 插拔及主机端口状态 | 芯片内电池曲线独立于标称容量。负载、内阻、掉电阈值和续航是估算，未计无线、扬声器功耗 |
| NFC | 独立被动标签 | 写入 NDEF 后切换本地固件再恢复默认固件，仍可读回原数据 | 模拟读卡器，未对接手机 NFC |
| 音频 | ES8311，I2S | 默认固件开启 16 kHz 单声道编解码器。网页检测到断电、暂停或换固件时释放麦克风，开机后需手动开启 | 使用浏览器合成音轨验证。电源轮询约 500 ms，后台标签页可能延迟。实机声学表现、增益和回声消除尚未校准 |
| 身份和无线 | 设备身份不随刷机改变 | 同一浏览器站点的模拟身份保持稳定。应用共用设备时序 | 无真实出厂密钥。蓝牙、Wi-Fi 仍需固件支持。当前公开包未匹配完整蓝牙函数，虚拟无线无法直接连接实体手机 |
| 存储和恢复 | 同一台设备换固件后板载外设仍在 | 同页换固件时保留上述板级状态。普通入口从本机历史恢复最近安装的合格镜像 | 刷新网页后从原镜像重新启动。电量、NFC 数据、运行中产生的 NVS 设置和录音不会跨刷新保存。含设备身份区的备份不自动保存 |

普通版、社区玩法和本地镜像共用 `device` 时序。特定玩法的协议适配另见[小智兼容性测试](xiaozhi-checks.md)，其测试结果仅对相应固件成立。

## 本机安装与复测

先按[构建说明](../examples/key-check/README.md)生成本分支的网页、WASM 和 Key Check。然后在 `web` 目录执行以下命令。安装程序先校验官方压缩包及每段 SHA-256，再写入本机预览目录。仓库不附带设备镜像。

```sh
gh release download v0.9.0-preview.3 --repo FoloToy/ai-passport-default-firmware \
  --pattern '*partitions.zip' --dir /tmp --skip-existing
python3 scripts/prepare-standard.py /tmp/ai-passport-offline-v0.9.0-preview.3-partitions.zip
bun src/local/serve.ts
```

本机存在普通版包时默认优先加载。地址参数 `?firmware=demo` 可临时进入原有 BSP 演示，`?firmware=standard` 可跳过历史记录。没有安装普通版包的构建会沿用演示固件或等待导入。

在 `web` 目录运行 `PEMU_WEB_PORT=4186 bun run e2e standard.spec.ts --project=chromium`。测试以普通版固件和 Key Check 驱动浏览器，覆盖开关机、换固件、非法文件拒绝、按键、USB、电池、NFC、历史恢复和麦克风释放。可设置 `PEMU_E2E_OWNER_BIN="$PWD/dist/key-check.bin"` 运行 `history.spec.ts`，验证存储不可用、历史下载与删除。

更换开发板批次时，先核对开机页、硬件版本和应用版本，再用同一输入序列记录串口、屏幕和供电差异。请勿公开二维码或出厂密钥。

## 快照一致性

设备模式会随模拟时间更新电池并安排下一次采样，这两项会改变快照。普通版电池逻辑接入后，使用 macOS arm64 重新记录了 `tests/golden/cross-host/parity.txt` 中的设备状态及快照摘要。独立副本停用电池更新可复现旧基准。画面、音频、串口、指令数、虚拟时间、追踪和快速模式基准均未改变。

用 `cargo test --locked --profile ci-test -p pemu-milestones --test cross_host` 检查从快照继续和从头运行的结果。该测试检查模拟器的可重复性。实机对照仍需同一硬件版本和固件的测量记录。
