# 小智 AI 离线配网

本分支运行[第 72 号玩法](https://ai-passport.folotoy.cn/plays/72/)的原版合并镜像。验证范围为修订 8159，小智 2.1.0-xiaozhi.51，ESP-IDF 5.5.3。只有这一版的在线玩法会显示配网按钮。若官网更换固件，请重新核对版本和测试结果。

## 在网页上操作

1. [构建前端和本分支的 WebAssembly 内核，开启玩法转发](../examples/key-check/README.md)。首次下载固件需要电脑联网。
2. 打开[本机小智模拟器](http://127.0.0.1:4173/?lang=zh-CN&mode=advanced&install=72)，点「确认加载」。等待屏幕出现「配置网络」。
3. 按模拟器的 OK。等屏幕显示 AI-PASSPORT 热点后，点固件栏的「连接虚拟 Wi-Fi」。不用连接电脑或手机的 Wi-Fi，也不用输入真实密码。
4. 串口出现 `sta ip: 10.23.0.100` 说明固件已在虚拟局域网取得地址。此后解析 `api.tenclass.net` 失败属于当前网络限制。要从头重试可重新加载玩法。

## 模拟范围

| 环节 | 实现和限制 |
|---|---|
| 启动 | 从镜像中恢复经过指令特征校验的函数，补充 BLE 控制器休眠开关、Wi-Fi 省电模式、逐条扫描、清空扫描结果和当前接入点查询。只记录休眠状态，不估算射频功耗。 |
| 热点 | 模拟 AP 启停事件和独立的 AP 收发路径。固件自己启动 DHCP 服务和 HTTP 配网页。没有在电脑上广播热点。 |
| 配网 | 选择开放的 PassportSim-Lab 网络和固定 BSSID 后，虚拟客户端用静态地址 192.168.4.2 通过 ARP、TCP 向固件 192.168.4.1 提交一次 `POST /wifi`。地址和表单固定，未实现完整手机或通用热点。 |
| 获取地址 | 固件通过自己的 lwIP 客户端向模拟局域网请求 DHCP 地址。虚拟客户端不会读取宿主机网络或转发固件流量。 |
| 仍需验证 | 真实手机配对、互联网访问、云端激活和语音对话未打通。屏幕和按键可用于本流程。音频、NFC、电量和其他外设的精度见[工作原理](i18n/zh-CN/overview.md)。 |

要验证在线对话，需先在宿主层实现用户可控的网络转发，逐项核对 DNS、时间同步、TLS 证书校验和服务传输协议，再用授权的测试设备身份验证激活、麦克风采样与扬声器播放。不同固件的驱动特征和外设使用情况可能不同，应逐版用原镜像和真机日志对照。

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
