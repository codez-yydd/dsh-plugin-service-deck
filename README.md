# 服务 · dsh-plugin-service-deck

DeepSeek Harness（DSH）的本地服务工作台。它在当前会话的**原生 Conversation View 标签栏**中增加“服务”页，用类似 IDEA Services 的左右布局查看、运行和停止当前工作区的本地服务。

- npm 包名：`dsh-plugin-service-deck`
- 插件显示名：**服务** / **Services**
- GitHub 仓库名：`dsh-plugin-service-deck`
- 运行版本验证：DSH `0.3.0-rc.3`、Node `20.19.5`
- 当前版本：`0.1.1`

## 功能

- “服务”是原生 `conversation.view` 标签，不是顶栏 DOM 注入或 `views.actions` 菜单项。
- 左侧按类型分组的服务树可拖拽调宽，也可聚焦分隔条后用方向键调整；宽度保存在浏览器本地。
- 每个服务显示名称、相对路径、运行状态；支持当前工作区刷新。
- 右侧选中服务后可**运行、停止、重启**，并显示 Host 生成的只读启动命令。
- 每个服务有独立日志：区分 `stdout`、`stderr` 与系统行，支持清空、跟随、自动滚动与主机内存限量。
- 同一工作区可并行运行多个服务；**同一工作区的不同会话共享同一份服务状态和日志**，所以另一个会话也能看到并停止它。
- 不同工作区按工作区 ID 隔离；浏览器不能指定目录、命令、参数、环境变量或工作区 ID。
- 运行中删改 `package.json` 或切换分支导致服务从扫描结果消失时，仍保留它的停止/日志入口并标记“已移除”；此时不能再次运行或重启。
- 静态扫描不执行任何项目脚本；只有点击“运行”后才启动。

### 0.1.1 扫描修正

- Spring Boot 只按类级启动证据发现：`@SpringBootApplication` 配合 `main`，或 `main` 中调用 `SpringApplication.run` / `SpringApplication.from` / `SpringApplicationBuilder` / `new SpringApplication(...)`。父 POM、插件或依赖本身不再足以把模块里的每个 `main` 当成 Boot 应用。
- 真正的普通 Java 单项目入口仍然保留；Boot 模块中没有启动证据的工具 `main` 不会降级成普通 Java。库模块里的杂项 `main` 会过滤。
- 类名标题改为启动类简名（例如 `Application`），相对路径继续显示模块或工程位置。
- Node 每个 package 只列一个默认应用入口，优先 `dev`，其次 `start`、`serve` 等。工作区聚合转发脚本、组件库导出构建脚本、Storybook 库脚本和测试/构建脚本不列；真实的 Vue/Vite 应用、单项目、Electron 应用以及独立的配套前端包保留各自入口。
- 过滤明确的非应用路径与辅助项目，如 `tests`、`docs/benchmarks`、`examples`、`mock`、`playground`、显式 `IsTestProject` 和更新辅助项目；不会因为 `src/main/java` 下存在 `example` / `demo` 包或 `DemoApplication` 类名而误删真实启动类。

## 安装与启用

本仓库不自动安装到任何 DSH 配置，也不发布或推送。

1. 在 DSH 中打开 **Plugins（插件）**，选择添加本地插件。
2. 指向本目录的绝对路径。`package.json` 已声明：
   - `dsh.bundle.patch: ./service-deck.yml`
   - `dsh.client.platform: web`
   - `exports["./client"]`、`./locale/*.json`、`./icon`
   - `engines.dsh: ^0.3.0-rc.3`
3. 启用 `服务` bundle/row。无需构建步骤，没有 npm 依赖。
4. 打开一个**非空白**的会话（空白首页不显示 Conversation View 标签栏），点击顶部“对话 / 轨迹”同一栏中的 **服务**。

也可以本地打包后交给 DSH 安装：

```sh
npm pack
dsh plugin add ./dsh-plugin-service-deck-0.1.1.tgz
```

后一条命令来自 DSH 内置插件文档。本次开发**没有实际执行安装**，没有改动用户的 DSH profile 或插件配置，也没有把本插件安装到本机 DSH；安装后需要在 DSH 的插件界面确认/启用，并在新会话中查看效果。

不要把本目录直接复制到 `$DSH_HOME` 或手工修改 DSH profile；本地目录应通过 DSH 的插件安装入口接入。

## 实际挂载位置

在本机 DSH `0.3.0-rc.3` 上通过实时 Slot 检查确认：

- `conversation.view` 是 `list` / `session` scope，由 `conversation.session` 声明。
- 现有标签：`chat`（order `0`）、`trajectory`（order `10`）。
- 本插件注册：`name: "conversation.view"`、`id: "service-deck"`、order `20`、`label: () => t("viewLabel")`。
- `conversation.session.header.views.actions` 只是标签栏尾部“更多视图”菜单的扩展点，**没有使用**。
- `conversation.session.header.utilities` 是右侧工具区，也没有用来伪造标签。

客户端入口是纯 JavaScript 浏览器模块：

```js
window.__ModuleLoader__.load({
  id: 'dsh-plugin-service-deck',
  factory(require) {
    // React 来自 DSH 浏览器模块表
    return { inject: ['slots', 'locale'], apply(ctx) { /* ... */ } }
  },
})
```

`client.js` 只注册一个原生 slot 和 `serviceDeck` 词典，不导入 Harness Client 内部包，不修改 `document.body`，也不读取其他插件的 DOM。

## 使用

1. 在会话中打开 **服务**。首次显示正在扫描当前工作区。
2. 在左侧选服务；顶部“运行”启动它。启动前后都只发送服务 ID。
3. 运行后可查看状态、PID、退出信息与实时日志；“停止”结束整个进程树，“重启”在清理成功后启动新进程。
4. 拖动左栏与右栏之间的分隔条调整宽度；双击恢复默认宽度。
5. 日志区的“跟随”在滚到底部时自动滚动；向上滚动会自动关闭跟随。可随时清空主机保留的该服务日志。
6. 编辑工程文件后点击右上的刷新按钮重新静态扫描；已有运行进程不会被刷新停止。

### 状态

- **未运行**：没有该工作区的运行记录。
- **编译中**：普通 Java 正在用 `javac` 编译到临时目录。
- **启动中 / 运行中**：子进程或 Java 主类已启动。
- **停止中**：已向进程组发送终止信号，等待整组退出；必要时升级为强制结束。
- **已退出**：进程自行退出，保留退出码、信号与日志。
- **已停止**：由“停止”或插件卸载结束。
- **已移除**：之前启动的服务在当前扫描中消失，但仍有活动进程；只允许停止、清空和查看日志。

## 支持边界与发现规则

扫描器只读工作区文件，跳过隐藏目录、依赖目录、构建产物目录、常见缓存目录以及所有符号链接。默认限制为 6000 个目录、30000 个文件、深度 12；达到限制会在界面提示结果可能不完整。扫描失败不会回退到全局目录或默认目录。

项目入口过滤以**项目/工程目录**为单位：排除 `tests`、`docs`、`benchmarks`、`examples`、`mock`、`playground`、`fixtures`、`generated` 等明确非应用目录，以及名称属于更新辅助工具的项目（例如 `UpdateHelper` 这类 `update` + `helper`/`tool` 组合）。不会根据 Java 包名或类名中的 `example` / `demo` / `sample` 等词过滤；`src/main/java/com/example/demo/DemoApplication.java` 只要具备启动证据就会显示。所有 Java 服务标题使用启动类简名，`relativePath` 保留模块/源码根位置，便于在左侧区分同名的多个应用。

| 类型 | 说明 |
| --- | --- |
| **Maven / Spring Boot** | 读取 `pom.xml` 的父子关系、modules、plugins、dependencies；查找父级 `mvnw` 或 PATH 中的 `mvn`。打包为 `pom` 的聚合模块与没有 `main` 方法的库模块不运行。只把具有类级启动证据的 `main` 列为 Boot 入口（注解在类上且配合 `main`，或 `main` 内调用 `SpringApplication.run` / `from` / `SpringApplicationBuilder` 等）；真实启动类可以多个，注释与字符串中的伪证据不算。父 POM、插件、依赖只用于识别模块上下文，不会把普通工具 `main` 变成 Boot 服务，也不会把它们降级为普通 Java。命令是 `spring-boot:run -Dspring-boot.run.main-class=<FQCN>`。 |
| **Gradle / Spring Boot** | 读取 `build.gradle(.kts)`、`settings.gradle(.kts)` 与父级 `gradlew`；Spring Boot 同样要求类级启动证据，`bootRun` 使用临时 init script 设置 `dsh.serviceDeck.mainClass`。非 Boot 的 `application` 模块仅在配置了主类，或能判定为应用入口时列一个默认 `run`。 |
| **普通 Java** | 对未归任何 Maven/Gradle 项目管理的 Java 源码，按源码根目录分组，`javac` 编译到临时目录，再运行所选主类。需要 `java` 与 `javac`。单个普通主类若非工具类或已配置主类可保留；明显是工具/管理器/生成器/辅助类的单 `main`，以及多 `main` 库中的杂项入口会过滤。 |
| **Node.js / Vue / Vite 等** | 按 `packageManager` 字段或最近的锁文件选择 npm / pnpm / yarn / bun。每个 package 只列一条默认应用入口，优先级为 `dev` → `dev:*` → `start` → `start:*` → `serve` → `serve:*` → `develop` → `app/server/web`；`build`、`test`、`lint`、`typecheck`、`preview`、`watch`、`storybook` 等脚本不列。声明 workspaces / `pnpm-workspace.yaml` / `lerna.json` 的根包如果脚本使用 turbo、nx、`pnpm --filter`、`--recursive`、`concurrently` 等聚合转发方式，则跳过其入口。非 private 的导出型组件库（`exports`/`types`/`module`，且没有 `index.html` 或应用信号）、`vite build --watch` 构建脚本和 Storybook 库脚本会被过滤；带 `index.html` 的真实 Vite 应用即使同时使用 Storybook 也保留。命令是 `<package-manager> run <script>`。 |
| **Python** | `manage.py` → Django；`FastAPI()` → `python -m uvicorn module:var`；`Flask()` → `python -m flask --app module:var run`；Streamlit、Gradio 及带 `if __name__ == "__main__"` 的常见入口脚本。优先使用工作区内真实虚拟环境的 Python 入口；不用工作区外的虚拟环境目录。 |
| **Go** | 在 `go.mod` 模块内查找 `package main` + `func main()`，运行 `go run .` 或 `go run ./cmd/xxx`。纯库模块跳过。 |
| **Rust** | 读取 `Cargo.toml` 的 `[[bin]]`、`src/main.rs` 与 `src/bin/*.rs`，运行 `cargo run --bin <name>`；仅库 crate 跳过。 |
| **.NET** | 查找 `Microsoft.NET.Sdk.Web` 或 `OutputType` 为 `Exe` / `WinExe` 的 `.csproj`、`.fsproj`、`.vbproj`，运行 `dotnet run --project ...`。测试项目和库项目跳过。 |
| **PHP** | `artisan` → `php artisan serve`；`composer.json` 中 `dev/start/serve/watch/queue:work` 等服务脚本 → `composer run <script>`；没有 `artisan` 但有 `public/index.php` 时可用 PHP 内置服务器。 |
| **Ruby** | Rails（`bin/rails` 或 Rails 结构）→ `bundle exec rails server`；`config.ru` → `bundle exec rackup`。 |

### 重要限制

- **只支持静态默认约定**：自定义 Maven/Gradle 任务、非标准源码目录、非标准 Python 框架入口、其他 monorepo 编排器不会自动推导；可以用构建文件里的现成脚本，但发现规则只识别上述模式。
- **Java 非 Boot 入口是保守规则**：优先使用构建文件里显式配置的 `mainClass`；没有配置时，单主类除非像工具/管理器/生成器/辅助类才保留，多主类只保留名称像应用入口（`Main`、`App`、`Application`、`Server`、`Launcher` 等）的类。命名很特殊的真实普通 Java 应用可能被遗漏；Boot 应用不受这个命名规则影响。
- **Node 入口是每包一条**：不会同时列 `dev` 与 `start` 变体；具有 `index.html` 的真实 Vite 单项目不会被 Storybook 依赖误删。独立 Electron 应用和其前端 package 会各自保留一条默认入口，不按包名去重。
- **过滤是保守的路径启发式**：明确位于 `tests` / `docs/benchmarks` / `examples` / `mock` / `playground` 等目录的项目会跳过；被重命名成应用名称的测试脚本无法仅靠静态路径识别。显式 `<IsTestProject>true</IsTestProject>`、带测试项目名的 `.Tests` 项目和更新辅助项目会跳过。
- **不安装依赖**：不会运行 `npm install`、`pip install`、`cargo fetch` 或 Maven 下载。依赖缺失、插件缺失、端口占用等错误会在启动后显示在日志或错误行。
- Maven 普通 Java 通过 `exec:java` 目标启动；如果项目/本地仓库没有可用的 exec 插件会失败并显示日志。多模块中直接运行一个模块不会自动构建同仓 sibling 依赖，需要这些依赖已经安装/缓存；本插件不会擅自执行 reactor 构建。
- Gradle 多主类覆盖依赖运行时 init script 和 Gradle `JavaExec.mainClass`；本机未安装 Gradle，因此真实 Gradle 启动未做端到端运行验证，只验证了扫描命令与参数。
- 由各语言运行时安装方式决定的可执行包装器支持有限，见下面 **Windows**。
- 服务没有交互式 stdin、终端模拟、端口分配或健康检查；日志为内存中的只读 stdout/stderr 流。输出上限为每个服务 2000 行、256 KiB，单行超过 32 KiB 会截断；清空日志会轮换日志 epoch。
- 可执行文件和依赖错误可能以英文运行时日志显示；缺少工具、权限/路径拒绝、工作区/服务错误在 UI 和 API 中使用结构化错误码。
- 启动后关闭“服务”标签不会自动停止服务（由 Host 的该工作区生命周期持有）。插件卸载、Host 正常退出时会停止全部进程树；Host 被强制杀死时只能做最佳努力的退出清理，无法绝对保证。
- 未指定工作区、未打开的会话、远程执行主机、工作目录已经偏离关联工作区的情况都会被拒绝，不回退。只支持本地工作区。
- 服务状态属于工作区，不属于某个会话。同一工作区的 A、B 会话看到同一服务状态/日志，都能停止它；不同工作区即使相对路径和 Service ID 相同也互不影响。

## 安全模型

浏览器请求只允许以下动作和字段：

| 请求 | 字段 |
| --- | --- |
| `catalog` | `sessionId` |
| `sync` | `sessionId`，可选 `watch: { serviceId, after?, epoch? }` |
| `start` / `stop` / `restart` / `clear` | `sessionId`, `serviceId` |

任何 `path`、`cwd`、`command`、`args`、`env`、`workspaceId` 或多余字段都会被拒绝（HTTP 400）。Host 的 `catalog` 只返回 `publicServices`；`launch`、绝对路径、`cwd` 与 Java 源文件列表不会下发客户端。

Host 启动服务前会：

1. 用 `sessionId` 找到 live Session；
2. 只接受 `workspaceRegistry.list()` 中 `sessionIds` 包含该 Session 的唯一工作区；
3. 检查 `workingDirectory.host(session)` 为空，并且当前工作目录仍在工作区 realpath 内；
4. 重新静态扫描并只用扫描产出的 Service ID 查找内部启动计划；
5. 复查启动目录 realpath、可执行文件 realpath、Java 源文件 realpath 都在工作区内，拒绝链接逃逸。

合法虚拟环境的 `python` 通常是指向系统解释器的符号链接；`venv` 目录与 `bin`/`Scripts` 目录本身必须是工作区内真实目录，最终解释器链接可以指向系统 Python。指向工作区外的 `.venv` 目录或外部 wrapper 链接会被跳过。

路径验证、进程启动、停止和日志都在 Host 完成。进程以独立进程组启动（Windows 使用 `taskkill /T`）；POSIX 停止先发 SIGTERM，等待宽限期后发 SIGKILL，并轮询进程组是否真正消失。无法确认已消失时保持 `stopping`，不会伪装成“已停止”，并拒绝重启。

### Windows 边界

Windows 上不把项目路径或参数交给 `shell: true` 拼接执行。当前只直接执行能解析为 `.exe` / `.com` 的命令；`.cmd`、`.bat`、`.ps1` 启动器（包括常见的 npm/pnpm/yarn shim、`mvnw.cmd`、`gradlew.bat`）会被明确拒绝并显示 `WINDOWS_SCRIPT_UNSUPPORTED`，此时请使用可直接执行的全局工具或换用 POSIX 环境。扫描器在 Windows 上不会选择 `.cmd` / `.bat` wrapper，而回退到 PATH 中的 `mvn` / `gradle`。

Windows 的进程树清理使用 `taskkill /PID <pid> /T /F`，但本机没有 Windows 环境，因此未做运行时验证；Windows 也不提供 POSIX 式进程组存在性探测，父进程先退出后的孤立子进程清理只能尽力而为，已文档化为限制。

## 测试与验证

本仓库无第三方依赖，测试使用 Node 内置 `node:test`。全部测试只在本项目的 `.test-tmp/` 内创建临时工程，测试结束会删除；不会启动用户实际工程，也不会修改用户 DSH 配置。Spring Boot 测试强制 `-o` 离线模式，并用 fixture 自己的 `-gs` 与 `-s` 设置隔离用户 Maven 设置，只读取本机 Maven 缓存。

```sh
npm run check
npm test
npm pack --dry-run
```

验证范围：

- **扫描器**：Maven 多模块 + 父 wrapper + 多个真实启动类（注解、`SpringApplication.run`、`SpringApplicationBuilder`）；同文件工具 `main`、注释/字符串伪证据、只有 Boot 模块上下文但没有启动证据的 `main` 均排除；`com.example.demo` 包与 `DemoApplication` 不被名称误杀；Gradle 多项目与多主类参数；Node 默认入口选择、workspace 聚合转发过滤、非 private 导出组件库与 `vite build --watch` 过滤、带 `index.html` 的 Storybook 应用保留；Python/Go/Rust/.NET/PHP/Ruby 的非应用路径过滤；显式 `IsTestProject` 与更新辅助项目过滤；依赖/构建/链接/外链 wrapper/外链 venv 跳过；扫描不执行脚本；缺工具标记。
- **真实进程**：两个 Node 服务并行、stdout/stderr 不串、独立停止、重启新 PID 与新日志 epoch；相同服务在两个 scope 隔离；父进程退出后忽略 TERM 且断开 stdio 的子进程被确认清理；忽略 TERM 的 leader 被升级 SIGKILL；无法确认停止时拒绝重启；临时 Java 类目录清理。
- **Host / API**：同一工作区不同会话共享运行状态并能互相停止；不同工作区隔离；前端传路径/命令/工作区 ID/额外字段被拒绝；运行中服务被移除后保留已移除记录且只能停止/日志；无已知服务 ID 不执行。
- **真实端到端**：普通 Java `main` 与 `npm run dev` 同时启动、日志隔离、独立停止；本机 Maven 3.9.11 / JDK 17 离线缓存中的真实多模块 Spring Boot 3.5.11 样例编译、启动并输出标记（缓存不完整时该测试会跳过）。
- **UI 挂载契约**：浏览器模块 id、单次 `conversation.view` 注册、`service-deck` id、order `20`、中英文 label、未注册 `views.actions` 或 header 注入点；词典与纯函数边界。
- **打包**：`npm pack --dry-run --json` 检查运行文件、locale、icon、README、LICENSE 打包，测试和 `.test-tmp` 不打包。

### 未验证项

- 没有把插件安装到本机用户的 DSH profile，也没有在已连接的 DSH GUI 内真实渲染“服务”页。因此亮/暗主题的实际视觉、拖拽手感和真实会话切换后的 UI 效果未做截图级验证；原生 slot/标签挂载契约已通过实时 Slot 检查和客户端契约测试确认。
- Gradle、Go、Rust、.NET、PHP、Ruby 只有静态发现/命令构造的 fixture 测试；本机缺少 Gradle、Go、.NET、PHP/Composer，未对这些语言做真实启动端到端验证。普通 Java、npm 与 Maven Spring Boot 已真实运行。
- Windows 未实测；限制如上一节。
- 真实 Maven 多模块 Spring Boot 测试使用本机缓存存在的完整版本；若本机缓存没有满足测试检查的版本，测试会自动跳过而不是下载。

## 开发结构

| 文件 | 作用 |
| --- | --- |
| `host.js` | Host 入口：注册 `/api/serviceDeck`、构造工作区解析器、管理器、临时 Gradle init script，并处理卸载清理 |
| `lib/scanner.js` | 只读静态扫描与语言/框架发现，保留 Host 内部 `launch` 计划 |
| `lib/parsers.js` | 轻量 XML/POM、Java main、Cargo 解析器（无第三方依赖） |
| `lib/process-manager.js` | 工作区级运行表、并行进程、日志 epoch、进程组停止、失败不假装退出 |
| `lib/log-store.js` | 限量日志环、stdout/stderr 分流、ANSI 清理、分块行缓冲 |
| `lib/workspace.js` | Session → 关联工作区的 Host 校验（不回退） |
| `lib/service-deck.js` | 组合扫描、运行态与目录视图；保留“已移除”运行中服务 |
| `lib/api.js` | 严格请求校验与 JSON Fetch handler |
| `client.js` | 原生 `conversation.view` 客户端页、主题变量、拖拽/键盘调宽、轮询日志与操作 |
| `test/*.test.js` | 单元、Host/API 集成、真实进程、离线 Spring Boot、UI 契约与 npm pack 测试 |

## License

MIT
