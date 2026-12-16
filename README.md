# 服务 · dsh-plugin-service-deck

DeepSeek Harness（DSH）的本地服务工作台。它在当前会话的**原生 Conversation View 标签栏**中增加“服务”页，用类似 IDEA Services 的左右布局查看、运行和停止当前工作区的本地服务。

- npm 包名：`dsh-plugin-service-deck`
- 插件显示名：**服务** / **Services**
- GitHub 仓库名：`dsh-plugin-service-deck`
- 运行版本验证：DSH `0.3.0-rc.3`、Node `20.19.5`
- 当前版本：`0.1.3`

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

### 0.1.2 布局与日志

- 视图按 DSH 宿主可见区域占满：根节点带原生 `data-conversation-composer-overlay` 标记，CSS 高度为 `100%`、`box-sizing: border-box`，并用 `padding-bottom: calc(var(--dsh-composer-height, 152px) + 8px)` 为浮动输入框预留位置。视图不会遮挡输入框，也不会因内容撑开外层 `auto` scroll port。
- 左侧服务树与右侧控制台是仅有的两个滚动区域，工具栏固定；删除了造成巨大空白的 `sd-detail-spacer`。左侧使用紧凑行和状态点，同名服务通过相对路径区分。
- 启动命令默认折叠。日志工具栏提供跟随/继续跟随、换行、清空；控制台直接填满剩下的高度，自动跟随底部最新行，窗口或输入框高度变化时仍保持贴底。
- 日志支持安全的 ANSI SGR（基础 8/16 色、亮色、重置、粗体/斜体/下划线等），按 `stdout` / `stderr` 分别维持样式状态，`system` 行不继承；不支持或危险的 ANSI 控制序列被清理。`stderr`、异常堆栈与普通 Spring Boot/Maven 日志都有语义着色，时间戳弱化，线程、logger、DEBUG/INFO/WARN/ERROR 使用不同颜色。日志只渲染为 React 文本节点，不使用 HTML 注入；复制文本时不包含 UI 标签。
- 控制台字号 12–13px，等宽排版；不再为每个 stdout 行重复显示 `OUT`，只保留 `ERR` / `SYS` 标记。截断提示保留。
- 日志解析与行渲染使用 `useMemo` 按日志数组缓存，350ms 状态轮询且没有新日志时不会重复解析全部 2000 行。
- 样式通过带 fallback 的本地颜色变量引用 DSH 主题 token；本机安装版核对到的 `--dsw-alias-*` token 均存在，缺失时仍会回退到可见的系统色/保底色。
- 子进程不再被插件强制设置 `FORCE_COLOR=0` / `NO_COLOR=1`。默认在管道中设置 `FORCE_COLOR=1` 与 `CLICOLOR_FORCE=1`，让常用工具/Node `util.styleText` 等输出颜色；如果父环境已有 `NO_COLOR`、`FORCE_COLOR=0`、`CLICOLOR=0`、`CLICOLOR_FORCE=0`、`NODE_DISABLE_COLORS` 或 `TERM=dumb`，插件不覆盖用户的显式偏好。
- 左右栏响应按插件自己的容器宽度（`.sd-root` 上的容器查询）判断，而不是 DSH 整窗宽度；实际服务区比窗口窄（例如扣掉 280px 工作区侧栏）。常规布局还会把左栏上限限制为 `calc(100% - 280px)`，保证保存过的宽树宽不会把控制台挤到不可用；容器窄于 760px 时自动切换为两列固定比例并隐藏拖拽条。

### 0.1.3 Java 运行配置

- Java 服务新增**运行配置**：扫描到的默认配置可以编辑、重置；可以从默认或已保存副本再复制出独立副本。默认配置不能删除；同一来源下名称必须唯一，不同模块/源码可以使用相同名称。运行中的副本不能删除。编辑正在运行的配置会保存，但只在**编辑弹窗内**提示“当前进程不会受保存影响；下次启动或重启时生效”。
- 没有源文件或源文件被删除后，已保存的副本仍保留在列表里，方便停止旧进程或查看日志，但不能启动、重启或继续复制。每次从本地文件读取配置时都会重新做完全部校验；如果存盘文件被手工改成危险参数，界面会标为无效并阻止启动，修复保存后恢复。
- 配置保存在本机用户数据，不写入工作区：`${DSH_PROFILE_DIR:-~/.dsh}/plugin-data/dsh-plugin-service-deck/java-run-configs.json`。目录权限 `0700`、文件权限 `0600`，使用临时文件 + `fsync` + rename 原子写入；按工作区 ID 隔离，Host/会话重新创建后仍然保留。文件损坏会让操作显示结构化错误，不会加载半份数据。
- **环境变量不是加密密钥库**：值以明文保存在上面的本机文件中。编辑器中每个值默认掩码显示，可逐项“显示/隐藏”；提示为“本机明文保存，不写入项目。插件不主动回显变量值，应用自身可能输出。”插件不在服务列表、启动命令或自身系统日志中打印变量值，但目标应用自身会输出什么不在插件控制范围内。
- 运行配置只用于 Java 服务；其他语言仍只有扫描默认命令。能力矩阵如下：

| Java 启动类型 | Spring profiles | JVM 选项 | 程序参数 | 环境变量 |
| --- | --- | --- | --- | --- |
| Spring Boot · Maven | 支持 | 支持 | 支持 | 支持 |
| Spring Boot · Gradle | 支持 | 支持 | 支持 | 支持 |
| Java · Maven (`exec:java`) | 不支持 | 不支持 | 支持 | 支持 |
| Java · Gradle `run` | 不支持 | 支持 | 支持 | 支持 |
| 普通 Java（`javac`/`java`） | 不支持 | 支持 | 支持 | 支持 |

  `java-maven` 的 JVM 选项被禁用，因为 `exec:java` 运行在 Maven 自己的 JVM 中；禁用项在弹窗中都有简短说明。
- 参数文本每行一个参数（也接受空白分隔）；支持单/双引号分组，双引号内 `\"` 与 `\\` 转义，其他反斜杠按字面保留。**不经过 shell**，不做 `$VAR`、`~` 或命令替换。Maven 启动器（Spring Boot Maven 与 Java Maven）无法无损传递同时包含单引号和双引号的同一个参数，会在保存前以 `CONFIG_ARG_QUOTE_UNSUPPORTED` 拒绝；其他 Java 启动类型没有这个限制。
- JVM 选项使用安全允许列表：内存/栈类 `-Xms/-Xmx/-Xmn/-Xss`、安全的 `-XX`、`-Xlog`、模块 `--add-opens/--add-exports/--add-modules` 等，以及 `-Dname=value` 系统属性。`-javaagent`/`-agentlib`/`-agentpath`、classpath/module-path/patch-module、`-XX:OnError`/`OnOutOfMemoryError`、heap dump 路径、远程 JMX 等会被拒绝。环境变量键只允许 `[A-Za-z_][A-Za-z0-9_]*`，大小写不敏感去重，且不能覆盖 `PATH`、`JAVA_HOME`、`MAVEN_OPTS`、`GRADLE_*`、`DSH_*`、`LD_*`/`DYLD_*`、Node 包管理器变量等执行器变量；也有数量与总大小上限。
- 界面保持 0.1.2 的控制台高度：复制/编辑按钮放在已有“启动命令”一行的右侧，不新增常驻配置栏；默认配置不再重复显示“扫描默认配置”，下次启动提示只在编辑弹窗出现。左树行的两个快捷按钮不占类名宽度，只在悬停或键盘聚焦该行时显示。弹窗首屏以名称等可编辑项开头，主体独立滚动，底部“取消/保存配置”始终位于浮动输入框上方；640px 窄屏也已验证。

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
dsh plugin add ./dsh-plugin-service-deck-0.1.3.tgz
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
7. Java 服务在“启动命令”一行右侧提供“复制配置 / 编辑配置”。复制会预填当前配置并生成独立副本；副本可以再次复制。编辑、重置、删除都在弹窗中确认，运行中的副本不能删除。环境变量值默认掩码，逐项“显示”后才展开。运行中的编辑保存后需等“下一次启动或重启”生效。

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
- Java 运行配置额外参数不经过 shell；Maven 对同时含单双引号的参数有无损传递限制（见上），也不做变量展开。`java-maven` 的 `exec:java` 无法设置目标 JVM 选项或 Spring profiles。`java-maven` 与 Gradle 的配置参数目前只有启动 builder/API 级验证，没有真实启动端到端测试；真实双配置运行覆盖的是普通 Java 与 Spring Boot Maven。
- 保存的 Java 运行配置只在本机、按工作区 ID 保存，不随仓库迁移；环境变量为明文，因此不要把长期密钥当作受保护数据。插件不会主动回显变量值，但应用自身的日志、错误或 `ps` 类进程信息仍可能暴露它，插件不能保证。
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
| `configGet` | `sessionId`, `serviceId` |
| `configSave` | `sessionId`, `serviceId`, `name`, `profiles`, `jvmOptions`, `programArgs`, `env` |
| `configCreate` | `sessionId`, `sourceServiceId`, `name`, `profiles`, `jvmOptions`, `programArgs`, `env` |
| `configReset` / `configDelete` | `sessionId`, `serviceId` |

任何 `path`、`cwd`、`command`、`args`、`mainClass`、`module`、`workspaceId` 或多余字段都会被拒绝（HTTP 400）。配置 API 只接受上表的 Java 字段；`env` 每项只能有 `key` 和 `value`，最多 64 项。Host 的 `catalog` 只返回 `publicServices` 和 `runConfig` 摘要（`envKeys` 仅列键名，不含值）；`launch`、绝对路径、`cwd` 与 Java 源文件列表不会下发客户端。完整环境变量值只在当前一个配置的 `configGet` 响应中出现，供编辑器编辑。

Host 启动服务前会：

1. 用 `sessionId` 找到 live Session；
2. 只接受 `workspaceRegistry.list()` 中 `sessionIds` 包含该 Session 的唯一工作区；
3. 检查 `workingDirectory.host(session)` 为空，并且当前工作目录仍在工作区 realpath 内；
4. 重新静态扫描并只用扫描产出的 Service ID 查找内部启动计划；
5. 复查启动目录 realpath、可执行文件 realpath、Java 源文件 realpath 都在工作区内，拒绝链接逃逸；
6. 读取 Java 运行配置后每次重新规范化/校验（不信任存盘内容），并与扫描到的来源、模块和主类绑定；无效或来源缺失的配置不能启动或重启。

合法虚拟环境的 `python` 通常是指向系统解释器的符号链接；`venv` 目录与 `bin`/`Scripts` 目录本身必须是工作区内真实目录，最终解释器链接可以指向系统 Python。指向工作区外的 `.venv` 目录或外部 wrapper 链接会被跳过。

路径验证、进程启动、停止和日志都在 Host 完成。进程以独立进程组启动（Windows 使用 `taskkill /T`）；POSIX 停止先发 SIGTERM，等待宽限期后发 SIGKILL，并轮询进程组是否真正消失。无法确认已消失时保持 `stopping`，不会伪装成“已停止”，并拒绝重启。

### Windows 边界

Windows 上不把项目路径或参数交给 `shell: true` 拼接执行。当前只直接执行能解析为 `.exe` / `.com` 的命令；`.cmd`、`.bat`、`.ps1` 启动器（包括常见的 npm/pnpm/yarn shim、`mvnw.cmd`、`gradlew.bat`）会被明确拒绝并显示 `WINDOWS_SCRIPT_UNSUPPORTED`，此时请使用可直接执行的全局工具或换用 POSIX 环境。扫描器在 Windows 上不会选择 `.cmd` / `.bat` wrapper，而回退到 PATH 中的 `mvn` / `gradle`。

Windows 的进程树清理使用 `taskkill /PID <pid> /T /F`，但本机没有 Windows 环境，因此未做运行时验证；Windows 也不提供 POSIX 式进程组存在性探测，父进程先退出后的孤立子进程清理只能尽力而为，已文档化为限制。

## 测试与验证

本仓库运行时无第三方依赖，测试使用 Node 内置 `node:test`。全部测试只在本项目的 `.test-tmp/` 内创建临时工程，测试结束会删除；不会启动用户实际工程，也不会修改用户 DSH 配置。Spring Boot 测试强制 `-o` 离线模式，并用 fixture 自己的 `-gs` 与 `-s` 设置隔离用户 Maven 设置，只读取本机 Maven 缓存。

浏览器预览是可选测试依赖：`playwright-core` 与 React 18 UMD 只安装到 `.test-tmp/ui-preview-deps`，由 `.gitignore` 忽略，不会进入运行包。临时依赖或本机 Chrome 不存在时，`npm test` 中的浏览器用例会明确 skip；准备工作如下：

```sh
npm install --prefix .test-tmp/ui-preview-deps --no-save --ignore-scripts playwright-core@1.56.1 react@18.3.1 react-dom@18.3.1
npm run test:ui
```

预览直接加载本目录的 `client.js`，用真实 React 18 根组件、真实 CSS 和真实 log parsing 渲染；只 mock Host 的 `fetch`/状态。测试宿主按本机 DSH 的 `ConversationRoot` 规则复刻默认 `flex: 1 0 auto` 与 `:has([data-conversation-composer-overlay])` 约束，并用固定的 `--dsh-composer-height: 152px` 浮动输入框覆盖层验证预留高度。全部服务名、路径、命令和日志都是通用合成数据。默认使用 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`，可用环境变量 `DSH_UI_PREVIEW_CHROME` 覆盖。每次运行生成 `.test-tmp/ui-preview/screenshots/`（1000×744 明/暗、ANSI/普通日志、640×744 窄屏、650×744 且保存 560px 树宽、800×560 矮窗与 800×560 保存 560px 树宽）和 `.test-tmp/ui-preview/report.json`，截图保留供人工查看。0.1.3 的配置流程还会生成 `preview-config-copy-dialog.png`、`preview-config-env-masked.png`、`preview-config-copy-from-clone.png`、`preview-config-edit-running.png`、`preview-config-delete-confirm.png`、`preview-config-unsupported-options.png` 和 `preview-640x744-config-dialog.png`。

```sh
npm run check
npm test
npm run test:ui
npm pack --dry-run
```

验证范围：

- **扫描器**：Maven 多模块 + 父 wrapper + 多个真实启动类（注解、`SpringApplication.run`、`SpringApplicationBuilder`）；同文件工具 `main`、注释/字符串伪证据、只有 Boot 模块上下文但没有启动证据的 `main` 均排除；`com.example.demo` 包与 `DemoApplication` 不被名称误杀；Gradle 多项目与多主类参数；Node 默认入口选择、workspace 聚合转发过滤、非 private 导出组件库与 `vite build --watch` 过滤、带 `index.html` 的 Storybook 应用保留；Python/Go/Rust/.NET/PHP/Ruby 的非应用路径过滤；显式 `IsTestProject` 与更新辅助项目过滤；依赖/构建/链接/外链 wrapper/外链 venv 跳过；扫描不执行脚本；缺工具标记。
- **Java 运行配置**：参数文本的单/双引号与空格/中文往返、Maven 同时含单双引号拒绝；profiles/JVM/环境变量允许与拒绝（javaagent、classpath、OnError、远程 JMX、保留环境变量、大小写重名）；五种 Java 启动类型的 profiles/JVM 能力矩阵；Spring Boot Maven property、`exec.args`、Gradle base64 init-script property 与普通 Java launch 的输出拼装；私有存储 0700/0600、原子写入、跨实例重载、workspace 隔离与损坏文件拒绝。
- **真实进程**：两个 Node 服务并行、stdout/stderr 不串、独立停止、重启新 PID 与新日志 epoch；相同服务在两个 scope 隔离；父进程退出后忽略 TERM 且断开 stdio 的子进程被确认清理；忽略 TERM 的 leader 被升级 SIGKILL；无法确认停止时拒绝重启；临时 Java 类目录清理。新增真实 Node 子进程颜色测试：默认管道输出保留 ANSI SGR、`NO_COLOR` / `FORCE_COLOR=0` 的父偏好被尊重、颜色环境不会覆盖显式值。
- **Host / API**：同一工作区不同会话共享运行状态并能互相停止；不同工作区隔离；前端传路径/命令/工作区 ID/额外字段被拒绝；运行中服务被移除后保留已移除记录且只能停止/日志；无已知服务 ID 不执行。
- **Java 配置 Host/API**：配置保存/复制/重置/删除、同名拒绝与不同模块同名允许、默认不可删除、运行中不可删除、重启 Host 后保留、workspace 隔离、catalog 不含环境变量值；源文件删除后副本仍可查看/停止、拒绝启动/重启；手工改坏 store 后重新读取会标记无效、拒绝启动并可修复；存盘路径不在工作区。
- **真实端到端**：普通 Java `main` 与 `npm run dev` 同时启动、日志隔离、独立停止；普通 Java 克隆实际收到带空格/中文的 `-D` 系统属性、程序参数和 env（env 只验证应用内布尔结果与哈希，不直接打印值）；本机 Maven 3.9.11 / JDK 17 离线缓存中的真实多模块 Spring Boot 3.5.11 样例编译、启动并输出标记；新增同一主类两个保存配置并发运行（不同 profiles、随机端口、程序参数、含空格的 `-D` 值、env 哈希，验证停一个另一个仍运行；包含字面单引号经 Maven 传参的往返）。缓存不完整时该测试会跳过。
- **真实浏览器预览**：在 Chrome/Playwright 下渲染真实 `client.js` React 组件，检查根标记、三个宿主 scroll 容器为 `scrollHeight === clientHeight`、实际宿主 `scrollBody` 高度（不只是 `.viewArea`）、服务树和日志各自滚动、工具栏固定、日志底部可见且避开浮动输入框、命令折叠、follow 暂停/恢复、换行开关、服务切换隔离、ANSI/普通日志的着色、截断提示与无重复 `OUT`。同时验证 640px 窄屏、650px 面板恢复 560px 旧树宽（容器查询生效）、800px 面板恢复 560px 树宽时按 shell 宽度封顶、拖动分隔条加宽左栏后日志仍完整可见，以及去掉根标记时宿主恢复默认 flex 规则。0.1.3 配置流程覆盖：左树按钮默认隐藏、悬停显示且不占类名宽度；复制→保存→选中副本；环境变量默认掩码、显隐切换与提示文案；副本再次复制时预填且不出现删除/重置；编辑只请求当前配置；运行中编辑显示下次启动提示且删除禁用；删除确认取消/确认；不支持的 Java Maven 选项禁用并显示说明；640×744 弹窗保存/取消按钮始终高于浮动输入框。
- **UI 挂载契约**：浏览器模块 id、单次 `conversation.view` 注册、`service-deck` id、order `20`、中英文 label、未注册 `views.actions` 或 header 注入点；词典与纯函数边界。
- **打包**：`npm pack --dry-run --json` 检查运行文件、locale、icon、README、LICENSE 打包，测试和 `.test-tmp` 不打包。

### 未验证项

- 没有把插件安装到本机用户的 DSH profile，也没有在已连接的 DSH GUI 内真实渲染“服务”页。亮/暗主题、拖拽、窄屏和保存树宽已在浏览器测试宿主中用真实 `client.js` 做了截图级验证，但不是对运行中 DSH GUI 的端到端截图；原生 slot/标签挂载契约已通过实时 Slot 检查和客户端契约测试确认。
- Gradle、Go、Rust、.NET、PHP、Ruby 只有静态发现/命令构造的 fixture 测试（Java 运行配置另有上面列出的 launch 拼装测试）；本机缺少 Gradle、Go、.NET、PHP/Composer，未对这些语言做真实启动端到端验证。普通 Java、npm、Maven Spring Boot 已真实运行。`java-maven` 的 `exec:java` 也没有真实启动端到端验证，只覆盖能力/API/launch 拼装。
- Windows 未实测；限制如上一节。
- 真实 Maven 多模块 Spring Boot 测试使用本机缓存存在的完整版本；若本机缓存没有满足测试检查的版本，测试会自动跳过而不是下载。

## 开发结构

| 文件 | 作用 |
| --- | --- |
| `host.js` | Host 入口：注册 `/api/serviceDeck`、构造工作区解析器、管理器、临时 Gradle init script、用户配置目录，并处理卸载清理 |
| `lib/scanner.js` | 只读静态扫描与语言/框架发现，保留 Host 内部 `launch` 计划 |
| `lib/parsers.js` | 轻量 XML/POM、Java main、Cargo 解析器（无第三方依赖） |
| `lib/process-manager.js` | 工作区级运行表、并行进程、日志 epoch、进程组停止、失败不假装退出 |
| `lib/log-store.js` | 限量日志环、stdout/stderr 分流、保留安全 ANSI SGR 并清理其余控制序列、分块行缓冲 |
| `lib/workspace.js` | Session → 关联工作区的 Host 校验（不回退） |
| `lib/java-run-config.js` | Java 运行配置字段解析、profiles/JVM/env 安全校验、参数引用与五种启动类型的 launch 拼装 |
| `lib/run-config-store.js` | 按工作区隔离的私有 JSON 配置存储：权限、校验、串行原子写入、损坏拒绝 |
| `lib/gradle-init.js` | Gradle 多主类与运行配置的临时 init script（bean 属性解码后设置 `jvmArgs`/`args`/profiles） |
| `lib/service-deck.js` | 组合扫描、运行态与目录视图；合并默认/副本 Java 配置并逐次重校验；保留“已移除”运行中服务 |
| `lib/api.js` | 严格请求校验与 JSON Fetch handler |
| `client.js` | 原生 `conversation.view` 客户端页、主题变量、容器查询布局、拖拽/键盘调宽、安全 ANSI/普通日志着色、轮询日志、Java 运行配置弹窗与环境变量掩码 |
| `test/*.test.js` | 单元、Host/API 集成、真实进程与颜色环境、离线 Spring Boot、UI 契约与 npm pack 测试 |
| `test/preview/`、`test/ui-browser.test.js` | Chrome/Playwright 真实 React 浏览器预览、宿主 scroll 容器与容器查询回归、合成日志数据和截图 |

## License

MIT
