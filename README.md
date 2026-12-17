# 服务 · dsh-plugin-service-deck

DeepSeek Harness（DSH）的本地服务工作台。它在当前会话的**原生 Conversation View 标签栏**中增加“服务”页，查看、运行、停止和本地打包当前工作区的服务。

- npm 包名：`dsh-plugin-service-deck`
- 插件显示名：**服务** / **Services**
- GitHub 仓库名：`dsh-plugin-service-deck`
- 运行版本验证：DSH `0.3.0-rc.3`、Node `20.19.5`
- 当前版本：`0.1.3`（工作区包含尚未发布的开发改动；本轮未改版本）
- 本轮没有提交、推送、发布 npm、修改 dist-tag，也没有安装到用户 DSH profile；本地 `npm pack` 生成的同版本包只用于本地验证，不等同于 npm latest。

## 功能

- “服务”是原生 `conversation.view` 标签，不是顶栏 DOM 注入或 `views.actions` 菜单项。
- 服务视图是扁平紧凑工具窗：左侧按语言分组的可折叠单行树可拖拽调宽，分隔条可键盘调整，宽度保存在浏览器本地。默认展开默认选中组与有运行/打包活动的组；用户折叠后保持折叠。唯一名称优先完整显示并占用行宽；只有同名服务（如两个 `web-ele`）才在次要列显示短上下文，完整相对路径仍在 tooltip 和右侧组列表中。扫描统计、截断与解析提示收在可展开的“扫描详情”区域。
- 未选中具体服务时，右侧显示所选语言组的扁平服务列表；可从行或键盘选择单个服务。服务行只保留非 idle 的运行/打包状态徽标，不显示重复“未运行”或灰点。顶部只保留工作区名、服务/Maven 视图切换、扫描状态与刷新，不重复侧栏摘要或装饰品牌字。
- 服务详情在标题旁集中显示状态、路径与主操作（运行、停止、重启、打包、Java 配置复制/编辑）；“运行可用性”和“最近打包结果”为紧凑概览，启动/打包命令按需折叠。日志单独占用标签区并支持跟随、换行、清空、收起与滚动；空闲且用户未主动打开时不渲染日志视口。另有 Maven 根项目视图，与统一 Maven 设置、根模块树、跳测开关、install 和独立日志相邻。
- **本地打包**由用户手动触发：Node 只执行已声明的构建脚本（发现 `dev:<target>` 时优先同名 `build:<target>`，否则使用已声明的 `build`，仅支持 npm/pnpm）；Maven 使用模块 POM 的 `package` 生命周期，多模块 reactor 使用可信聚合根与 `-pl ... -am package`；.NET 使用 `dotnet publish -c Release` 生成本地产物。Gradle 与其他无可靠打包入口的服务明确显示不可用与原因，不伪造命令。打包有独立状态、日志与清理，不自动启动/停止/部署服务，失败不影响运行进程。
- 日志是清晰区分运行与打包的次级视图：分为“运行日志”/“打包日志”标签，各有独立内容与清空操作。无内容、无活动且用户未主动打开时不渲染日志视口；开始打包立即切到打包标签并显示任务状态/日志；切换服务不会串日志。支持跟随/继续跟随、换行、清空、自动滚动、主机内存限量与安全 ANSI 着色。长日志按视口虚拟化显示，仍支持选择/复制文本、暂停后保持阅读位置以及切换标签/折叠后的恢复。
- 同一工作区可并行运行多个服务；**同一工作区的不同会话共享同一份服务状态和日志**，所以另一个会话也能看到并停止它。
- **多选与批量操作**：保留普通单击选择单项详情与原有键盘导航；侧栏提供显眼的“多选”入口进入持久勾选模式（行显示复选框，普通单击持续切换勾选），再次通过批量面板唯一的“退出多选”退出。普通模式或快捷多选中 Ctrl/Cmd+点击切换成员，Shift+点击按当前展开可见树顺序选择连续范围（可跨语言组，折叠项不参与范围）；快捷键启动的多选是临时态，之后普通单击一行会收起多选并回到该单项详情。批量面板只展示一个选中计数、一排按内容宽度左对齐的紧凑动作（窄窗三等分不溢出）和一张可读的选中/结果列表，列表同时显示服务名与相对路径以区分同名 `web-ele`；操作前的行显示当前状态，操作后同一列表显示每项的“已发出 / 已跳过 / 失败”、跳过原因或失败错误，选择在完成后保留以便修正。仅操作点击时冻结快照中的所选服务；运行由各服务原有可运行资格决定并跳过活跃/不可用项，停止仅针对可停止的活跃项，重启与单项共用同一资格谓词（已停止、已退出及首次未启动项直接启动，活跃项按 Host restart 语义停止后再启动；重启直接启动提示以短条件行或按钮 title 给出）。按钮 title 保留可操作/跳过数量，不堆叠重复的静态预检行；底部提示用“已发出”仅表示生命周期请求已发送，不表示进程或端口已就绪。启动/重启批量通过一次 Host `batchStart`/`batchRestart` 完成（整批最多 700 个可操作目标，超出时客户端不发请求并标记 `BATCH_TOO_LARGE`）；停止沿用单项 `stop`，单项 API 行为不变。批量中每个目标独立显示成功/失败，只更新本次目标状态，重复触发被忽略且旧轮询不会覆盖动作结果。
- **Windows Node 运行**：npm/pnpm/yarn/bun 的多个安装形态复用本地打包的包管理器解析，不执行 `.cmd`/`.bat`/`.ps1` wrapper。支持 PATH 的 `pnpm.cmd`/`npm.cmd`/`yarn.cmd` 映射到同目录 `node_modules/<pm>/package.json` 的 bin（原生 `pnpm.exe`/`bun.exe` 直跑，JS CLI 用解析到的 `node.exe` 启动真实 JS 入口，含 corepack 布局）；catalog 缺失工具/提示与 Host start/restart 共用解析结果。工作目录始终是扫描到的项目目录，嵌套 pnpm 可遵循工作区根的 `packageManager` 声明（如 Matrix 根 `pnpm@10.30.3`）；只有声明的运行脚本与固定 `run <script>` 参数会被 Host 接受。
- 不同工作区按工作区 ID 隔离；浏览器不能指定目录、命令、参数、环境变量或工作区 ID。
- 运行中删改 `package.json` 或切换分支导致服务从扫描结果消失时，仍保留它的停止/日志入口并标记“已移除”；此时不能再次运行或重启。
- 静态扫描不执行任何项目脚本；只有点击“运行”后才启动。
- **独立“脚本”视图与受约束运行**：顶栏新增第三个“脚本”标签，独立展示 `.bat`/`.cmd`/`.sh` 候选；脚本不进入 Java/Node/C# 等服务数组或语言组计数（真实 SCUM 复扫仍是 15 个原服务、独立 21 个脚本）。复用同一个只读 workspace walk 的深度/目录上限、隐藏目录与 `node_modules`/`target`/`dist`/`out`/`bin`/`vendor` 等目录排除，不为识别脚本执行任何文件。左侧是纯客户端由真实 workspace 相对路径派生的可折叠目录树（如 `scum_toolkit_matrix → scripts → deploy`）：顶层按项目/目录，根级脚本单独归入“工作区根”组；组行显示该子树准确脚本数量与运行态小标；目录默认折叠，有选中/运行脚本时自动展开其祖先，但用户显式折叠或展开优先于自动状态并在轮询/视图切换间保留；首次进入脚本页不自动选中任何条目。脚本行主文本只用文件名，完整相对路径放在 title、详情、结果与批量列表，因此不同目录下的同名 `run.bat`/`run.sh` 由目录天然区分；普通点击、Enter/Space、Ctrl/Cmd 与 Shift 范围沿用共享选择逻辑，Shift 只按当前展开可见脚本的同一深度优先树顺序，不跨越折叠目录；折叠目录或切换视图不会触发任何运行，已选脚本即使因折叠在左侧不可见，右侧详情/批量范围仍保留并显示完整路径；脚本行尾有安静的小尺寸“排除/恢复”，详情保留路径/目录排除与恢复控制。复用同一只读扫描、Host、排除存储与启动校验，不改变扫描范围/API/规则。选择后详情显示实际解释器、默认工作目录（脚本所在目录，根目录显示“工作区根目录”）、实际启动资格和仅用于阅读的命令 `${interpreter} · ${relativePath}`（不展示传给 spawn 的 env 占位符，也不把该显示串当参数）。无法运行的原因明确区分：Windows 批处理在非 Windows 上为平台不支持；`.sh` 在 Windows 上按 `git.exe` 的可信安装布局解析相邻 `bin/bash.exe`，缺失时明确“缺少 Bash”，不调用 System32 的 WSL shim；`cmd.exe` 缺失同样明确提示。
- **脚本排除**：支持按稳定相对路径逐条排除，以及按脚本所在文件夹的前缀规则排除；两者均按 workspace ID 隔离并持久化在 profile 插件数据目录的 `script-exclusions.json`（只保存规范化相对路径/目录，不接受绝对路径或任意命令）。已排除项仍显示在脚本列表与结果中，可按项或按文件夹规则恢复；Host 为每条文件夹规则生成稳定不透明规则 ID，`scriptFolderRuleRestore` 仅按该 ID 查找/删除已存在的规则，因此文件夹暂时为空或存在更深层重叠规则时仍可恢复。排除正在运行的脚本不会自动停止它：保留运行状态、实时日志和停止入口，只禁止再次启动/重启；停止后它仍是可见的“已排除”条目，恢复规则后可再次运行。每次动作前重新只读扫描并核对会话、脚本 ID、排除状态、解释器、扩展名、真实路径和所在目录；运行中文件被移除时沿用 active-service 快照保留停止/日志入口。批量面板、共享资格谓词、快照、3 并发和 revision guard 对脚本同样生效；脚本不参与打包。
- **受约束脚本启动**：Host 只接受当前会话扫描结果中的不透明脚本 ID，没有命令、路径、cwd、argv 或 env 输入字段。Windows `.bat/.cmd` 走系统原生 `cmd.exe`，固定 argv 为 `/d /v:off /s /c ""%SERVICE_DECK_SCRIPT%""` + `windowsVerbatimArguments: true` + `shell:false`，脚本真实绝对路径只通过受控的 `SERVICE_DECK_SCRIPT` 环境变量传递；`/d` 禁 AutoRun、`/v:off` 禁延迟展开，不对项目名/浏览器字符串做 shell 拼接。启动前校验真实路径、脚本本身不是 symlink/junction、cwd 重合于脚本目录、解释器路径与常量模板；目录外路径/篡改参数/额外 env 均拒绝。`.sh` 使用解析到的绝对 bash/sh argv `['--', 脚本绝对路径]`；Windows 上用 Git 发行目录的 `bash.exe`，POSIX 上用解析到的 `/bin/bash`、`/usr/bin/bash`、`/bin/sh` 或 `/usr/bin/sh`，`shell:false`。默认 cwd 为脚本所在目录并继承现有环境与进程树收尾；日志复用原有有界日志器与运行日志面板。脚本日志流按行先严格 UTF-8 解码、失败再回退 GB18030，仅作用于脚本进程（npm/Maven/Java 原有 UTF-8 解码不变）；不在启动前强制 `chcp`，因此不会改动脚本的代码页语义或常见 GBK 旧脚本。已支持同编码 UTF-8、同编码 GBK 及单独 cwd 行；**已知边界**：若单个 `.cmd` 同一行同时输出 UTF-8 字面量字节和由 cmd 展开的 GBK 环境路径（如 `echo 中文%CD%`），整行只能按一种编码解码，UTF-8 段会出现替换/乱码，不为此强制更改代码页或重构旧脚本。日志行缓冲有界：超过既有行预算后按原有 truncation 语义输出带 ` …` 的行并丢弃该行余量至 LF；`clear` 同时清除解码器未完成半行，清空前后半行不会拼接重现。
- **启动前脚本格式兼容**：保留现有扫描 ID、解释器校验与固定启动模板，只在启动/重启前、校验原脚本之后检查原始字节。Windows `.bat/.cmd` 若已经是纯 CRLF 且无 UTF-8 BOM，直接运行原文件且不创建任何副本；若含孤立 LF/混合换行、孤立 CR 或明确 UTF-8 BOM，则先在**原脚本同一目录**用 `wx` 独占创建（随机 32 位十六进制名、`0600`、不覆盖已有文件）一次性隐藏同目录临时副本 `.service-deck-compat-<token>.<原扩展名>`，仅规范化换行（CRLF）并去掉 UTF-8 BOM；其余字节（UTF-8 或 GBK 文本、中文 REM、空格、`& % ! ^ ( )` 等元字符）逐字节保留。启动时受控的 `SERVICE_DECK_SCRIPT` 只指向该副本，`cwd`、原脚本 ID、服务快照、日志中的命令/相对路径均为原脚本；不修改原脚本、项目配置或源码。因为副本与原脚本同目录，`%~dp0`、`%~pd0`、`%~d0`、`%~p0` 的目录含义保持不变，相对资源查找正常；但 `%0`、`%~f0`、`%~nx0`、`%~n0`、`%~x0`、`%~dpnx0`、`%~s0`、`%~z0`、`%~dp$PATH:0` 等依赖原脚本完整名、文件名、短名、时间/大小/属性或 PATH 搜索的写法会指向副本名，因此在创建副本前词法检测并拒绝（`SCRIPT_COMPAT_NAME_DEPENDENT`，整行 `REM`/`::` 注释忽略），UI/API 给出改用 `%~dp0` 或直接保存为纯 CRLF 的明确原因；不会静默执行错误脚本或在失败后自动重试。脚本目录不可写/无法独占创建副本时返回 `SCRIPT_COMPAT_UNAVAILABLE`，不会转而使用系统临时 cwd 或原脚本；UTF-16 字节序标记或二进制 NUL 字节在任何换行判断之前直接拒绝（`SCRIPT_FORMAT_UNSUPPORTED`），不会把无 BOM UTF-16/二进制原样执行或错误尝试兼容。Windows Git Bash 的 `.sh` 只在同一已校验 Git Bash 路径下对 CRLF/混合换行/孤立 CR 或 UTF-8 BOM 做同目录 LF 临时副本（原生 LF 直接运行），已验证 `dirname "$0"` 与同目录资源；Shell 副本的 `$0` basename 仍会变化，不静态拒绝 `$0` basename 依赖，POSIX 的 CRLF `.sh` 不做未验证转换，UTF-16/NUL 同样在判断前拒绝。临时副本名以点开头且精确匹配保留模式，扫描器显式跳过；自然退出、spawn 失败、运行失败/停止、重启和插件 `dispose` 都在进程关闭/收尾时删除副本（重启旧副本先删、新副本单独创建）；Host 被强制终止时仅尽力同步清理，遗留的隐藏保留文件会被扫描忽略。兼容层不修复脚本自身语法错误、缺环境/依赖、权限/端口问题或同一日志行混合编码，不自动安装依赖、不猜改命令、不改代码页。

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
- 日志按增量解析并按视口渲染，轮询没有新日志时不会重复解析全部 2000 行，长时间跟随也不会保留无界的历史渲染节点。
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

### 当前开发版（未发布）：紧凑工具窗、统一 Maven 设置/根项目与本地打包

本节描述当前开发版实际行为；与上方 0.1.2/0.1.3 历史版本中“右侧控制台固定占满剩余高度”“复制/编辑在启动命令行/左树行”等旧布局描述有差异时，以本节和当前 `client.js` 为准。

- 扫描遍历在进入目录前跳过名称**精确等于** `tmp` 或 `temp` 的目录（不区分大小写、任意嵌套层级），因为这类目录常存放完整可运行的临时副本。`tmp-app`、`template` 等近似名称不受影响；工作区根目录本身恰好名为 `tmp` / `temp` 时照常扫描。该判断复用现有 `skippedDirectories` 计数，不新增扫描上限，也不改变 Service ID、组协议或已存 Java 配置。
- 侧栏一级分组为语言：Java 合并 Spring Boot（Maven/Gradle）、Maven/Gradle 与普通 Java；Node 服务统一归入 JavaScript / TypeScript（JS/TS 双 logo）；`.NET` 服务按扫描器生成的 `description` 起首语言（`C# ·` / `F# ·` / `VB.NET ·`，或显式 `projectLanguage`）分组，证据缺失回退 `.NET`，不从服务名或路径猜测；未知组按原 `groupLabel` 回退并使用通用图标。`.NET` 项目扩展名判定大小写不敏感。
- 语言 logo 为 Devicon 的本地内联 data URI，运行时不联网、不新增运行依赖；来源与 MIT 许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。语言名称、打包状态、日志标签与不可用原因均加入 `client.js` 内置中英词典，外部 locale 缺失时仍回退到内置文案。
- 侧栏行是单行树：唯一名称占满可用宽度，仅同名服务以短次要上下文区分；完整相对路径在 tooltip 和右侧组列表。组标题可鼠标/键盘展开收起；用户主动折叠优先于选中组默认展开，行内只保留运行/打包徽标，不显示重复“未运行”或状态灰点，不常驻配置按钮。
- 详情采用紧凑概览：运行状态贴近名称/路径，主操作集中一处；运行可用性与最近打包结果分别说明缺少工具、无效来源、退出码、预计输出或未知原因。启动/打包命令按需展开。Maven 视图与根项目共用紧凑工具窗，无独立服务选中时右侧列当前组服务。
- 日志在服务/Maven 根有活动、已有日志或用户主动点开时显示，区分“运行日志”/“打包日志”；空闲 Maven 只保留一个可点开的“打包日志”入口，不显示重复标签。右侧工作区是 flex 布局：标题/操作/概览/命令以及 Maven 模块放在内部可滚动的 `.sd-work-scroll`，展开日志时该内容区最多占 42% 高度并可独立滚动，`.sd-log-panel` 与 `.sd-log-viewport` 用 `flex: 1 1 0; min-height: 0` 占满剩余可见高度，不再使用固定 `px`/`vh`/`clamp` 日志高度或上限。服务运行/打包和 Maven 根 install 共用该约束；收起日志后内容区恢复全部高度。长行在日志视口内部横向滚动，模块和展开的启动/打包命令可用鼠标滚轮滚到末尾；跟随、换行、清空、收起与限量环缓冲保留。长日志只渲染当前可见区域并保持文本可选择/复制。
- 窄屏/容器查询下隐藏拖拽条、收窄留白、把宽表分组列改为紧凑单列，操作与开关可换行；根节点继续保留 `data-conversation-composer-overlay` 与 composer 高度预留，不遮挡浮动输入框。侧栏、详情与日志各自滚动，根与宿主页面不出现横向溢出。
- **统一 Maven 设置**：`maven-settings.json` 存在当前 DSH profile 的插件数据目录，跨工作区共享 Maven 安装目录（手动设置）、可选 JDK/JAVA_HOME（手动设置）与可选已有的 `user settings.xml` 路径；空字段表示从默认 PATH/环境解析或未指定。设置接口只接受这三个字符串字段，保存时严格校验目录/启动器布局、JDK 的 `java`/`javac` 与已存在的 `.xml` 常规文件；只检查 XML 路径元数据，不读取/复制内容，更不写入工作区或仓库。每次扫描、运行、打包与 install 前重新验证；配置路径失效会显示字段级原因并阻止相应操作，不会静默回退到另一套设置。Maven 运行与本地打包使用同一设置和 classworlds 启动解析。真实扫描未向 profile 保存任何设置。
- **Maven 根项目工作台**：从工作区 POM 的 `<modules>` 图构建根项目（不按 Java 主类或服务数猜测），隐藏被引用的嵌套聚合器，顶层根包含根 POM 声明的所有静态直接模块并显示模块状态/打包类型；Workbench 仅保存按工作区隔离的 `skipTests`（默认开启，传 `-DskipTests=true`）与所选根 ID，支持 API 严格校验与持久化。
- **根 install**：用户点击 Install 时由 Host 按当前根快照重建 `mvn -B -f <rootPom> [-DskipTests=true] install`，安装整个可信根 reactor 到 Maven 本地仓库；各模块默认在自己的 `target` 目录生成产物，聚合 POM 本身无伪造目标。根或静态模块缺失、越界、符号链接/junction、循环聚合、快照变化会在启动前拒绝（`MAVEN_ROOT_UNINSTALLABLE` / `PACKAGE_PLAN_STALE` / `LAUNCH_PATH_REJECTED`），不执行半套构建；与运行/模块打包的冲突按顶层根 POM scope 检查，活跃任务 scope 相同时返回 `PACKAGE_CONFLICT`，重复相同任务才共享。根 POM 列表与严格安装计划不暴露给前端目录响应。
- **子进程日志编码**：JDK 17 Windows 在重定向管道下默认 stdout/stderr 为 GBK（中文 `d6d0cec4`，UTF-8 解码成替换字符，emoji 变 `?`）；仅传 `-Dfile.encoding=UTF-8` 即同时覆盖两条流及默认/Logback appender。插件管理的 Maven classworlds launcher 在 JVM 启动参数中明确加入 `-Dfile.encoding=UTF-8`；Spring Boot Maven fork 通过仅限该子进程作用域的 `JAVA_TOOL_OPTIONS` 追加默认（不覆盖 POM/运行配置的 `<jvmArguments>` 或命令行 `spring-boot.run.jvmArguments`），已存在的无关/显式编码选项保留原拼写（Windows 环境键不区分大小写），显式 `file/stdout/stderr.encoding` 由 fork 命令行优先覆盖默认。JVM 自身打印的 `Picked up JAVA_TOOL_OPTIONS: ` 启动诊断行在 Maven 运行日志中仅按该精确前缀过滤，不匹配业务输出，也不在 UI/诊断回显环境值；其他工具与父进程环境不受影响。POSIX 直接 Maven 用作用域 `MAVEN_OPTS` 并保留已有选项。此默认只覆盖插件管理的 Maven/Spring Boot fork 路径；普通 `java` 直启和 Gradle 仍按各自 JVM/默认编码，未做全局 GBK 猜测或强制所有日志按 GBK。

#### 本地打包规则与 Windows 启动器边界

- 打包只由用户点击“打包”触发；预览命令与实际执行来自同一份 Host 扫描计划。浏览器仅提交 `sessionId`/`serviceId`（动作 `package`、`packageClear`），不传路径、命令或参数。每次打包前 Host 重新确认会话、工作区与当前扫描结果，并重验计划路径与可执行入口，实际 argv 由 Host 重建。
- **Node**（Vue/Vite/Electron/uni-app 等）：只执行 `package.json` 已声明的构建脚本。若发现的运行脚本是 `dev:<target>`，优先使用已声明的同名 `build:<target>`；否则使用已声明的 `build`；都没有则不可用。不会把 `dev`/`start` 当打包，不触发 publish/deploy，不推测其他脚本。当前仅支持 npm/pnpm；实际命令为 `npm run <script>` 或 `pnpm run <script>`。Node 产物位置未知（由项目构建脚本决定），界面明确显示未知。
- **Maven / Spring Boot**：使用模块 POM 的 `package` 生命周期。若可信聚合 POM 的 `<modules>` 直接列出该模块目录，则用 `mvn -B -f <reactorPom> -pl <reactorModuleRelative> -am package`；否则用 `mvn -B -f <modulePom> package`。`-pl` 相对聚合 POM 目录计算并核验目标模块目录及其 `pom.xml`；不写死自定义 flags/properties，不运行测试或安装依赖。输出预计为模块 `target` 目录，成功与否只由进程完成状态决定，不把旧产物当本轮成功。Gradle 打包暂不可用，明确显示原因而不伪造命令。
- **.NET**：`dotnet publish <projectRelative> -c Release`，是本地落盘发布（publish），不表示对外部署。只有单个字面量 `TargetFramework` 且无 `<PublishDir>` 时预计输出 `bin/Release/<tfm>/publish`；多目标、自定义发布目录等情况明确未知。
- 其他语言或缺少可靠构建入口的服务显示不可用原因（如无 build 脚本、语言不支持、启动器不受支持或缺少工具）。打包任务按 `${workspaceScope}\0${buildKey}` 共享；Java 运行配置副本指向同一来源/模块时共享同一 build key，重复请求返回 shared 而不并发启动。打包状态/日志/清理与运行进程完全独立：构建失败不影响运行，停止/重启不终止打包，Host 卸载 dispose 回收两个管理器及进程树；工具链解析期间若已开始卸载，则在 spawn 前再次检查 disposed，避免孤儿任务。
- **Windows 运行链路**：不经过 `shell: true`，也不执行 `.cmd`/`.bat`/`.ps1` wrapper。Node 的 npm/pnpm/yarn/bun 运行与本地打包共用同一包管理器解析：识别 PATH 的 `pnpm.cmd`/`npm.cmd`/`yarn.cmd` 同目录 `node_modules/<pm>/package.json#bin`（原生 `pnpm.exe`、`bun.exe` 等直跑；JS CLI 用解析到的 `node.exe` 启动 `npm-cli.js`/`pnpm.cjs`/`yarn.js` 或 corepack 的 `dist/<pm>.js`），无法识别的布局或缺少依赖标为缺失工具/不可用而非执行 wrapper。`gradlew.bat` 与 `mvnw.cmd` 仍被拒绝或标为缺失工具；**Maven 运行通过发行版 classworlds 直启**：由配置的 Maven 目录或 PATH 推出 Maven home，验证 `bin/mvn.cmd`、`bin/m2.conf` 与 `boot/plexus-classworlds-*.jar`，用配置的 JDK 或 PATH 的 `java.exe` 直接启动 launcher（传 `-classpath`、`-Dmaven.home`、`-Dmaven.multiModuleProjectDirectory` 等），不运行 `mvn.cmd`。Maven 运行、模块打包与根 `install` 共用这份解析与设置；JDK/JAVA_HOME 或 Maven 配置失效时明确不可用并说明字段/原因。
- **Windows 打包受约束直启**：npm/pnpm 的 `.cmd` 不交给 `cmd.exe`；Host 解析同目录 `node_modules/<pm>/package.json` 的 bin，`pnpm.exe` 直跑、JS 入口用解析到的 `node`、corepack 布局使用 `dist/<pm>.js`，真实路径必须留在工具包目录内；支持含空格、中文与 `&` 的项目路径，无法识别的布局标为不可用。Maven 同样走发行版 Java classworlds（有手动设置时传 `-s <user settings.xml>`；设置路径必须是已有 XML，仅检查路径元数据），不执行 `mvn.cmd` 或 shell。此直启路径不继承 `mvn.cmd` 的 JVM 包装行为，不会自动应用 `.mvn/jvm.config`、`MAVEN_OPTS`、`MAVEN_ARGS` 或 `mavenrc`/批处理附加逻辑；Maven 自身仍读取标准项目/用户配置（如 `.mvn/maven.config`、`~/.m2/settings.xml`），需要额外 JVM 包装的项目可能出现参数差异。POSIX 直接执行解析到的 `mvn`（有自定义设置时加 `-s`）。.NET 在 Windows 直接启动 `dotnet.exe`。
- Windows 进程树清理使用 `taskkill /PID <pid> /T /F`，POSIX 使用进程组信号与轮询。真实自动回归覆盖本机 npm/pnpm 声明脚本打包、真实 `dotnet publish -c Release` 本地产物，以及假 Maven classworlds launcher 的完整 argv/进程/产物；独立本地临时 fixture 已另外用真实 Maven classworlds 验证 app 与 sibling JAR 落盘。真实 SCUM 工作区仅做只读扫描，未对真实工程执行打包或启动服务。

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

也可以本地打包后交给 DSH 安装（`<新的临时目录>` 换成系统临时目录；不要覆盖已有验证包）：

```sh
npm pack --pack-destination <新的临时目录>
dsh plugin add ./dsh-plugin-service-deck-0.1.3.tgz
```

后一条命令来自 DSH 内置插件文档。本轮验证**没有执行安装、发布或升级**，没有改动用户 DSH profile 或插件配置；`0.1.3` 来自未改动的 `package.json`，本地包内容可能比 npm latest 新，但不代表已发布版本。安装后需要在 DSH 插件界面确认/启用，并在新会话中查看效果。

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
5. 日志区有“运行日志”/“打包日志”两个独立标签；打开后“跟随”在滚到底部时自动滚动，向上滚动自动关闭跟随；可清空当前标签的主机日志或收起日志面板。无内容时点击日志入口可主动查看。
6. 编辑工程文件后点击右上的刷新按钮重新静态扫描；已有运行进程不会被刷新停止。
7. Java 服务在详情主操作行提供“复制配置 / 编辑配置”。复制会预填当前配置并生成独立副本；副本可以再次复制。编辑、重置、删除都在弹窗中确认，运行中的副本不能删除。环境变量值默认掩码，逐项“显示”后才展开。运行中的编辑保存后需等“下一次启动或重启”生效。
8. 选中服务后点击“打包”查看任务状态与独立的打包日志；详情概览显示运行可用性与最近打包结果/预计输出，启动与打包命令可分别展开。打包不会自动启动、停止或部署服务。

### 状态

- **未运行**：没有该工作区的运行记录。
- **编译中**：普通 Java 正在用 `javac` 编译到临时目录。
- **启动中 / 运行中**：子进程或 Java 主类已启动。
- **停止中**：已向进程组发送终止信号，等待整组退出；必要时升级为强制结束。
- **已退出**：进程自行退出，保留退出码、信号与日志。
- **已停止**：由“停止”或插件卸载结束。
- **已移除**：之前启动的服务在当前扫描中消失，但仍有活动进程；只允许停止、清空和查看日志。

## 支持边界与发现规则

扫描器只读工作区文件，跳过隐藏目录、依赖目录、构建产物目录、常见缓存目录、名称精确为 `tmp` / `temp` 的目录（大小写不敏感、任意嵌套层级，工作区根目录本身除外）以及所有符号链接。默认限制为 6000 个目录、30000 个文件、深度 12；达到限制会在界面提示结果可能不完整。扫描失败不会回退到全局目录或默认目录。

项目入口过滤以**项目/工程目录**为单位：排除 `tests`、`docs`、`benchmarks`、`examples`、`mock`、`playground`、`fixtures`、`generated` 等明确非应用目录，以及名称属于更新辅助工具的项目（例如 `UpdateHelper` 这类 `update` + `helper`/`tool` 组合）。不会根据 Java 包名或类名中的 `example` / `demo` / `sample` 等词过滤；`src/main/java/com/example/demo/DemoApplication.java` 只要具备启动证据就会显示。所有 Java 服务标题使用启动类简名，`relativePath` 保留模块/源码根位置，便于在左侧区分同名的多个应用。

| 类型 | 说明 |
| --- | --- |
| **Maven / Spring Boot** | 读取 `pom.xml` 的父子关系、modules、plugins、dependencies；查找父级 `mvnw` 或 PATH 中的 `mvn`。打包为 `pom` 的聚合模块与没有 `main` 方法的库模块不运行。只把具有类级启动证据的 `main` 列为 Boot 入口（注解在类上且配合 `main`，或 `main` 内调用 `SpringApplication.run` / `from` / `SpringApplicationBuilder` 等）；真实启动类可以多个，注释与字符串中的伪证据不算。父 POM、插件、依赖只用于识别模块上下文，不会把普通工具 `main` 变成 Boot 服务，也不会把它们降级为普通 Java。命令是 `spring-boot:run -Dspring-boot.run.main-class=<FQCN>`。 |
| **Gradle / Spring Boot** | 读取 `build.gradle(.kts)`、`settings.gradle(.kts)` 与父级 `gradlew`；Spring Boot 同样要求类级启动证据，`bootRun` 使用临时 init script 设置 `dsh.serviceDeck.mainClass`。非 Boot 的 `application` 模块仅在配置了主类，或能判定为应用入口时列一个默认 `run`。 |
| **普通 Java** | 对未归任何 Maven/Gradle 项目管理的 Java 源码，按源码根目录分组，`javac` 编译到临时目录，再运行所选主类。需要 `java` 与 `javac`。单个普通主类若非工具类或已配置主类可保留；明显是工具/管理器/生成器/辅助类的单 `main`，以及多 `main` 库中的杂项入口会过滤。 |
| **Node.js / Vue / Vite 等** | 按最近祖先工作区根的 `packageManager` 字段或最近的锁文件选择 npm / pnpm / yarn / bun（例如 Matrix 根的 `pnpm@10.30.3` 决定子应用的 pnpm）。每个 package 只列一条默认应用入口，优先级为 `dev` → `dev:*` → `start` → `start:*` → `serve` → `serve:*` → `develop` → `app/server/web`；`build`、`test`、`lint`、`typecheck`、`preview`、`watch`、`storybook` 等脚本不列。声明 workspaces / `pnpm-workspace.yaml` / `lerna.json` 的根包如果脚本使用 turbo、nx、`pnpm --filter`、`--recursive`、`concurrently` 等聚合转发方式，则跳过其入口。非 private 的导出型组件库（`exports`/`types`/`module`，且没有 `index.html` 或应用信号）、`vite build --watch` 构建脚本和 Storybook 库脚本会被过滤；带 `index.html` 的真实 Vite 应用即使同时使用 Storybook 也保留。命令是 `<package-manager> run <script>`，Windows 运行通过共享 resolver 发现本机安装形态。 |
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
- Maven 普通 Java 通过 `exec:java` 目标启动；如果项目/本地仓库没有可用的 exec 插件会失败并显示日志。多模块中直接运行一个模块不会自动构建同仓 sibling 依赖，需要这些依赖已经安装/缓存；运行链路不会擅自执行 reactor 构建。需要手动构建时使用独立的“打包”动作（见上方本地打包规则，按可信聚合根执行 `-pl ... -am package`）。
- Gradle 多主类覆盖依赖运行时 init script 和 Gradle `JavaExec.mainClass`；本机未安装 Gradle，因此真实 Gradle 启动未做端到端运行验证，只验证了扫描命令与参数。
- Java 运行配置额外参数不经过 shell；Maven 对同时含单双引号的参数有无损传递限制（见上），也不做变量展开。`java-maven` 的 `exec:java` 无法设置目标 JVM 选项或 Spring profiles。`java-maven` 与 Gradle 的配置参数目前只有启动 builder/API 级验证，没有真实启动端到端测试；真实双配置运行覆盖的是普通 Java 与 Spring Boot Maven。
- 保存的 Java 运行配置只在本机、按工作区 ID 保存，不随仓库迁移；环境变量为明文，因此不要把长期密钥当作受保护数据。插件不会主动回显变量值，但应用自身的日志、错误或 `ps` 类进程信息仍可能暴露它，插件不能保证。
- 由各语言运行时安装方式决定的可执行包装器支持有限，见下面 **Windows**。
- 服务没有交互式 stdin、终端模拟、端口分配或健康检查；日志为内存中的只读 stdout/stderr 流。输出上限为每个服务 2000 行、256 KiB，单行超过 32 KiB 会截断；清空日志会轮换日志 epoch。
- 可执行文件和依赖错误可能以英文运行时日志显示；缺少工具、权限/路径拒绝、工作区/服务错误在 UI 和 API 中使用结构化错误码。
- 启动后关闭“服务”标签不会自动停止服务（由 Host 的该工作区生命周期持有）。插件卸载、Host 正常退出时会停止全部进程树；Host 被强制杀死时只能做最佳努力的退出清理，无法绝对保证。
- 本地打包只支持上表列出的 Node（npm/pnpm 已声明 build 脚本）、Maven/Spring Boot 与 .NET；Gradle 打包、yarn/bun 打包及其他语言没有可靠入口时明确显示不可用。Node 输出位置未知；Maven/.NET 的预计输出路径只是计划给出的位置，不保证构建成功或文件已更新；自定义/多目标项目明确未知。打包不自动安装依赖、不运行测试、不部署、不修改项目配置。
- 打包日志与运行日志相互独立，不写入同一宿主日志流；打包产物只落在构建工具自己的输出目录。Host 不提供任意文件读/下载接口，界面只显示计划预计路径或“未知”，不会把 stale 文件当本轮成功。
- 未指定工作区、未打开的会话、远程执行主机、工作目录已经偏离关联工作区的情况都会被拒绝，不回退。只支持本地工作区。
- 服务状态属于工作区，不属于某个会话。同一工作区的 A、B 会话看到同一服务状态/日志，都能停止它；不同工作区即使相对路径和 Service ID 相同也互不影响。

## 安全模型

浏览器请求只允许以下动作和字段：

| 请求 | 字段 |
| --- | --- |
| `catalog` | `sessionId` |
| `sync` | `sessionId`，可选 `watch: { serviceId, after?, epoch? }`、`packageWatch: { serviceId, after?, epoch? }` |
| `start` / `stop` / `restart` / `clear` | `sessionId`, `serviceId` |
| `batchStart` / `batchRestart` | `sessionId`, `serviceIds`（非空、无重复、最多 700 个合法当前格式 ID 的数组；与单项 `serviceId` 共用同一 ID 规则） |
| `package` / `packageClear` | `sessionId`, `serviceId` |
| `configGet` | `sessionId`, `serviceId` |
| `configSave` | `sessionId`, `serviceId`, `name`, `profiles`, `jvmOptions`, `programArgs`, `env` |
| `configCreate` | `sessionId`, `sourceServiceId`, `name`, `profiles`, `jvmOptions`, `programArgs`, `env` |
| `configReset` / `configDelete` | `sessionId`, `serviceId` |

任何 `path`、`cwd`、`command`、`args`、`mainClass`、`module`、`workspaceId` 或多余字段都会被拒绝（HTTP 400）。配置 API 只接受上表的 Java 字段；`env` 每项只能有 `key` 和 `value`，最多 64 项。Host 的 `catalog` 只返回 `publicServices`（含安全 `package` 摘要：`supported`、`available`、`reason`、`missingTools`、`kind`、`tool`、`command`、`expectedOutput`）和 `runConfig` 摘要（`envKeys` 仅列键名，不含值）；`launch`、绝对路径、`cwd`、`sources`、`signature`、原始构建/启动 `args` 与 Java 源文件列表不会下发客户端。完整环境变量值只在当前一个配置的 `configGet` 响应中出现，供编辑器编辑。

批量生命周期请求只接受上表字段；`serviceIds` 为空、重复、不合法或超过 **700** 项时返回 HTTP 400 `VALIDATION_ERROR`，现有 32 KiB 请求体上限超限返回 HTTP 413 `REQUEST_TOO_LARGE`，均不会启动任何目标。单目标失败不影响其他目标；响应按输入顺序给出每项结果，`states` 只含成功目标；超过 700 个可操作目标时客户端不发请求并标记 `BATCH_TOO_LARGE`。

Host 启动服务前会：

1. 用 `sessionId` 找到 live Session；
2. 只接受 `workspaceRegistry.list()` 中 `sessionIds` 包含该 Session 的唯一工作区；
3. 检查 `workingDirectory.host(session)` 为空，并且当前工作目录仍在工作区 realpath 内；
4. 重新静态扫描并只用扫描产出的 Service ID 查找内部启动计划；
5. 复查启动目录 realpath、可执行文件 realpath、Java 源文件 realpath 都在工作区内，拒绝链接逃逸；
6. 读取 Java 运行配置后每次重新规范化/校验（不信任存盘内容），并与扫描到的来源、模块和主类绑定；无效或来源缺失的配置不能启动或重启。

打包动作同样以 `sessionId` 重新解析当前工作区与全新扫描结果，只从扫描计划取打包目标；Node 重新读取并核验已声明脚本，Maven 重新核验工作区、POM、可信 reactor 根、模块目录及其 `pom.xml` 的 realpath，.NET 重新核验项目 realpath 与固定 Release publish argv。Maven 设置走 `mavenSettingsSave`（只接 `mavenHome`/`javaHome`/`userSettings` 三个字符串），根工作台走 `mavenPrefsSave`（`rootId` 与布尔 `skipTests`）和 `mavenInstall`（`rootId`/`skipTests`）；它们都要求当前 live Session/工作区，拒绝额外字段和非法 ID/类型，安装前重新读取根快照、静态模块 POM 与工具链，不信任客户端路径或命令。打包与运行使用独立管理器、日志和清理；`package`/`packageClear` 不接受客户端命令或路径，不暴露任意文件读取/下载或终端接口。

合法虚拟环境的 `python` 通常是指向系统解释器的符号链接；`venv` 目录与 `bin`/`Scripts` 目录本身必须是工作区内真实目录，最终解释器链接可以指向系统 Python。指向工作区外的 `.venv` 目录或外部 wrapper 链接会被跳过。

路径验证、进程启动、停止和日志都在 Host 完成。进程以独立进程组启动（Windows 使用 `taskkill /T`）；POSIX 停止先发 SIGTERM，等待宽限期后发 SIGKILL，并轮询进程组是否真正消失。无法确认已消失时保持 `stopping`，不会伪装成“已停止”，并拒绝重启。

### Windows 边界

Windows 上不把项目路径或参数交给 `shell: true` 拼接执行，也不执行 `.cmd`/`.bat`/`.ps1` wrapper。**运行链路**不再一概禁用 Node 包管理器：npm/pnpm/yarn/bun 经共享 `resolveNodeRunLaunch`/包管理器 resolver 找到原生 exe 或真实 JS CLI（含 `pnpm.exe`、`bun.exe`、同目录 `node_modules`、corepack 布局），把已解析的绝对工具入口与参数交给 Host；catalog 的 `missingTools`/提示与 start/restart 使用同一解析，无法识别或缺失则明确不可用。工作目录保持项目目录（不以 workspace 根替代），pnpm 等自行遵循根 `packageManager`（含嵌套 pnpm 脚本）；`mvnw.cmd`、`gradlew.bat` 仍拒绝或标为缺失工具，`mvn.exe`/`.cmd` 不含任意 wrapper 执行。Maven 运行在 Maven home 与 JDK 可解析且 classworlds 布局可信时用 `java.exe` 直接启动 launcher，与打包共用 `resolveMavenRunLaunch`/设置验证。进程管理器只接受已验证的 Maven classworlds 或 Node 包管理器启动元数据，不执行 `.cmd`、不放宽任意绝对路径；Node 校验声明的脚本、`run <script>` 参数、原生 exe/node.exe 与工具包内真实 JS 入口，拒绝被篡改的 launch。

**打包链路**是独立的受约束启动路径：npm/pnpm 的 `.cmd` 由 Host 解析同目录包入口后用 `node`/`.exe` 直接启动（与 Node 运行共用 resolver）；Maven `.cmd` 与 Maven 运行共用发行版 Java classworlds 直启（不执行 `mvn.cmd`、`shell`，使用同一已校验 Maven home、JDK 与可选 user settings.xml）；.NET 直接启动 `dotnet.exe`。这些路径拒绝无法识别或逃出工具包目录的布局。Maven classworlds 直启不会继承 `mvn.cmd` 的 `.mvn/jvm.config`、`MAVEN_OPTS`、`MAVEN_ARGS`、`mavenrc`/批处理附加行为；详细差异与已验证范围见上方“本地打包规则与 Windows 启动器边界”。

Windows 的进程树清理使用 `taskkill /PID <pid> /T /F`；POSIX 使用进程组信号与轮询。Windows 上已用真实 npm/pnpm 声明脚本与 `dotnet publish -c Release` 回归验证打包；Maven 自动测试使用假 classworlds launcher 并验证配置 JDK、空 PATH、参数与验证拒绝，另有独立临时真实 Maven classworlds fixture 验证根 reactor install、模块 JAR 落盘与 Windows `exec:java` 运行。Windows 不提供 POSIX 式进程组存在性探测，父进程先退出后的孤立子进程清理只能尽力而为，已文档化为限制。

## 测试与验证

本仓库运行时无第三方依赖，测试使用 Node 内置 `node:test`。全部测试只在本项目的 `.test-tmp/` 内创建临时工程，测试结束会删除；不会启动用户实际工程，也不会修改用户 DSH 配置。Spring Boot 测试强制 `-o` 离线模式，并用 fixture 自己的 `-gs` 与 `-s` 设置隔离用户 Maven 设置，只读取本机 Maven 缓存。

浏览器预览是可选测试依赖：`playwright-core` 与 React 18 UMD 只安装到 `.test-tmp/ui-preview-deps`，由 `.gitignore` 忽略，不会进入运行包。临时依赖或本机 Chrome 不存在时，`npm test` 中的浏览器用例会明确 skip；准备工作如下：

```sh
npm install --prefix .test-tmp/ui-preview-deps --no-save --ignore-scripts playwright-core@1.56.1 react@18.3.1 react-dom@18.3.1
npm run test:ui
```

预览直接加载本目录的 `client.js`，用真实 React 18 根组件、真实 CSS 和真实 log parsing 渲染；只 mock Host 的 `fetch`/状态。测试宿主按 DSH 的 `ConversationRoot` 规则复刻默认 `flex: 1 0 auto` 与 `:has([data-conversation-composer-overlay])` 约束，并用固定的 `--dsh-composer-height: 152px` 浮动输入框覆盖层验证预留高度。合成 SCUM 风格 fixture 含 15 个服务与三个语言组（Java 4、JavaScript/TypeScript 10、C# 1），包括同名 `web-ele` 的两条不同路径和 `mobile · dev:mp-weixin` → `pnpm run build:mp-weixin`；服务名、路径、命令和日志均为合成数据。按常见安装位置查找 Chrome/Chromium/Edge，也可用 `DSH_UI_PREVIEW_CHROME` 覆盖。每次运行生成 `.test-tmp/ui-preview/screenshots/` 下 30 张当前截图并写入 `.test-tmp/ui-preview/report.json`。

```sh
npm run check
node --test test/client.test.js test/manifest.test.js test/log-store.test.js test/run-config-store.test.js test/packaging.test.js
node --test --test-name-pattern "passing a directory|workspace membership" test/service-deck.test.js
node --test test/ui-browser.test.js
npm pack --dry-run --json
```

Windows PowerShell + Node 20 下，若 `npm test` 的 `test/*.test.js` 未被 shell 展开，可保持脚本不变，改为把枚举后的绝对测试路径数组传给 `node --test`；依赖符号链接或父 wrapper 的扫描基线用例在 Windows 可能因平台权限/行为失败，本轮相关契约使用上面的定向命令验收。`test/service-deck.test.js` 的公开 catalog 字段断言已加入 `package`，并继续禁止 `launch`/`cwd`/`sources`/原始 `args`。

验证范围：

- **扫描器**：Maven 多模块 + 父 wrapper + 多个真实启动类（注解、`SpringApplication.run`、`SpringApplicationBuilder`）；同文件工具 `main`、注释/字符串伪证据、只有 Boot 模块上下文但没有启动证据的 `main` 均排除；`com.example.demo` 包与 `DemoApplication` 不被名称误杀；Gradle 多项目与多主类参数；Node 默认入口选择、workspace 聚合转发过滤、非 private 导出组件库与 `vite build --watch` 过滤、带 `index.html` 的 Storybook 应用保留；Python/Go/Rust/.NET/PHP/Ruby 的非应用路径过滤；显式 `IsTestProject` 与更新辅助项目过滤；依赖/构建/链接/外链 wrapper/外链 venv 跳过；扫描不执行脚本；缺工具标记；当前开发版新增 `tmp`/`temp` 任意嵌套副本过滤与 `.NET` 扩展名大小写不敏感回归。
- **Java 运行配置**：参数文本的单/双引号与空格/中文往返、Maven 同时含单双引号拒绝；profiles/JVM/环境变量允许与拒绝（javaagent、classpath、OnError、远程 JMX、保留环境变量、大小写重名）；五种 Java 启动类型的 profiles/JVM 能力矩阵；Spring Boot Maven property、`exec.args`、Gradle base64 init-script property 与普通 Java launch 的输出拼装；私有存储 0700/0600、原子写入、跨实例重载、workspace 隔离与损坏文件拒绝。
- **真实进程**：两个 Node 服务并行、stdout/stderr 不串、独立停止、重启新 PID 与新日志 epoch；相同服务在两个 scope 隔离；父进程退出后忽略 TERM 且断开 stdio 的子进程被确认清理；忽略 TERM 的 leader 被升级 SIGKILL；无法确认停止时拒绝重启；临时 Java 类目录清理。新增真实 Node 子进程颜色测试：默认管道输出保留 ANSI SGR、`NO_COLOR` / `FORCE_COLOR=0` 的父偏好被尊重、颜色环境不会覆盖显式值。
- **Host / API**：同一工作区不同会话共享运行状态并能互相停止；不同工作区隔离；前端传路径/命令/工作区 ID/额外字段被拒绝；运行中服务被移除后保留已移除记录且只能停止/日志；无已知服务 ID 不执行。
- **批量生命周期与日志缓存回归**：`test/batch.test.js` 覆盖批量请求一次扫描、并发上限 3、输入顺序与部分失败、批末最新状态、超过 200 个实际 ID 单次请求、700 项/32 KiB 超限拒绝、跨会话隔离与真实 manager 逐目标 launch 校验；`test/client.test.js` 覆盖增量日志缓存、跨行 ANSI、跳号重置与旧 owner 释放。
- **Java 配置 Host/API**：配置保存/复制/重置/删除、同名拒绝与不同模块同名允许、默认不可删除、运行中不可删除、重启 Host 后保留、workspace 隔离、catalog 不含环境变量值；源文件删除后副本仍可查看/停止、拒绝启动/重启；手工改坏 store 后重新读取会标记无效、拒绝启动并可修复；存盘路径不在工作区。
- **真实端到端**：普通 Java `main` 与 `npm run dev` 同时启动、日志隔离、独立停止；普通 Java 克隆实际收到带空格/中文的 `-D` 系统属性、程序参数和 env（env 只验证应用内布尔结果与哈希，不直接打印值）；本机 Maven 3.9.11 / JDK 17 离线缓存中的真实多模块 Spring Boot 3.5.11 样例编译、启动并输出标记；新增同一主类两个保存配置并发运行（不同 profiles、随机端口、程序参数、含空格的 `-D` 值、env 哈希，验证停一个另一个仍运行；包含字面单引号经 Maven 传参的往返）。缓存不完整时该测试会跳过。
- **本地打包回归**：`test/packaging.test.js` 覆盖 Node `dev:<target>` → 同名 `build:<target>` 优先/已声明 `build` 回退/无 build 不可用；真实 npm 与 pnpm 经 Host API 执行、重复并发打包只 spawn 一次、真实产物生成、独立状态与日志、失败不影响运行中的普通 Java 服务、工作区隔离；真实 `dotnet publish -c Release` 本地产物与预计输出目录；假 Maven classworlds launcher 验证聚合 POM 目录基准的 `-f/-pl/-am package`、`.mvn` 多模块根、模块 POM 校验与产物；`dispose` 在异步工具链解析期间的防孤儿任务测试。真实 SCUM 工作区只做过只读扫描，未对用户真实工程执行打包或启动服务。
- **Windows Node 运行回归**：`test/node-run.test.js` 覆盖安装目录 `pnpm.cmd` → 同目录 `node_modules/pnpm` 的原生 `pnpm.exe` 与 JS CLI、npm/yarn JS CLI、corepack 布局、原生 `bun.exe` 无 Node 环境、缺失 npm/pnpm 同时报告包管理器与 node、缺失 bun 仅报告 bun；最近祖先工作区 `packageManager` 选择包管理器，catalog 不暴露 `nodeRuntime`/工具路径。篡改 executable、`run <script>` 参数或 route 的 launch 被进程管理器在任何 spawn 前拒绝。真实 Windows 临时含空格与 `&` 路径的 monorepo（根 `pnpm@10.30.3`、应用 `dev` 为嵌套 `pnpm node ...`）经 Host catalog/start → HTTP 200（127.0.0.1 随机端口）→ restart 换 PID → stop 端口释放；应用 cwd 下实际 `pnpm --version` 返回 `10.30.3`，日志 `npm_config_user_agent` 含 `pnpm/10.30.3`。另以真实 Host 启动两个临时 Node 服务验证只启动/重启/停止被指定的服务：停一个时另一个保持运行且端口仍返回 200，已停止服务 `restart` 直接启动并换 PID。真实 Matrix 只读复扫 15 服务中 10 个 Node 服务 `missingTools`/`hints` 均为空，`scum_toolkit_matrix/apps/web-ele` 解析为 `pnpm-exe`、cwd 保持应用目录，在该 cwd 实测 pnpm 版本 `10.30.3`；独立验收另以真实 Matrix 的 loopback 临时参数启动前端并确认 GET `/` 与 `/src/main.ts` HTTP 200，随后清理，未改 SCUM 源码、依赖或锁文件。
- **批量操作浏览器回归与视觉预览**：`test/preview/harness.mjs` 的合成 fixture 覆盖 Ctrl/Cmd 切换、跨语言 Shift 可见树范围、快捷键临时多选后的普通单击回单项、显式勾选模式持续切换、Space/Enter 键盘切换、单项共享重启资格（未启动显示可重启）、单次批量开始后重复点击不增加请求、混合结果（运行跳过活跃、停止仅发活跃项、缺失工具跳过、模拟失败不阻断其他项、不向未选服务发请求）、失败错误与跳过原因逐项展示、完成后保留四项选择。另设置延迟请求与旧 `sync` 响应验证快照/防重入，并确认后续 fresh `sync` 可把 `starting` 推进到 `running`、`stopping` 推进到 `stopped`。深浅色 1440 预览验证紧凑左对齐动作按钮、选中计数、单一显式退出、同名 `web-ele` 右侧全路径、名称在默认侧栏不被截断、勾选/悬停/焦点/状态色可区分且无堆叠预检卡片；430×760 窄窗保持可用与无溢出。
- **脚本回归**：`test/scripts.test.js` 覆盖独立扫描（不运行脚本、不增加旧服务/语言组计数、跳过隐藏/`node_modules`/`vendor`/`target`）、UTF-8 与 GB18030 逐字节分片行解码、同 chunk 长行后下一行与 pending 边界后下一行、有界挂起字节与 reset 丢弃半行；解释器解析缺失 Bash、Git 布局定位与拒绝 System32/WSL shim。真实 Windows 临时目录含中文、空格、`& %TEMP% !Path! ^ ( )` 元字符的 `.cmd`/`.bat`/`.sh` 通过 Host 运行，实测 stdout/stderr 中文（UTF-8 与 GBK 旧脚本）、退出码 7/5/8、默认 cwd、长驻脚本 stop 进程树收尾、日志 clear 清除半行且后续 `-after` 不拼接旧前缀；文件排除按工作区隔离并跨新实例持久化、运行中排除仍可停止/读日志、停止后可恢复；文件夹规则可按宿主规则 ID 在文件夹变空和深浅重叠规则下恢复，重建文件不再被排除；篡改 argv/env、越界路径、错误 cwd/扩展名及 junction 外链在 spawn 前拒绝。另验证 API 只接受当前扫描 ID，额外 `command` 字段/路径字符/未知 ID 被拒。`test/client.test.js` 覆盖纯树逻辑：真实相对目录计数、根级脚本单独归组、同名脚本不同目录、祖先键、展开/折叠后的可见 DFS 顺序。真实 SCUM 工作区仅只读复扫：原 15 个服务分组计数不变（`spring-boot-maven` 4、`node` 10、`dotnet` 1），独立发现 21 个脚本（12 个 `.bat`、9 个 `.sh`），解释器静态解析均可用；纯客户端树为 5 个顶层项目组，计数 `3/3/6/5/4`，其中 `scum_toolkit_matrix` 与 `scum_toolkit_server` 的项目根脚本和 `scripts/deploy` 嵌套层级均被正确归组；未运行其中任何脚本或服务。真实 Chromium→Host 独立验收与当前合成预览均覆盖脚本树、日志、排除、恢复及 430px 无溢出（见预览截图）。
- **Maven 设置与根工作台 / 日志编码**：`test/maven-workbench.test.js` 覆盖设置跨工作区持久化、三字段严格校验、XML 内容不读取/返回、失效配置拒绝并给出字段原因、缺少 Maven/JDK 时报告缺失工具；根模块图计数独立于 Java 服务数、缺失/越界/junction 静态模块阻止 install、嵌套聚合器隐藏且冲突 scope 以顶层根为准、根/POM 快照变化拒绝、每工作区 `skipTests` 与默认开启、API 额外字段/非法 ID 400；假 classworlds launcher 验证 Windows 空 PATH 下配置 JDK 直接启动、参数重建、设置路径、`-Dfile.encoding=UTF-8` 启动参数与运行日志。编码回归验证 classworlds 参数、大小写不敏感合并已有 `JAVA_TOOL_OPTIONS` 无关参数、显式编码不覆盖、运行配置/POM `jvmArguments` 不被命令覆盖、`exec:java` 无 fork 环境注入、POSIX `MAVEN_OPTS` 保留；`test/log-store.test.js` 验证只滤 JVM 启动诊断且保留业务 stderr/UTF-8/ANSI。另以系统临时目录真实 Maven/JDK 验证根 `install`（项目名含中文 `中文安装`/日志 `Building 中文构建` 成功）、Spring Boot fork 中文+emoji `中文 🚀`/`错误 🚀`/Logback 中文且 POM `jvmArguments` 保留，不触碰用户 profile/真实仓库。
- **启动前脚本格式兼容回归**：`test/scripts.test.js` 新增纯格式单元：纯 CRLF 无 BOM 直通、LF/混合/孤立 CR 转 CRLF、UTF-8 BOM 仅在临时副本去除、GBK 字节保留、Windows Git Bash `.sh` 的 CRLF→LF、UTF-16 BOM 与二进制 NUL 在行尾判断前拒绝、`%0`/`%~f0`/`%~nx0` 等原名依赖拒绝而 `%~dp0`/`%~pd0`/注释/普通变量不误报、`wx` 同目录副本不覆盖且不可写目录错误分别给出批处理 CRLF / Shell LF 指导。真实 Windows 进程回归把真实 `scum_toolkit_admin_ui_vben/run.bat` 的 515 字节 LF 原件原样复制到临时工程，配 no-op `pnpm.cmd` 只记录调用并写 stderr，验证 `install` 与 `-F @vben/web-ele run dev` 两条调用都到达、退出码 0、无 cmd 不识别错误输出、临时副本退出后删除、原件字节未动；同时覆盖已有 CRLF 不创建副本且保留 `%~nx0`、UTF-8 BOM+CRLF、混合换行、GBK+LF 中文输出、含空格 `& %TEMP% !Path! ^ ( )` 目录的 `%~dp0` 资源与 cwd。生命周期覆盖名称/格式拒绝（不改原脚本、未生成运行标记、无副本）、`spawnImpl` 抛错后的副本回收、失败退出回收、长驻脚本运行期间扫描仍只看到原脚本（保留副本被排除）、`restart` 时旧副本删除并创建新副本、`stop` 与 `dispose` 删除副本；Windows Git Bash CRLF `.sh` 验证 `dirname "$0"`、同目录资源与 cwd，并验证其 UTF-16 错误提示为 LF。没有运行真实 SCUM 脚本或服务，也没有执行真实 pnpm。
- **真实浏览器预览（当前）**：合成 SCUM 风格 15 服务/三语言组、19 模块 Maven 根、6 个独立脚本（`scum_toolkit_matrix/scripts` 下 `run.bat`/`run.sh`、嵌套 `deploy/deploy.sh`、`scum_toolkit_server/scripts/run.bat` 同名脚本、`tools/broken.sh` 缺 Bash、根级 `run.sh`）fixture 在 Chrome/Playwright 下验证：默认只选 Java 组、左树展开 4 条独立单行（唯一名称不截断，无路径列）与右组列表；同名 `web-ele` 才显示短上下文、tooltip 与右列表保留完整路径；点击/Enter/Space 展开收起语言组，用户折叠优先；空闲无空白日志、暗色/浅色运行详情与独立日志标签隔离、Node 打包请求与成功日志、配置编辑弹窗、窄屏服务/Maven 无横向溢出。独立脚本页验证顶栏第三标签计数（服务 15、Maven 1、脚本 6）、初次进入目录默认折叠且不自动选择、组行准确计数 `3/2/1` 与运行态小标、嵌套项目→scripts→deploy 布局、工作区根组单列根脚本、同名脚本由目录区分、Enter/Space 展开和选择、选中/运行脚本祖先自动展开及用户显式折叠优先（折叠选中项仍留右侧详情/批量完整路径，运行态标记仍在组行）、Shift 仅按展开可见 DFS 顺序且不跨越折叠的 deploy/tools/root、折叠目录/切换视图零生命周期请求；同时保留脚本行尾排除/恢复、详情解释器/默认 cwd 标签间距、只读命令显示实际文件名而非 env 占位符、中文运行日志与仅运行日志标签、运行中排除仍可停止/读日志、恢复后可启动、Shell 脚本运行/日志/停止、文件夹排除与恢复请求。深色 1440 与 430×760 窄窗（窄窗隐藏行尾快捷按钮、目录树按层级缩进、组名完整值保留 tooltip，详情可查看完整路径和排除控制）无页面/树/详情横向溢出。Maven 视图验证标题 `N 个模块`、设置三字段与保存/失败错误、根默认跳测 install 的进行中与成功日志（`Tests are skipped`/`BUILD SUCCESS`/退出码）、跳测开关持久化请求和命令实时更新。日志跟随几何场景：同宽 1440 高 620/900/1320 时服务运行日志约 149/429/849px，Maven install 日志约 133/295/539px，均随容器同向增长且锚定工作区底部；2000×900 超宽与 430×760 窄屏无外溢；真实滚轮将 Maven 模块滚到末尾（含 19 条模块）、短窗展开命令可滚、长行关闭换行后仅在日志内部横向滚动、收起/重开保持 flex 布局。日志虚拟化场景验证 2000 条保留日志、暂停/缩放/前缀淘汰后的阅读位置、跨行 ANSI、折叠重开与跟随恢复。当前共 30 张截图、60 个几何/溢出检查点、0 失败，均为合成 fixture，不冒称真实 SCUM 截图。报告同时断言根标记、宿主 scroll 容器 `scrollHeight === clientHeight`、composer 高度预留与日志底部不被遮挡。
- **UI 挂载契约**：浏览器模块 id、单次 `conversation.view` 注册、`service-deck` id、order `20`、中英文 label、未注册 `views.actions` 或 header 注入点；词典与纯函数边界。
- **npm 打包检查**：`npm pack --dry-run --json` 检查运行文件、locale、icon、README、THIRD_PARTY_NOTICES、LICENSE 打包，测试和 `.test-tmp` 不打包；最终本地 tarball 只生成到新的系统临时目录，版本保持 `0.1.3`。

### 未验证项

- 没有把插件安装到用户 DSH profile，也没有在已连接的 DSH GUI 内真实渲染“服务”页。亮/暗主题、默认组/折叠、拖拽、窄屏、当前设置/安装日志交互已在浏览器测试宿主中用真实 `client.js` 做了截图级验证，但不是运行中 DSH GUI 的端到端截图；原生 slot/标签挂载契约由客户端契约测试确认。真实 SCUM 仅只读扫描确认 15 个服务与 19 模块根，未在真实 SCUM 上执行构建、install 或启动服务。
- Gradle、Go、Rust、PHP、Ruby 的运行入口只有静态发现/命令构造的 fixture 测试；Gradle 打包明确不可用。.NET 的本地 `dotnet publish -c Release` 打包已做真实进程/产物回归，但 .NET 服务启动（`dotnet run`）未做真实端到端验证；PHP/Composer 真实运行也未测。普通 Java、npm、Maven Spring Boot 的运行已真实覆盖；Windows `java-maven` 的 `exec:java` 由独立真实 Maven/JDK fixture 通过 classworlds 验证，真实 SCUM 未运行。
- Windows 上真实 npm/pnpm 声明脚本与 `dotnet publish -c Release` 打包已回归；Maven 自动测试为假 classworlds launcher（覆盖配置 JDK、空 PATH、日志与配置失效），另有独立真实 Maven classworlds 临时 fixture 验证根 reactor install、模块 JAR/POM 落盘与 `exec:java` 运行；未在真实 DSH Desktop GUI 中安装验证。classworlds 不继承 `.mvn/jvm.config`/`MAVEN_OPTS` 等包装差异是已知限制，见上文。
- 真实 Maven 多模块 Spring Boot 测试使用本机缓存存在的完整版本；若本机缓存没有满足测试检查的版本，测试会自动跳过而不是下载。

## 开发结构

| 文件 | 作用 |
| --- | --- |
| `host.js` | Host 入口：注册 `/api/serviceDeck`、构造工作区解析器、运行/打包管理器、临时 Gradle init script、用户配置目录，并处理卸载/退出清理 |
| `lib/scanner.js` | 只读静态扫描与语言/框架发现，脚本独立发现但不混入旧服务；保留 Host 内部运行 `launch` 与 `packagePlan`，生成公开安全摘要 |
| `lib/scripts.js` | 脚本扩展名/规范化相对路径、排除规则匹配、Git Bash/系统 cmd 解释器解析、脚本公开字段与私有 launch、文件夹规则 ID |
| `lib/script-compat.js` | 启动前脚本格式检测（UTF-8 BOM/行尾、UTF-16/NUL 拒绝、批处理原名依赖检测）、同目录独占隐藏副本与生命周期清理 |
| `lib/script-store.js` | 按 workspace ID 隔离的私有脚本排除 JSON 存储（路径/文件夹规则、规范化校验、原子写入、损坏拒绝） |
| `lib/maven-settings.js` | profile 级 Maven 设置与工作区 Maven Workbench 持久化、严格路径校验、工具链解析与 Windows classworlds 启动 argv |
| `lib/package-plan.js` | Node/Maven/根 install/.NET 打包计划、输出语义、统一 Maven 工具链与 Windows npm/pnpm/Maven 受约束启动解析 |
| `lib/package-manager.js` | 工作区级打包任务管理器：计划复验、根快照/静态 POM 校验、同 scope 冲突保护、独立状态/日志与 dispose 回收 |
| `lib/parsers.js` | 轻量 XML/POM、Java main、Cargo 解析器（无第三方依赖） |
| `lib/process-manager.js` | 工作区级运行表、并行进程、日志 epoch、进程组停止、失败不假装退出；脚本 launch 模板/路径复验与清晰收尾 |
| `lib/log-store.js` | 限量日志环、stdout/stderr 分流、保留安全 ANSI SGR 并清理其余控制序列、分块行缓冲；脚本专属严格 UTF-8/GB18030 行解码与有界 pending |
| `lib/workspace.js` | Session → 关联工作区的 Host 校验（不回退） |
| `lib/java-run-config.js` | Java 运行配置字段解析、profiles/JVM/env 安全校验、参数引用与五种启动类型的 launch 拼装 |
| `lib/run-config-store.js` | 按工作区隔离的私有 JSON 配置存储：权限、校验、串行原子写入、损坏拒绝 |
| `lib/gradle-init.js` | Gradle 多主类与运行配置的临时 init script（bean 属性解码后设置 `jvmArgs`/`args`/profiles） |
| `lib/service-deck.js` | 组合扫描、运行/打包/配置视图；Java 配置副本共享打包 build key；每次动作逐次校验；保留“已移除”运行中服务 |
| `lib/api.js` | 严格请求校验（`package`/`packageClear`、`mavenSettingsSave`/`mavenPrefsSave`/`mavenInstall`、`scriptExclude`/`scriptFolderExclude`/`scriptFolderRuleRestore` 等）与 JSON Fetch handler |
| `client.js` | 原生 `conversation.view` 客户端页：紧凑工具窗、脚本视图（排除/恢复、规则、详情、实时日志）、多选勾选/快捷范围与批量生命周期面板、语言树/Maven 根视图、Maven 设置与跳过测试、根 install、独立日志、主题/窄屏/键盘、安全 ANSI 着色、Java 配置弹窗 |
| `test/*.test.js` | 单元、Host/API 集成、真实进程与颜色环境、离线 Spring Boot、打包回归、Maven 设置/根工作台、脚本排除/真实脚本运行与日志编码、浏览器预览与 npm pack 测试 |
| `test/packaging.test.js`、`test/maven-workbench.test.js` | 打包计划、真实 npm/pnpm/dotnet、Maven 设置/根图/install 安全、假 classworlds、共享/隔离/清理生命周期测试 |
| `test/preview/`、`test/ui-browser.test.js` | Chrome/Playwright 真实 React 浏览器预览、合成 SCUM 风格 fixture、当前主界面/打包/日志/窄屏/配置截图与回归 |

## License

MIT
