# 小智 AI 配网、麦克风与真机对照

本分支运行[第 72 号玩法](https://ai-passport.folotoy.cn/plays/72/)的原版合并镜像。验证范围为修订 8159，小智 2.1.0-xiaozhi.51，ESP-IDF 5.5.3。联网入口由 Wi-Fi 驱动状态决定，与固件版本无关。若官网更换固件，请重新核对版本和测试结果。

见[逐项对照表和复测方法](xiaozhi-checks.md)，可查蓝牙、供电、深睡与各项验证的范围。

## 在网页上操作

1. [构建前端和本分支的 WebAssembly 内核，开启玩法转发](../examples/key-check/README.md)。首次下载固件需要电脑联网。
2. 打开[本机小智模拟器](http://127.0.0.1:4173/?lang=zh-CN&mode=advanced&install=72)，点「确认加载」。等待屏幕出现「配置网络」。
3. 按模拟器的 OK。等屏幕显示 AI-PASSPORT 热点后，在设备外壳下方选择连接方式。屏幕里的 `192.168.4.1` 仅供模拟器内部使用，无需手机和真实 Wi-Fi 密码。
   - 「使用电脑网络」会请求本次运行的联网授权。电脑检查默认 IPv4 出口，模拟器通过虚拟客户端向固件提交配网。固件可向激活服务发送模拟设备 ID、客户端 ID 和固件版本。仅使用有权使用的测试身份。点击「断开电脑网络」停止转发。换固件或关机后需要重新授权。
   - 「仅离线模拟」只完成虚拟配网。固件仍会拿到虚拟 IP，无法访问激活服务。
   - 电脑出口显示连接时操作系统实际选用的本地 IPv4 地址和接口。模拟设备 IP 来自内部 DHCP，不能用来从手机访问设备。网络切换后可断开再连接，重新检查出口。收发字节数统计模拟网关的流量，不能用来判断账号是否已激活。
4. 要测试输入，可以点「开启麦克风」，确认后再允许浏览器访问。浏览器的音频块会进入当前模拟器的内存日志。顶部按钮可停止录音，切换固件也会释放音轨。其他固件可从高级模式的音频卡片选择「麦克风」后开启。不要在录音时输入敏感内容。

5. 说话时观察「麦克风输入」。如果电平不动，检查浏览器的站点权限、系统的麦克风授权和当前输入设备。如果显示「模拟设备正在接收音频」，说明有声音进入模拟器。按固件提示完成联网和激活，按「对话」，等屏幕显示「聆听中」再说话。输入电平不能证明云端已收到语音或返回结果。

这份合并镜像没有附带对应的应用 ELF 文件。高级模式的「UI 树」会提示如何补充文件，缺少 ELF 不影响屏幕和麦克风。不要使用其他版本的 ELF。

## 联网边界

小智使用[模拟器的统一网络出口](hardware-parity.md#使用电脑网络)。固件通过虚拟 DNS 查询服务地址，本机服务使用系统解析器并转发公网 TCP 与 UDP。目标由固件决定。固件自行与 `api.tenclass.net` 进行 TLS 握手和证书校验。

实测时，在独立测试浏览器中允许 TLS 握手并拦截应用数据。固件已校验服务端证书。正式使用时点击并确认「使用电脑网络」会放行应用数据。模拟器不会自动登录或绑定账号。语音对话还依赖激活服务下发的 MQTT 配置和后续协商的 UDP 会话。不能从 HTTPS 握手成功推断它们可用。

模拟器用浏览器本地保存的随机种子生成模拟 MAC，不复制真机身份。清除站点数据会改变种子。重载固件会重建闪存，种子不会保留所有 NVS 内容。原版合并镜像缺少真机出厂的 Key 和 ProductKey，固件报告小程序绑定与令牌广播不可用。

## 模拟范围

| 环节 | 实现和限制 |
|---|---|
| 启动 | 从镜像中恢复经过指令特征校验的函数，补充 BLE 控制器休眠开关、Wi-Fi 省电模式、逐条扫描、清空扫描结果和当前接入点查询。只记录休眠状态，不估算射频功耗。 |
| 热点 | 模拟 AP 启停事件和独立的 AP 收发路径。固件自己启动 DHCP 服务和 HTTP 配网页。没有在电脑上广播热点。 |
| 配网 | 选择开放的 PassportSim-Lab 网络和固定 BSSID 后，虚拟客户端用静态地址 192.168.4.2 通过 ARP、TCP 向固件 192.168.4.1 提交一次 `POST /wifi`。地址和表单固定，未实现完整手机或通用热点。 |
| 获取地址 | 固件通过自己的 lwIP 客户端向模拟局域网请求 DHCP 地址。虚拟客户端不会读取宿主机网络或转发固件流量。 |
| 音频 | 在 Chromium 用合成输入验证了采集、音频块投递和停止。固件初始化时会记录 I2S 重复关闭告警，之后编解码器成功打开。麦克风灵敏度、回声消除和真实扬声器音质仍需实测。 |
| 其他外设 | 没有真实手机配对或射频热点。NFC、电量、唤醒等模型的限制见[工作原理](i18n/zh-CN/overview.md)。 |

## 对照真机串口

本地网页对这版镜像使用 `device` 时序。可用同版真机从冷启动到首次获取 IP 的 IDF 串口日志做严格比对，保留 IDF 毫秒时间戳并关闭 ANSI 颜色。模拟器在第 11 秒按下 OK，150 毫秒后释放，第 13 秒添加虚拟接入点。手动输入时刻的差异也会计入结果。使用本地日志，不要将其提交到仓库。

```sh
PASSPORTSIM_XIAOZHI_BIN=/path/to/play72.bin \
PASSPORTSIM_XIAOZHI_REFERENCE=/path/to/board.log \
cargo test --profile ci-test -p pemu-machine --test xiaozhi -- device_timing --ignored --nocapture
```

测试检查版本、ADC 按键校准、显示初始化、BLE 控制器与广播、CW2017 版本和电池配置、首次有效电量与采样周期、I2S 收发采样率切换、编解码器打开与重复关闭告警、热点启动、首次获取地址的顺序及时间戳。缺项或差异会导致失败。仅输出预定义的事件名和时间，不输出原日志中的设备身份。未提供参考文件时只运行模拟器回归。即使所有选定事件一致，仍需在相同条件下对照屏幕、按键、音频波形、无线交互、供电和唤醒。

## 复测与更新特征

准备原版合并镜像，SHA-256 为 `bf7418b79dab9c7f6c4fb7c0340cbffd3d85afcf29156ca682e023de2f02cfdf`。测试从冷启动开始，注入按键和虚拟接入点，检查无线绑定、热点启动、连接状态及 DHCP 地址。

```sh
PASSPORTSIM_XIAOZHI_BIN=/path/to/play72.bin cargo test --profile ci-test -p pemu-machine --test xiaozhi -- --ignored
```

特征参考来自[对应版本源码](https://github.com/arraylee/ai-passport-xiaozhi-custom/tree/ff56f1ccc2541957ba470fa591fe10ce26a7cc70)与 [C3 Lite 工具链](https://github.com/FoloToy/ai-passport-idf-lite/releases/tag/v5.5.3-c3-lite.1)。生成器只使用同一次本地构建的合并镜像和 ELF。网上下载的镜像与本地 ELF 的布局可能不同，不能直接配对。

```sh
export PASSPORTSIM_XIAOZHI_MERGED=/path/to/rebuilt-merged.bin
export PASSPORTSIM_XIAOZHI_ELF=/path/to/trae_card.elf
cargo test -p pemu-hle --test corpus_image_symbols -- --nocapture
cargo test -p pemu-hle --test corpus_image_symbols -- print_ --ignored --nocapture --test-threads=1
```

只将核实过的差异合入 `specs/hle/idf-5.5.3/` 的规则和变体。保留原有语料的匹配规则。对于重名候选，使用调用关系消歧，例如用 `esp_netif_receive` 的调用目标确定 `esp_event_post`。最后用上述原版镜像测试复核。仓库不包含下载的固件、重建的 ELF 或设备凭据。
