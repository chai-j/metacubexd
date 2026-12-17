# Hosted Config Companion

这个 fork 增加了一个“宿主配置伴侣”模式：它不替换你已经运行的 mihomo，而是直接管理现有的 `config.yaml`，通过 mihomo 自己的配置重载 API 让修改生效。适合 Homebrew / LaunchDaemon 等方式运行 mihomo、只把 WebUI 当静态页面的用户。

## 新增功能

- **代理提供者 → 添加 / 删除代理提供者**：支持单条协议链接（`ss`、`vmess`、`vless`、`trojan`、`hysteria`、`hysteria2`/`hy2`、`tuic`、`anytls`、`socks5`、`http`/`https`）和订阅链接（Clash YAML、Base64 URI 列表、纯 URI 列表）。
  - 协议链接会解析为本地代理提供者文件（`proxies/<name>-<hash>.yaml`）。
  - 订阅链接会生成 `type: http` 的提供者，由伴侣临时转换成 Clash 格式；之后 mihomo 的定时更新/手动刷新仍会经伴侣重新拉取。
  - 卡片右上角可删除提供者；如果仍有代理组通过 `use` 引用它，会二次确认并同时移除这些引用。
- **规则 → 编辑 / 拖动排序规则**：原有规则编辑弹窗现在在伴侣模式下可用，支持拖动排序、增删改，保存后重载配置。
- **规则提供者 → 添加 / 删除 / 编辑**：
  - 添加 `inline` / `http` / `file` 规则提供者，可选同时添加对应的 `RULE-SET` 规则（插入到 `MATCH` 前）。
  - 删除提供者；如果仍被规则引用，会提示并可选同时删除引用规则。
  - 对 `inline` 提供者可编辑 payload（增删条目）。
- **连接 → 添加为规则**：点击任意连接打开详情，点击“添加为规则”，按连接的主机/目标 IP/进程/端口/网络预填规则，可改类型、策略和插入位置（默认 `MATCH` 之前）。
- **配置 → mihomo WebUI 接入**：在配置页直接查看伴侣服务地址、控制 Token（可显示/复制），一键把 UI 部署到 mihomo 的 `external-ui` 目录、生成带 `controlBase`/`controlToken` 的 `config.js`，并把 `config.yaml` 的 `external-ui` 指向该目录（同时移除 `external-ui-url`）。

## 构建与启动

```bash
pnpm install
pnpm build:hosted
pnpm hosted --config /opt/homebrew/etc/mihomo/config.yaml --port 8099
```

也可以直接设置环境变量：

```bash
MIHOMO_CONFIG=/opt/homebrew/etc/mihomo/config.yaml PORT=8099 node apps/server/.output/server/index.mjs
```

打开 `http://127.0.0.1:8099`，连接地址默认填好为配置文件 `external-controller` 对应的地址（例如 `http://127.0.0.1:9090`），首次输入密钥后即可使用。伴侣只监听 `127.0.0.1`（除非显式设置 `HOST`）。

### 通过 mihomo 的 WebUI 访问（`http://127.0.0.1:9090/ui/`）

伴侣也可以在后台运行 API，同时让 mihomo 继续托管静态 WebUI。把静态 UI 部署到 mihomo 工作目录并写入 `config.js`：

```bash
pnpm setup:webui --dir /opt/homebrew/etc/mihomo/ui-fork
```

脚本会复制构建产物、生成带 `controlBase` / `controlToken` 的 `config.js`，并打印需要写入 `config.yaml` 的配置：

```yaml
external-ui: ui-fork
# external-ui-url 需要注释掉，避免启动时被官方 UI 覆盖
```

然后重启 mihomo，访问 `http://127.0.0.1:9090/ui/`。伴侣服务仍需要保持运行（例如用 Homebrew services 常驻），只是不再需要打开 8099 的页面。浏览器从 9090 跨域请求 8099 的 `/api/control` 已支持 CORS 预检与 token 鉴权。

### Homebrew 服务

从 `chai-j/tap` 安装后由 `brew services` 通过 launchd 常驻运行：

```bash
brew tap chai-j/tap
brew install metacubexd-companion
brew services start metacubexd-companion
```

默认运行在 `http://127.0.0.1:8099`，自动读取 `/opt/homebrew/etc/mihomo/config.yaml`；如需修改可通过 `MIHOMO_CONFIG` / `MIHOMO_HOME` / `PORT` 环境变量或包装脚本调整。查看服务地址、Token 和配置路径：

```bash
metacubexd-companion info
```

安装后可以用下面的命令把 WebUI 部署到 mihomo 的 `external-ui` 目录（也可以直接在配置页的“mihomo WebUI 接入”卡片中操作）：

```bash
metacubexd-companion-setup-webui --dir /opt/homebrew/etc/mihomo/ui-fork
```

Homebrew 的 `brew services start/restart` 不支持自定义命令输出；服务地址也会写入 `brew info` 的 caveats 和服务日志 `/opt/homebrew/var/log/metacubexd-companion.log`，需要查看完整地址/Token 时运行 `metacubexd-companion info`。

## 配置修改的安全保证

每次写入都会：

1. 先做 YAML 结构校验，并只拦截新引入的错误；
2. 用 `mihomo -t -d <home> -f <temp>` 验证候选配置（找不到 mihomo 二进制时跳过此步）；
3. 将旧配置备份到 `~/.config/metacubexd-companion/backups/`（保留最近 20 份）；
4. 原子写入 `config.yaml`；
5. 调用 `PUT /configs?force=true` 重载配置，不重启内核；
6. 如果重载失败，自动恢复旧配置并尝试重载旧配置。

YAML 编辑基于 AST，只改目标条目，现有的 `x-common` 锚点/合并键和其他 section 会原样保留。

## 环境变量

| 变量                   | 说明                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `MIHOMO_CONFIG`        | 必填；现有 mihomo `config.yaml` 的绝对路径                                   |
| `MIHOMO_HOME`          | 可选；mihomo 的 `-d` 目录，默认是配置文件的目录                              |
| `MIHOMO_API_URL`       | 可选；覆盖从配置中解析出的 Clash API 地址                                    |
| `MIHOMO_SECRET`        | 可选；覆盖配置文件里的 `secret`                                              |
| `MIHOMO_BIN`           | 可选；`mihomo -t` 验证用的二进制，默认自动查找 `/opt/homebrew/bin/mihomo` 等 |
| `PORT` / `HOST`        | 伴侣监听地址，默认 `8099` / `127.0.0.1`                                      |
| `COMPANION_PUBLIC_URL` | 可选；生成订阅转换 URL 时使用的外部地址                                      |
| `COMPANION_DATA_DIR`   | 可选；自动生成的 token 文件目录，默认 `~/.config/metacubexd-companion`       |
| `COMPANION_BACKUP_DIR` | 可选；配置备份目录                                                           |

## 注意事项

- 运行用户需要对 `config.yaml` 和 `proxies/` 目录有写权限；如果 mihomo 以 root 运行而伴侣以普通用户运行，需要调整文件权限或让二者使用同一个用户。
- UI 由伴侣在 `http://127.0.0.1:8099` 提供；如果改用 mihomo 静态 UI 指向伴侣，需要允许跨域并手动设置 `window.__METACUBEXD_CONFIG__.controlBase`。
- 订阅提供者的更新 URL 指向伴侣的 `/api/control/hosted/subscriptions/convert`，因此伴侣停止运行时，已有缓存节点仍可用，但订阅刷新会失败。
- 只支持直接编辑 `inline` 规则提供者的内容；`http`/`file` 规则提供者的内容由远端/文件决定，只能整体删除提供者。
