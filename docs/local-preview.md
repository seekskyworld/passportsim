# PassportSim 本机调试

## 运行网页版

在仓库的 `web/` 目录使用仓库指定版本的 Bun 构建前端。

```sh
bun install --frozen-lockfile
bun run build
```

下载并解压 [PassportSim v1.0.3 网页包](https://github.com/BlackHole1/passportsim/releases/download/v1.0.3/passportsim-1.0.3-web.tar.gz)。
只将其中的 `official.pebundle` 复制到 `web/dist/` 作为演示固件。
本地联网和外设模拟需要本分支的模拟器内核。从仓库根目录构建并安装它。

```sh
rustup target add wasm32-unknown-unknown --toolchain 1.93.0
RUSTUP_TOOLCHAIN=1.93.0 cargo build -p pemu-wasm --lib --target wasm32-unknown-unknown --profile wasm-release
cp target/wasm32-unknown-unknown/wasm-release/pemu_wasm.wasm web/dist/
```

普通版整机使用[官方四段包和本地准备脚本](hardware-parity.md)。准备后在 `web/` 目录启动本地服务。

```sh
bun src/local/serve.ts
```

打开[本地网页](http://127.0.0.1:4173/?lang=zh-CN&mode=advanced)。在「本机调试」输入玩法编号或官网链接，也可以直接选择本机文件。选择文件会清空编号。点击「确认加载」后才会切换镜像。取消或按 Esc 会保留当前固件。

官网下载通过本站中转，前端会校验大小和 SHA-256。本机文件由浏览器读取，请选择可信镜像，配套 ELF 可以和 BIN 一起选取。原来的文件拖放和「加载」按钮仍可使用。网页不会刷写实体 USB 设备。

应用源码和构建产物可以放在仓库外。模拟器无需预先登记应用、版本或本机路径。配网、麦克风和电池模型见[普通版整机说明](hardware-parity.md)。
