# PassportSim 本机调试

## 运行网页版

在仓库的 `web/` 目录使用仓库指定版本的 Bun 构建前端。

```sh
bun install --frozen-lockfile
bun run build
```

下载并解压 [PassportSim v1.0.3 网页包](https://github.com/BlackHole1/passportsim/releases/download/v1.0.3/passportsim-1.0.3-web.tar.gz)。
只将其中的 `official.pebundle` 复制到 `web/dist/` 作为演示固件。
[小智配网和激活通道](../../docs/xiaozhi.md)需要本分支的模拟器内核。从仓库根目录构建并安装它。

```sh
rustup target add wasm32-unknown-unknown --toolchain 1.93.0
RUSTUP_TOOLCHAIN=1.93.0 cargo build -p pemu-wasm --lib --target wasm32-unknown-unknown --profile wasm-release
cp target/wasm32-unknown-unknown/wasm-release/pemu_wasm.wasm web/dist/
```

普通版整机使用[官方四段包和本地准备脚本](../../docs/hardware-parity.md)。准备后在 `web/` 目录启动本地服务。

```sh
bun src/local/serve.ts
```

打开 [846 三合一计时器](http://127.0.0.1:4173/?lang=zh-CN&mode=advanced&install=846)。
也可以把官网玩法链接拖到模拟器页面的 NFC 区域外，或点「本机调试」粘贴链接或输入编号。
确认后，模拟器通过本站的玩法转发服务获取固件，校验大小与 SHA-256，随后替换当前固件。
取消或按 Esc 会保留当前固件。原来的文件拖放和「加载」按钮仍可直接使用。

官网「安装最新版」使用 Web Serial 连接实体设备。这里的操作都在浏览器模拟器内完成，模拟器不会出现在官网的 USB 设备列表里。

## 构建可选的 Key Check 示例

1. 使用 [FoloToy CodeLabs C3 Lite starter](https://github.com/FoloToy/ai-passport-idf-lite/releases/tag/v5.5.3-c3-lite.1) 和 ESP-IDF 5.5.3。
2. 在独立的 starter 副本中，用本目录的 `app_case.c` 替换 `main/app_case.c`，激活工具链并在 starter 根目录运行 `bash tools/fast-build.sh`。
3. 将 `build/merged.bin` 和 `build/FoloToy-AI-Passport.elf` 分别复制为 `web/dist/key-check.bin` 和 `web/dist/key-check.elf`。ELF 可能包含本机路径，请将这些构建产物留在本机。
4. 打开 [Key Check](http://127.0.0.1:4173/?lang=zh-CN&mode=advanced&install=key-check)，点击「确认加载」。先按两次上，再按下和确认，计数依次为 1、2、1、0。计数范围为 0 到 99。控制台可查找 `key_check` 日志，UI 树可查看控件。

也可以直接把配套的 BIN 和 ELF 文件一起拖入模拟器。示例源码遵循本目录的 [MIT 许可](LICENSE)。
