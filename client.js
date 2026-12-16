/* global window, document, fetch, AbortController */
// DSH loads this prebuilt browser entry from the package's ./client export.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-service-deck',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useId, useMemo, useRef, useState } = React
    const NS = 'serviceDeck'
    const VIEW_ID = 'service-deck'
    const VIEW_ORDER = 20
    const API_PATH = 'api/serviceDeck'
    const WIDTH_KEY = 'dsh-plugin-service-deck.left-width'
    const MIN_WIDTH = 190
    const MAX_WIDTH = 560
    const DEFAULT_WIDTH = 292
    const DEFAULT_LIMIT = { entries: 2000, bytes: 256 * 1024, lineBytes: 32 * 1024 }
    const DEFAULT_LOG_META = { epoch: 0, cursor: 0, dropped: 0, retained: 0, bytes: 0, limit: DEFAULT_LIMIT }
    const ACTIVE_STATES = new Set(['starting', 'running', 'stopping'])
    const EMPTY_LOGS = []
    const STREAM_LABEL_KEYS = { stdout: 'log.stdout', stderr: 'log.stderr', system: 'log.system' }
    const STREAM_SHORT = { stdout: 'OUT', stderr: 'ERR', system: 'SYS' }

    const zh = {
      viewLabel: '服务',
      heading: '服务',
      subtitle: '当前会话工作区',
      refresh: '刷新',
      scanning: '扫描中…',
      loading: '正在扫描工作区…',
      empty: '此工作区没有发现可静态识别的服务。',
      emptyHint: '支持 Spring Boot（Maven / Gradle）、Java、Node.js、Python、Go、Rust、.NET、PHP、Ruby。只读取标记文件，不安装依赖，也不自动执行。',
      summary: '{count} 个服务 · {running} 个运行中',
      skipped: '已跳过 {count} 个库或聚合项目',
      truncated: '扫描达到安全上限，结果可能不完整。',
      symlinksSkipped: '已跳过 {count} 个符号链接。',
      parseWarnings: '{count} 个标记文件无法解析。',
      retry: '重试',
      treeLabel: '服务树',
      emptyTree: '没有服务',
      status: '状态',
      statusIdle: '未运行',
      statusStarting: '启动中',
      statusCompiling: '编译中',
      statusRunning: '运行中',
      statusStopping: '停止中',
      statusExited: '已退出',
      statusStopped: '已停止',
      statusExitedCode: '已退出 ({code})',
      noSelection: '选择一个服务',
      noSelectionHint: '运行、停止或查看独立日志。',
      command: '启动命令',
      commandHint: '由 Host 从当前工作区静态发现；浏览器只提交服务 ID。',
      pathLabel: '相对路径',
      removedBadge: '已移除',
      removedNotice: '此服务已不在当前扫描结果中，但仍有进程在运行。仅可停止或清空日志，不能再次启动或重启。',
      run: '运行',
      stop: '停止',
      restart: '重启',
      startingAction: '启动中…',
      stoppingAction: '停止中…',
      restartingAction: '重启中…',
      missingTools: '缺少工具：{tools}',
      hints: '启动说明',
      hintParentWrapper: '使用父级 Maven wrapper',
      hintMavenExec: '普通 Java 通过 Maven exec 插件运行',
      hintGradleOverride: '用临时 Gradle init script 固定所选主类',
      hintSystemGradle: '未找到 wrapper，使用 PATH 中的 gradle',
      hintPlainJava: '先编译到临时目录，再运行所选主类',
      hintWindowsShim: 'Windows 下仅直接执行 .exe；npm/pnpm/yarn 的 .cmd 包装器暂不支持',
      hintWindowsWrapper: 'Windows 下未使用 .bat/.cmd wrapper；需要 PATH 中可直接执行的工具',
      logTitle: '实时日志',
      follow: '跟随',
      resumeFollow: '继续跟随',
      pauseFollow: '暂停跟随',
      wrap: '换行',
      clear: '清空',
      logEmpty: '暂无日志。启动服务后，stdout 和 stderr 会实时显示在这里。',
      logRetained: '保留 {kept} / {max} 条',
      logDropped: '已丢弃 {count} 条旧日志',
      logLimit: '仅存于主机内存，最多 {entries} 条或 {kb} KB。',
      logStdout: '标准输出',
      logStderr: '标准错误',
      logSystem: '系统消息',
      pid: 'PID {pid}',
      phaseCompile: '正在编译 Java 源码…',
      resizeLabel: '调整服务列表宽度',
      hideGroup: '折叠 {group}',
      showGroup: '展开 {group}',
      errorFallback: '操作失败。',
      configCopy: '复制配置',
      configEdit: '编辑配置',
      configCopyShort: '复制',
      configEditShort: '编辑',
      configDelete: '删除配置',
      configReset: '重置为扫描默认',
      configCopyTitle: '复制运行配置',
      configEditTitle: '编辑运行配置',
      configSource: '来源：{name}',
      configName: '名称',
      configNamePlaceholder: '例如：本地调试',
      configMainClass: '主类（只读）',
      configModule: '模块（只读）',
      configProfiles: 'Spring Active Profiles',
      configProfilesHint: '逗号分隔多个 profile，如 dev,local；仅 Spring Boot 支持。',
      configJvmOptions: 'JVM 选项',
      configJvmHint: '每行一个参数；含空格/中文的值用双引号，如 -Dapp.greeting="你好 世界"。不经过 shell；Maven 下同时含单双引号的参数无法传递。',
      configProgramArgs: '程序参数',
      configProgramHint: '每行一个参数，如 --server.port=8081；含空格的值用双引号。不经过 shell。',
      configEnv: '环境变量',
      configEnvHint: '本机明文保存，不写入项目。插件不主动回显变量值，应用自身可能输出。不可覆盖 PATH、JAVA_HOME、MAVEN_OPTS、DSH_*。',
      configEnvKey: '键',
      configEnvValue: '值',
      configEnvKeyPlaceholder: 'APP_MODE',
      configEnvValuePlaceholder: 'local',
      configEnvShow: '显示',
      configEnvHide: '隐藏',
      configAddEnv: '添加变量',
      configRemoveEnv: '删除变量',
      configSavedLocally: '保存在本机用户数据目录，不写入业务仓库。',
      configCopyNote: '预填自「{name}」，保存后成为独立配置。',
      configEditNote: '仅修改当前配置，不改变扫描到的主类、模块或启动目标。',
      configUnsupportedOption: '当前启动类型不支持该选项。',
      configNoteProfilesSpringBootOnly: '仅 Spring Boot 配置支持 Spring Active Profiles。',
      configNoteJvmMavenExecUnsupported: 'Maven exec:java 运行在 Maven 自己的 JVM 中，不能单独设置目标 JVM 选项。',
      configSave: '保存配置',
      configSaving: '保存中…',
      configCancel: '取消',
      configClose: '关闭',
      configLoading: '正在读取当前配置…',
      configInvalid: '本地配置未通过校验，请编辑修正或重置。',
      configSourceMissing: '来源 Java 启动项已不在扫描结果中。本地配置与旧进程会保留；不能启动或重启，可停止、编辑或删除。',
      configNextStartNote: '当前进程不会受保存影响；下次启动或重启时生效。',
      configActiveDelete: '运行中或启动中不能删除，请先停止。',
      configDeleteConfirmTitle: '删除运行配置？',
      configDeleteConfirmBody: '将删除本地保存的「{name}」。此操作不可撤销。',
      configDeleteConfirm: '确认删除',
      configResetConfirmTitle: '重置为扫描默认？',
      configResetConfirmBody: '将清除「{name}」的名称和所有参数覆盖，恢复扫描默认配置。',
      configResetConfirm: '确认重置',
      configDeleting: '删除中…',
      configResetting: '重置中…',
      configKindDefault: '默认',
      configKindClone: '副本',
      configCustomized: '已自定义',
      configNoEnv: '没有环境变量',
      'error.NETWORK': '无法连接 Host，请检查 DSH 是否仍在运行。',
      'error.SESSION_NOT_LIVE': '当前会话未在 Host 中保持打开，请重新打开后再使用服务。',
      'error.WORKSPACE_NOT_ASSOCIATED': '当前会话没有关联已注册的工作区。',
      'error.WORKSPACE_AMBIGUOUS': '当前会话关联了多个工作区，无法安全选择。',
      'error.WORKSPACE_UNAVAILABLE': '当前会话关联的工作区不可用。',
      'error.WORKSPACE_REMOTE_UNSUPPORTED': '服务只在本地工作区运行；当前会话使用了其他执行主机。',
      'error.WORKSPACE_MISMATCH': '当前会话的工作目录不在其关联工作区内。',
      'error.SERVICE_NOT_FOUND': '该服务已不在工作区中，请刷新列表。',
      'error.SERVICE_ALREADY_RUNNING': '该服务已经在运行。',
      'error.SERVICE_STOP_UNCONFIRMED': '未能确认旧进程树已退出，因此没有重启。',
      'error.LAUNCH_PATH_REJECTED': '服务的启动路径不再位于当前工作区内，已拒绝启动。',
      'error.WINDOWS_SCRIPT_UNSUPPORTED': 'Windows 下暂不支持 .cmd/.bat/.ps1 启动器；当前仅支持可直接执行的 .exe。',
      'error.PLUGIN_DISPOSED': '服务插件正在卸载。',
      'error.UNSUPPORTED_MEDIA_TYPE': '请求格式不受支持。',
      'error.REQUEST_TOO_LARGE': '请求过大。',
      'error.VALIDATION_ERROR': '请求无效。',
      'error.CONFIG_INVALID': 'Java 运行配置无效。',
      'error.CONFIG_NOT_FOUND': '运行配置已不存在，请刷新列表。',
      'error.CONFIG_UNSUPPORTED': '只有 Java / Spring Boot 服务支持运行配置。',
      'error.CONFIG_SOURCE_UNAVAILABLE': '来源 Java 启动项或模块已不存在，不能启动、复制或重启。',
      'error.CONFIG_STORED_INVALID': '本地保存的配置未通过校验，请编辑修正或重置后重试。',
      'error.CONFIG_DEFAULT_IMMUTABLE': '扫描默认项不能删除，可编辑或重置。',
      'error.CONFIG_ACTIVE': '运行中或启动中的配置不能删除，请先停止。',
      'error.CONFIG_NAME_INVALID': '配置名称不能为空，最多 80 个字符。',
      'error.CONFIG_NAME_DUPLICATE': '同一主类下已存在同名配置，请修改名称。',
      'error.CONFIG_PROFILE_INVALID': 'Spring Profile 无效：请用逗号分隔，仅用字母、数字、点、下划线和连字符。',
      'error.CONFIG_ARG_INVALID': 'JVM 选项或程序参数格式无效，请检查引号和长度。',
      'error.CONFIG_JVM_OPTION_UNSUPPORTED': '该 JVM 选项不在安全允许范围内（禁止 agent、classpath/module path、OnError 等）。',
      'error.CONFIG_OPTION_UNSUPPORTED': '当前 Java 启动类型不支持该选项。',
      'error.CONFIG_ARG_QUOTE_UNSUPPORTED': 'Maven 参数同时包含单引号和双引号，无法无损传递，请改写后再保存。',
      'error.CONFIG_ENV_INVALID': '环境变量格式无效；请填写合法键名和值。',
      'error.CONFIG_ENV_RESERVED': '不能覆盖执行器环境变量（PATH、JAVA_HOME、MAVEN_OPTS、DSH_* 等）。',
      'error.CONFIG_ENV_DUPLICATE': '环境变量名重复。',
      'error.CONFIG_STORE_CORRUPT': '本地 Java 配置存储文件损坏，未加载任何配置。',
    }

    const en = {
      viewLabel: 'Services',
      heading: 'Services',
      subtitle: 'Current Session workspace',
      refresh: 'Refresh',
      scanning: 'Scanning…',
      loading: 'Scanning the workspace…',
      empty: 'No statically discoverable services were found in this workspace.',
      emptyHint: 'Supports Spring Boot (Maven / Gradle), Java, Node.js, Python, Go, Rust, .NET, PHP, and Ruby. Only marker files are read; dependencies are not installed and nothing is executed automatically.',
      summary: '{count} services · {running} active',
      skipped: 'Skipped {count} library or aggregator projects',
      truncated: 'The scan reached a safety limit; results may be incomplete.',
      symlinksSkipped: 'Skipped {count} symbolic links.',
      parseWarnings: '{count} marker files could not be parsed.',
      retry: 'Retry',
      treeLabel: 'Services tree',
      emptyTree: 'No services',
      status: 'Status',
      statusIdle: 'Not running',
      statusStarting: 'Starting',
      statusCompiling: 'Compiling',
      statusRunning: 'Running',
      statusStopping: 'Stopping',
      statusExited: 'Exited',
      statusStopped: 'Stopped',
      statusExitedCode: 'Exited ({code})',
      noSelection: 'Choose a service',
      noSelectionHint: 'Run it, stop it, or read its own log.',
      command: 'Launch command',
      commandHint: 'Discovered by the Host from this workspace. The browser submits only the service id.',
      pathLabel: 'Relative path',
      removedBadge: 'Removed',
      removedNotice: 'This service is no longer in the current scan, but a process is still active. Only Stop and Clear are available; it cannot be started or restarted.',
      run: 'Run',
      stop: 'Stop',
      restart: 'Restart',
      startingAction: 'Starting…',
      stoppingAction: 'Stopping…',
      restartingAction: 'Restarting…',
      missingTools: 'Missing tools: {tools}',
      hints: 'Launch notes',
      hintParentWrapper: 'Uses the parent Maven wrapper',
      hintMavenExec: 'Plain Java runs through the Maven exec plugin',
      hintGradleOverride: 'Uses a temporary Gradle init script to select the main class',
      hintSystemGradle: 'No wrapper found; uses gradle from PATH',
      hintPlainJava: 'Compiles into a temporary directory, then runs the selected main class',
      hintWindowsShim: 'Windows supports direct .exe execution only; npm/pnpm/yarn .cmd shims are not supported',
      hintWindowsWrapper: 'Windows does not use .bat/.cmd wrappers here; the tool must be directly executable on PATH',
      logTitle: 'Live log',
      follow: 'Follow',
      resumeFollow: 'Resume follow',
      pauseFollow: 'Pause follow',
      wrap: 'Wrap',
      clear: 'Clear',
      logEmpty: 'No log yet. Start the service to stream stdout and stderr here.',
      logRetained: '{kept} / {max} retained',
      logDropped: '{count} older lines dropped',
      logLimit: 'In host memory only, up to {entries} lines or {kb} KB.',
      logStdout: 'stdout',
      logStderr: 'stderr',
      logSystem: 'system',
      pid: 'PID {pid}',
      phaseCompile: 'Compiling Java sources…',
      resizeLabel: 'Resize the services list',
      hideGroup: 'Collapse {group}',
      showGroup: 'Expand {group}',
      errorFallback: 'The operation failed.',
      configCopy: 'Copy configuration',
      configEdit: 'Edit configuration',
      configCopyShort: 'Copy',
      configEditShort: 'Edit',
      configDelete: 'Delete configuration',
      configReset: 'Reset to scanned defaults',
      configCopyTitle: 'Copy run configuration',
      configEditTitle: 'Edit run configuration',
      configSource: 'Source: {name}',
      configName: 'Name',
      configNamePlaceholder: 'For example: Local debug',
      configMainClass: 'Main class (read-only)',
      configModule: 'Module (read-only)',
      configProfiles: 'Spring Active Profiles',
      configProfilesHint: 'Comma-separated profiles, for example dev,local. Spring Boot only.',
      configJvmOptions: 'JVM options',
      configJvmHint: 'One option per line; quote values with spaces/CJK, for example -Dapp.greeting="hello world". No shell. Maven arguments containing both quote characters cannot be passed.',
      configProgramArgs: 'Program arguments',
      configProgramHint: 'One argument per line, for example --server.port=8081; quote values with spaces. No shell.',
      configEnv: 'Environment variables',
      configEnvHint: 'Saved in plaintext on this machine, not in the project. The plugin does not echo values, but the app itself may print them. PATH, JAVA_HOME, MAVEN_OPTS, and DSH_* cannot be overridden.',
      configEnvKey: 'Key',
      configEnvValue: 'Value',
      configEnvKeyPlaceholder: 'APP_MODE',
      configEnvValuePlaceholder: 'local',
      configEnvShow: 'Show',
      configEnvHide: 'Hide',
      configAddEnv: 'Add variable',
      configRemoveEnv: 'Remove variable',
      configSavedLocally: 'Saved in the local user data directory, never in the business repository.',
      configCopyNote: 'Prefilled from “{name}”. Save it as an independent configuration.',
      configEditNote: 'Only this configuration changes; the scanned target stays unchanged.',
      configUnsupportedOption: 'This launch type does not support that option.',
      configNoteProfilesSpringBootOnly: 'Only Spring Boot configurations support Spring Active Profiles.',
      configNoteJvmMavenExecUnsupported: 'Maven exec:java runs in Maven\'s own JVM, so target JVM options cannot be set separately.',
      configSave: 'Save configuration',
      configSaving: 'Saving…',
      configCancel: 'Cancel',
      configClose: 'Close',
      configLoading: 'Loading the current configuration…',
      configInvalid: 'The saved local configuration failed validation. Edit or reset it.',
      configSourceMissing: 'The source Java entry is no longer in the scan. The local configuration and any old process are retained; start and restart are disabled, but stop, edit, and delete remain available.',
      configNextStartNote: 'The current process is unaffected by this save; changes take effect on the next start or restart.',
      configActiveDelete: 'A running or starting configuration cannot be deleted. Stop it first.',
      configDeleteConfirmTitle: 'Delete run configuration?',
      configDeleteConfirmBody: 'This deletes the locally saved “{name}”. The action cannot be undone.',
      configDeleteConfirm: 'Delete',
      configResetConfirmTitle: 'Reset to scanned defaults?',
      configResetConfirmBody: 'This clears the name and all option overrides for “{name}” and restores the scanned defaults.',
      configResetConfirm: 'Reset',
      configDeleting: 'Deleting…',
      configResetting: 'Resetting…',
      configKindDefault: 'Default',
      configKindClone: 'Copy',
      configCustomized: 'Customized',
      configNoEnv: 'No environment variables',
      'error.NETWORK': 'Cannot reach the Host. Check that DSH is still running.',
      'error.SESSION_NOT_LIVE': 'This Session is not live on the Host. Open it again before using Services.',
      'error.WORKSPACE_NOT_ASSOCIATED': 'This Session has no registered workspace.',
      'error.WORKSPACE_AMBIGUOUS': 'This Session has more than one associated workspace.',
      'error.WORKSPACE_UNAVAILABLE': 'The workspace associated with this Session is unavailable.',
      'error.WORKSPACE_REMOTE_UNSUPPORTED': 'Services run in the local workspace only; this Session uses another execution host.',
      'error.WORKSPACE_MISMATCH': 'The Session working directory is outside its associated workspace.',
      'error.SERVICE_NOT_FOUND': 'That service is no longer in the workspace. Refresh the list.',
      'error.SERVICE_ALREADY_RUNNING': 'That service is already running.',
      'error.SERVICE_STOP_UNCONFIRMED': 'The previous process tree could not be confirmed gone, so it was not restarted.',
      'error.LAUNCH_PATH_REJECTED': 'A launch path is no longer inside this workspace, so it was rejected.',
      'error.WINDOWS_SCRIPT_UNSUPPORTED': 'Windows currently accepts directly executable .exe commands only, not .cmd/.bat/.ps1 launchers.',
      'error.PLUGIN_DISPOSED': 'The Services plugin is being unloaded.',
      'error.UNSUPPORTED_MEDIA_TYPE': 'Unsupported request format.',
      'error.REQUEST_TOO_LARGE': 'The request is too large.',
      'error.VALIDATION_ERROR': 'The request is invalid.',
      'error.CONFIG_INVALID': 'The Java run configuration is invalid.',
      'error.CONFIG_NOT_FOUND': 'The run configuration no longer exists. Refresh the list.',
      'error.CONFIG_UNSUPPORTED': 'Only Java and Spring Boot services support Java run configurations.',
      'error.CONFIG_SOURCE_UNAVAILABLE': 'The Java source or module is gone. This saved configuration cannot be started, copied, or restarted.',
      'error.CONFIG_STORED_INVALID': 'The saved local configuration failed validation. Edit or reset it before starting again.',
      'error.CONFIG_DEFAULT_IMMUTABLE': 'A scanned default configuration cannot be deleted. Edit or reset it instead.',
      'error.CONFIG_ACTIVE': 'A running or starting configuration cannot be deleted. Stop it first.',
      'error.CONFIG_NAME_INVALID': 'The configuration name must not be empty and may contain at most 80 characters.',
      'error.CONFIG_NAME_DUPLICATE': 'A configuration with this name already exists for the same main class. Choose another name.',
      'error.CONFIG_PROFILE_INVALID': 'Invalid Spring Profile: use comma-separated letters, digits, dots, underscores, and hyphens.',
      'error.CONFIG_ARG_INVALID': 'JVM options or program arguments are malformed. Check quotes and lengths.',
      'error.CONFIG_JVM_OPTION_UNSUPPORTED': 'That JVM option is not in the safe allow list (agents, classpath/module path, OnError, and similar options are rejected).',
      'error.CONFIG_OPTION_UNSUPPORTED': 'This Java launch type does not support that option.',
      'error.CONFIG_ARG_QUOTE_UNSUPPORTED': 'A Maven argument containing both quote characters cannot be passed losslessly. Rewrite it before saving.',
      'error.CONFIG_ENV_INVALID': 'The environment-variable format is invalid; use a valid key and value.',
      'error.CONFIG_ENV_RESERVED': 'Executor variables such as PATH, JAVA_HOME, MAVEN_OPTS, and DSH_* cannot be overridden.',
      'error.CONFIG_ENV_DUPLICATE': 'An environment-variable key is duplicated.',
      'error.CONFIG_STORE_CORRUPT': 'The local Java configuration store is corrupt and was not loaded.',
    }

    const hintKeys = {
      'parent-wrapper': 'hintParentWrapper',
      'maven-exec': 'hintMavenExec',
      'gradle-main-class-override': 'hintGradleOverride',
      'system-gradle': 'hintSystemGradle',
      'plain-java-compile': 'hintPlainJava',
      'windows-shim-unsupported': 'hintWindowsShim',
      'windows-wrapper-unsupported': 'hintWindowsWrapper',
    }

    const CSS = `
.sd-root { --sd-text: var(--dsw-alias-label-primary, CanvasText); --sd-muted: var(--dsw-alias-label-secondary, GrayText); --sd-canvas: var(--dsw-alias-bg-base, Canvas); --sd-surface: var(--dsw-alias-bg-layer-1, color-mix(in srgb, Canvas 94%, CanvasText)); --sd-surface-2: var(--dsw-alias-bg-layer-2, color-mix(in srgb, Canvas 88%, CanvasText)); --sd-border: var(--dsw-alias-border-l1, color-mix(in srgb, CanvasText 22%, Canvas)); --sd-border-strong: var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 34%, Canvas)); --sd-brand: var(--dsw-alias-brand-primary, AccentColor); --sd-error: var(--dsw-alias-state-error-primary, #e5484d); --sd-success: var(--dsw-alias-state-success-primary, #2e9d57); --sd-warn: var(--dsw-alias-state-warn-primary, #c18400); --sd-ansi-black: color-mix(in srgb, var(--sd-muted) 72%, var(--sd-canvas)); --sd-ansi-red: var(--sd-error); --sd-ansi-green: var(--sd-success); --sd-ansi-yellow: var(--sd-warn); --sd-ansi-blue: var(--sd-brand); --sd-ansi-magenta: color-mix(in srgb, var(--sd-brand) 55%, var(--sd-error)); --sd-ansi-cyan: color-mix(in srgb, var(--sd-brand) 55%, var(--sd-success)); --sd-ansi-white: var(--sd-text); --sd-ansi-bright-black: var(--sd-muted); --sd-ansi-bright-red: color-mix(in srgb, var(--sd-ansi-red) 72%, var(--sd-text)); --sd-ansi-bright-green: color-mix(in srgb, var(--sd-ansi-green) 72%, var(--sd-text)); --sd-ansi-bright-yellow: color-mix(in srgb, var(--sd-ansi-yellow) 72%, var(--sd-text)); --sd-ansi-bright-blue: color-mix(in srgb, var(--sd-ansi-blue) 72%, var(--sd-text)); --sd-ansi-bright-magenta: color-mix(in srgb, var(--sd-ansi-magenta) 72%, var(--sd-text)); --sd-ansi-bright-cyan: color-mix(in srgb, var(--sd-ansi-cyan) 72%, var(--sd-text)); --sd-ansi-bright-white: var(--sd-text); container-type: inline-size; container-name: sd-root; height: 100%; width: 100%; min-height: 0; box-sizing: border-box; overflow: hidden; padding-bottom: calc(var(--dsh-composer-height, 152px) + 8px); color: var(--sd-text); background: var(--sd-canvas); font-size: 13px; line-height: 1.45; }
.sd-root { position: relative; }
.sd-root * { box-sizing: border-box; }
.sd-shell { display: grid; grid-template-columns: minmax(180px, var(--sd-left-width, 292px)) 7px minmax(0, 1fr); height: 100%; min-height: 0; color: var(--sd-text); }
.sd-sidebar { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 10px 2px 0 10px; }
.sd-side-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 3px 0 4px; }
.sd-side-title { min-width: 0; }
.sd-heading { margin: 0; font-size: 16px; line-height: 1.25; font-weight: 650; letter-spacing: 0.01em; }
.sd-subtitle { margin: 2px 0 0; color: var(--sd-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-icon-button { appearance: none; border: 0; background: transparent; color: var(--sd-muted); width: 30px; height: 30px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; cursor: pointer; }
.sd-icon-button:hover:not(:disabled) { color: var(--sd-text); background: var(--sd-surface-2); }
.sd-icon-button:disabled { opacity: 0.55; cursor: default; }
.sd-root button:focus-visible, .sd-root [tabindex]:focus-visible { outline: 2px solid var(--sd-brand); outline-offset: 2px; }
.sd-workspace { margin: 8px 3px 0 4px; padding-bottom: 8px; border-bottom: 1px solid var(--sd-border); color: var(--sd-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-summary { padding: 8px 4px 4px; font-size: 11.5px; color: var(--sd-muted); }
.sd-scan-notes { margin: 0 4px 6px; padding: 0; list-style: none; color: var(--sd-muted); font-size: 10.5px; line-height: 1.45; }
.sd-scan-notes li { margin: 1px 0; }
.sd-tree { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 1px 12px 0; }
.sd-group { margin-top: 6px; }
.sd-group-head { appearance: none; border: 0; background: transparent; color: var(--sd-muted); width: 100%; display: flex; align-items: center; gap: 5px; text-align: left; padding: 5px 4px 4px 2px; border-radius: 6px; cursor: pointer; font: inherit; font-size: 11px; font-weight: 600; }
.sd-group-head:hover { background: var(--sd-surface-2); color: var(--sd-text); }
.sd-group-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-group-count { flex: none; font-weight: 500; opacity: 0.7; }
.sd-group-items { display: flex; flex-direction: column; gap: 2px; }
.sd-service { appearance: none; width: 100%; display: block; text-align: left; border: 1px solid transparent; border-radius: 8px; background: transparent; color: inherit; padding: 7px 8px 7px 9px; cursor: pointer; font: inherit; }
.sd-service:hover { background: var(--sd-surface-2); }
.sd-service.sd-service-selected { background: color-mix(in srgb, var(--sd-brand) 12%, transparent); border-color: color-mix(in srgb, var(--sd-brand) 34%, transparent); }
.sd-service-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; }
.sd-service-path { margin-top: 1px; color: var(--sd-muted); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-service-state { margin-top: 4px; }
.sd-status { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; white-space: nowrap; color: var(--sd-muted); }
.sd-status-success { color: var(--sd-success); }
.sd-status-warn { color: var(--sd-warn); }
.sd-status-error { color: var(--sd-error); }
.sd-status-idle { color: var(--sd-muted); }
.sd-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex: none; background: currentColor; }
.sd-resizer { width: 7px; cursor: col-resize; touch-action: none; position: relative; outline-offset: -3px; }
.sd-resizer::before { content: ''; position: absolute; top: 10px; bottom: 10px; left: 3px; width: 1px; background: var(--sd-border); }
.sd-resizer:hover::before, .sd-resizer:focus-visible::before, .sd-resizing .sd-resizer::before { width: 2px; left: 2px; background: var(--sd-brand); }
.sd-resizing .sd-sidebar, .sd-resizing .sd-detail { user-select: none; }
.sd-detail { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 10px 12px 12px 5px; overflow: hidden; }
.sd-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.sd-detail-title-wrap { min-width: 0; flex: 1 1 180px; }
.sd-detail-kicker { display: flex; align-items: center; gap: 7px; min-width: 0; flex-wrap: wrap; }
.sd-tech-badge { display: inline-flex; align-items: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 999px; padding: 1px 7px; font-size: 10px; font-weight: 650; color: var(--sd-brand); background: color-mix(in srgb, var(--sd-brand) 11%, transparent); }
.sd-removed-badge { display: inline-flex; align-items: center; border: 1px solid color-mix(in srgb, var(--sd-warn) 40%, transparent); border-radius: 999px; padding: 0 7px; font-size: 10px; font-weight: 650; color: var(--sd-warn); }
.sd-detail-name { margin: 0; min-width: 0; font-size: 15px; line-height: 1.35; font-weight: 650; overflow-wrap: anywhere; }
.sd-detail-path { margin-top: 2px; color: var(--sd-muted); font-size: 11px; overflow-wrap: anywhere; }
.sd-actions { display: flex; align-items: center; gap: 5px; flex: 0 1 auto; flex-wrap: wrap; }
.sd-btn { appearance: none; font: inherit; font-size: 11.5px; font-weight: 550; min-height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; line-height: 1; border: 1px solid var(--sd-border-strong); background: var(--sd-surface); color: var(--sd-text); border-radius: 7px; cursor: pointer; }
.sd-btn:hover:not(:disabled) { background: var(--sd-surface-2); border-color: var(--sd-border-strong); }
.sd-btn:disabled { opacity: 0.45; cursor: default; }
.sd-btn-primary { border-color: var(--sd-brand); background: var(--sd-brand); color: var(--sd-canvas); }
.sd-btn-primary:hover:not(:disabled) { background: var(--sd-brand); border-color: var(--sd-brand); filter: brightness(1.05); }
.sd-btn-quiet { border-color: transparent; background: transparent; color: var(--sd-muted); }
.sd-btn-quiet:hover:not(:disabled) { color: var(--sd-text); background: var(--sd-surface-2); }
.sd-toggle { appearance: none; display: inline-flex; align-items: center; gap: 5px; min-height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--sd-muted); font: inherit; font-size: 11px; cursor: pointer; }
.sd-toggle:hover { background: var(--sd-surface-2); color: var(--sd-text); }
.sd-toggle.is-on { background: color-mix(in srgb, var(--sd-brand) 12%, transparent); color: var(--sd-brand); }
.sd-follow-mark { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.45; }
.sd-toggle.is-on .sd-follow-mark { opacity: 1; }
.sd-command { margin: 9px 0 0; padding: 8px 10px; border: 1px solid var(--sd-border); border-radius: 9px; background: var(--sd-surface); overflow: hidden; flex: none; }
.sd-command-label { margin: 0 0 4px; color: var(--sd-muted); font-size: 10.5px; font-weight: 600; }
.sd-command code { display: block; max-height: 86px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; color: var(--sd-text); }
.sd-command-hint { margin: 5px 0 0; color: var(--sd-muted); font-size: 10.5px; }
.sd-hint-list { display: flex; flex-wrap: wrap; gap: 4px 6px; margin: 6px 0 0; padding: 0; list-style: none; }
.sd-hint-list li { border: 1px solid var(--sd-border); border-radius: 6px; padding: 2px 6px; color: var(--sd-muted); font-size: 10.5px; line-height: 1.4; }
.sd-alert { margin: 8px 0 0; padding: 7px 9px; border: 1px solid color-mix(in srgb, var(--sd-error) 40%, transparent); border-radius: 8px; color: var(--sd-error); background: color-mix(in srgb, var(--sd-error) 8%, transparent); font-size: 11.5px; overflow-wrap: anywhere; }
.sd-alert-warn { border-color: color-mix(in srgb, var(--sd-warn) 42%, transparent); color: var(--sd-warn); background: color-mix(in srgb, var(--sd-warn) 8%, transparent); }
.sd-state-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 7px; min-height: 20px; padding: 0 1px; font-size: 11px; color: var(--sd-muted); }
.sd-state-line .sd-status { font-size: 11px; }
.sd-inline-note { font-size: 10.5px; color: var(--sd-muted); }
.sd-log-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 0 1px 5px; flex: none; }
.sd-log-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 7px; min-width: 0; }
.sd-log-title strong { font-size: 12px; font-weight: 620; }
.sd-log-stats { color: var(--sd-muted); font-size: 10.5px; }
.sd-log-controls { display: flex; align-items: center; gap: 3px; margin-left: auto; }
.sd-log-viewport { flex: 1 1 190px; min-height: 130px; overflow: auto; border: 1px solid var(--sd-border); border-radius: 9px; background: var(--sd-surface); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.55; tab-size: 2; }
.sd-log-line { display: grid; grid-template-columns: 31px minmax(0, 1fr); column-gap: 8px; padding: 1px 9px; align-items: start; }
.sd-log-line:first-child { padding-top: 7px; }
.sd-log-line:last-child { padding-bottom: 7px; }
.sd-log-stream { color: var(--sd-muted); opacity: 0.72; user-select: none; font-size: 9.5px; letter-spacing: 0.02em; padding-top: 2px; }
.sd-log-text { color: var(--sd-text); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.sd-log-stderr .sd-log-stream, .sd-log-stderr .sd-log-text { color: var(--sd-error); }
.sd-log-system .sd-log-stream, .sd-log-system .sd-log-text { color: var(--sd-muted); }
.sd-log-empty { display: flex; align-items: center; justify-content: center; min-height: 130px; padding: 18px; color: var(--sd-muted); font-family: inherit; font-size: 11.5px; text-align: center; }
.sd-log-foot { margin-top: 5px; color: var(--sd-muted); font-size: 10px; padding: 0 1px; flex: none; }
.sd-none { flex: 1 1 auto; min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 22px; text-align: center; color: var(--sd-muted); }
.sd-none strong { color: var(--sd-text); font-size: 14px; font-weight: 600; margin-bottom: 4px; }
.sd-side-message { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px 16px; text-align: center; color: var(--sd-muted); font-size: 11.5px; line-height: 1.65; }
.sd-side-message strong { color: var(--sd-text); font-size: 13px; margin-bottom: 5px; }
.sd-side-message p { margin: 0 0 8px; max-width: 250px; }
.sd-inline-error { margin: 6px 3px 0; padding: 6px 8px; border-radius: 7px; color: var(--sd-error); background: color-mix(in srgb, var(--sd-error) 9%, transparent); font-size: 11px; overflow-wrap: anywhere; }
.sd-spinner { width: 15px; height: 15px; border: 2px solid var(--sd-border-strong); border-top-color: var(--sd-brand); border-radius: 50%; animation: sd-rotate 0.9s linear infinite; margin-bottom: 8px; }
.sd-spin { animation: sd-rotate 0.9s linear infinite; }
.sd-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes sd-rotate { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sd-spinner, .sd-spin { animation: none; } }
@media (max-width: 640px) { .sd-shell { grid-template-columns: minmax(148px, 42%) 0 minmax(0, 1fr); } .sd-resizer { display: none; } .sd-sidebar { padding-left: 7px; } .sd-detail { padding-right: 8px; padding-left: 6px; } .sd-actions { width: 100%; } }
/* 0.1.2: fill the host's visible band, keep the sidebar and console as the only scrollers. */
.sd-shell { height: 100%; min-height: 0; overflow: hidden; }
.sd-shell { grid-template-columns: minmax(180px, min(var(--sd-left-width, 292px), calc(100% - 280px))) 7px minmax(0, 1fr); }
.sd-sidebar { padding: 6px 2px 4px 8px; }
.sd-side-head { gap: 5px; padding: 0 2px 0 4px; }
.sd-heading { font-size: 14px; line-height: 1.25; }
.sd-workspace { margin: 5px 3px 0 4px; padding-bottom: 5px; font-size: 10.5px; line-height: 1.3; }
.sd-summary { padding: 5px 4px 3px; font-size: 10.5px; line-height: 1.35; }
.sd-scan-notes { margin: 0 4px 3px; font-size: 9.5px; line-height: 1.35; }
.sd-tree { flex: 1 1 0; padding: 0 1px 8px 0; overscroll-behavior: contain; scrollbar-gutter: stable; }
.sd-group { margin-top: 3px; }
.sd-group-head { padding: 3px 4px 3px 2px; gap: 4px; font-size: 10.5px; line-height: 1.35; }
.sd-group-items { gap: 1px; }
.sd-service { display: grid; grid-template-columns: 8px minmax(0, 1fr); grid-template-areas: "dot name" ". path"; column-gap: 6px; row-gap: 0; align-items: start; border-radius: 6px; padding: 4px 7px 5px; line-height: 1.3; }
.sd-service-dot { grid-area: dot; display: block; width: 6px; height: 6px; margin-top: 5px; border-radius: 50%; background: var(--sd-muted); flex: none; }
.sd-service-dot-success { background: var(--sd-success); }
.sd-service-dot-warn { background: var(--sd-warn); }
.sd-service-dot-error { background: var(--sd-error); }
.sd-service-dot-idle { background: var(--sd-muted); }
.sd-service-name { grid-area: name; font-size: 11.5px; font-weight: 560; }
.sd-service-path { grid-area: path; margin-top: 1px; font-size: 9.5px; line-height: 1.25; }
.sd-detail { padding: 8px 10px 0 6px; }
.sd-detail-head { gap: 7px 10px; }
.sd-detail-title-wrap { flex: 1 1 160px; }
.sd-detail-kicker { gap: 5px; }
.sd-tech-badge { font-size: 9.5px; padding: 0 6px; line-height: 1.55; }
.sd-removed-badge { font-size: 9.5px; padding: 0 6px; }
.sd-detail-name { font-size: 14px; line-height: 1.25; }
.sd-detail-path { margin-top: 1px; font-size: 10.5px; line-height: 1.3; }
.sd-actions { gap: 4px; }
.sd-btn { min-height: 25px; padding: 0 8px; border-radius: 6px; font-size: 10.5px; gap: 4px; }
.sd-state-line { margin-top: 4px; min-height: 17px; gap: 7px; font-size: 10.5px; line-height: 1.3; }
.sd-state-line .sd-status { font-size: 10.5px; }
.sd-inline-note { font-size: 9.5px; }
.sd-alert { margin: 5px 0 0; padding: 5px 7px; border-radius: 6px; font-size: 10.5px; line-height: 1.4; }
.sd-command { margin: 5px 0 0; padding: 0; border-radius: 6px; }
.sd-command-row { display: flex; align-items: center; gap: 4px; padding-right: 4px; }
.sd-command-row .sd-command-toggle { flex: 1 1 auto; width: auto; min-width: 0; }
.sd-command-config-actions { flex: none; display: flex; align-items: center; gap: 3px; }
.sd-command-config-actions .sd-config-action { min-height: 22px; padding: 0 5px; font-size: 9.5px; }
.sd-command-toggle { appearance: none; border: 0; background: transparent; color: var(--sd-muted); display: flex; align-items: center; gap: 5px; width: 100%; padding: 3px 8px; font: inherit; font-size: 10.5px; font-weight: 600; cursor: pointer; text-align: left; }
.sd-command-toggle:hover { color: var(--sd-text); }
.sd-command-toggle-label { flex: 1 1 auto; min-width: 0; }
.sd-command-body { padding: 0 8px 6px; }
.sd-command code { display: block; max-height: none; overflow: visible; font-size: 10.5px; line-height: 1.45; }
.sd-hint-list { margin: 5px 0 0; gap: 3px 5px; }
.sd-hint-list li { font-size: 9.5px; padding: 1px 5px; }
.sd-log-head { padding: 0 1px 4px; gap: 5px 8px; flex: none; }
.sd-log-title { gap: 6px; }
.sd-log-title strong { font-size: 11px; }
.sd-log-stats { font-size: 9.5px; }
.sd-log-controls { gap: 2px; }
.sd-toggle { min-height: 22px; padding: 0 6px; gap: 4px; font-size: 10px; }
.sd-btn-quiet { min-height: 22px; padding: 0 6px; font-size: 10px; }
.sd-log-viewport { flex: 1 1 0; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; border-radius: 6px; font-size: 12.5px; line-height: 1.5; }
.sd-log-line { grid-template-columns: 24px minmax(0, 1fr); column-gap: 6px; padding: 1px 8px; line-height: 1.5; }
.sd-log-line:first-child { padding-top: 5px; }
.sd-log-line:last-child { padding-bottom: 7px; }
.sd-log-line.sd-log-stdout { grid-template-columns: minmax(0, 1fr); }
.sd-log-stream { font-size: 9px; padding-top: 1px; opacity: 0.9; font-weight: 650; }
.sd-log-text { white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.sd-log-nowrap .sd-log-line { grid-template-columns: 24px max-content; width: max-content; min-width: 100%; }
.sd-log-nowrap .sd-log-line.sd-log-stdout { grid-template-columns: max-content; }
.sd-log-nowrap .sd-log-text { white-space: pre; overflow-wrap: normal; word-break: normal; }
.sd-log-empty { min-height: 100%; padding: 18px; font-size: 11px; }
.sd-log-foot { margin-top: 2px; padding: 0 1px 4px; font-size: 9px; line-height: 1.3; }
.sd-log-time { color: var(--sd-muted); opacity: 0.78; font-variant-numeric: tabular-nums; }
.sd-log-level { font-weight: 650; }
.sd-log-level-debug { color: var(--sd-brand); }
.sd-log-level-info { color: var(--sd-success); }
.sd-log-level-warn { color: var(--sd-warn); }
.sd-log-level-error { color: var(--sd-error); }
.sd-log-level-trace { color: var(--sd-muted); }
.sd-log-thread { color: var(--sd-ansi-cyan); }
.sd-log-logger { color: var(--sd-warn); }
.sd-log-stack { color: color-mix(in srgb, var(--sd-error) 82%, var(--sd-muted)); }
.sd-log-truncated { color: var(--sd-warn); font-weight: 650; }
.sd-service-row { position: relative; display: block; }
.sd-service-config-actions { position: absolute; z-index: 1; right: 2px; top: 50%; transform: translateY(-50%); display: flex; align-items: center; gap: 1px; padding: 1px; border: 1px solid var(--sd-border); border-radius: 5px; background: var(--sd-surface); opacity: 0; pointer-events: none; transition: opacity 120ms ease; }
.sd-service-row:hover .sd-service-config-actions, .sd-service-row:focus-within .sd-service-config-actions { opacity: 1; pointer-events: auto; }
.sd-service-config-button { appearance: none; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--sd-muted); padding: 0 4px; min-height: 23px; font: inherit; font-size: 9.5px; line-height: 1.1; white-space: nowrap; cursor: pointer; }
.sd-service-config-button:hover:not(:disabled) { color: var(--sd-text); background: var(--sd-surface-2); }
.sd-service-config-button:disabled { opacity: 0.4; cursor: default; }
.sd-config-badge { display: inline-flex; align-items: center; border: 1px solid var(--sd-border); border-radius: 999px; padding: 0 5px; color: var(--sd-muted); font-size: 9px; line-height: 1.55; white-space: nowrap; }
.sd-config-badge-clone { border-color: color-mix(in srgb, var(--sd-brand) 35%, transparent); color: var(--sd-brand); }
.sd-config-action { appearance: none; border: 1px solid var(--sd-border); border-radius: 5px; background: transparent; color: var(--sd-muted); min-height: 22px; padding: 0 6px; font: inherit; font-size: 10px; cursor: pointer; }
.sd-config-action:hover:not(:disabled) { color: var(--sd-text); background: var(--sd-surface-2); }
.sd-config-action:disabled { opacity: 0.45; cursor: default; }
.sd-modal-backdrop { position: absolute; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center; padding: 8px 8px calc(var(--dsh-composer-height, 152px) + 8px); background: color-mix(in srgb, var(--sd-canvas) 68%, transparent); }
.sd-confirm-backdrop { z-index: 40; }
.sd-modal { width: min(560px, 100%); max-height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--sd-border-strong); border-radius: 10px; background: var(--sd-surface); color: var(--sd-text); box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45); }
.sd-modal-confirm { width: min(380px, 100%); }
.sd-modal-head { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 9px 12px 7px; border-bottom: 1px solid var(--sd-border); }
.sd-modal-heading { min-width: 0; }
.sd-modal-title { margin: 0; font-size: 13px; font-weight: 650; line-height: 1.35; }
.sd-modal-subtitle { margin-top: 2px; color: var(--sd-muted); font-size: 9.5px; line-height: 1.35; overflow-wrap: anywhere; }
.sd-modal-close { appearance: none; border: 0; border-radius: 6px; background: transparent; color: var(--sd-muted); width: 25px; height: 25px; flex: none; cursor: pointer; font: inherit; font-size: 16px; line-height: 1; }
.sd-modal-close:hover:not(:disabled) { color: var(--sd-text); background: var(--sd-surface-2); }
.sd-modal-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 8px 12px 4px; display: flex; flex-direction: column; gap: 8px; }
.sd-modal-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; padding: 7px 12px 9px; border-top: 1px solid var(--sd-border); }
.sd-modal-foot-right { display: flex; align-items: center; gap: 4px; margin-left: auto; }
.sd-modal-loading { display: flex; align-items: center; gap: 8px; padding: 14px 2px; color: var(--sd-muted); font-size: 11px; }
.sd-modal-error { margin: 0; color: var(--sd-error); font-size: 10px; line-height: 1.45; overflow-wrap: anywhere; }
.sd-modal-note { margin: 0; color: var(--sd-muted); font-size: 9.5px; line-height: 1.4; overflow-wrap: anywhere; }
.sd-modal-note-warn { color: var(--sd-warn); }
.sd-config-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.sd-config-label { color: var(--sd-text); font-size: 10px; font-weight: 600; line-height: 1.35; }
.sd-config-readonly { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 9px; margin: 0; padding: 6px 8px; border-radius: 6px; background: var(--sd-surface-2); }
.sd-config-readonly dt { color: var(--sd-muted); font-size: 9.5px; }
.sd-config-readonly dd { margin: 0; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; overflow-wrap: anywhere; }
.sd-config-input, .sd-config-textarea { width: 100%; border: 1px solid var(--sd-border-strong); border-radius: 6px; background: var(--sd-canvas); color: var(--sd-text); font: inherit; font-size: 11px; line-height: 1.4; padding: 4px 7px; }
.sd-config-textarea { resize: vertical; min-height: 42px; max-height: 112px; white-space: pre; overflow: auto; }
.sd-config-input:disabled, .sd-config-textarea:disabled { opacity: 0.55; cursor: not-allowed; }
.sd-config-help { margin: 0; color: var(--sd-muted); font-size: 9.5px; line-height: 1.42; overflow-wrap: anywhere; }
.sd-config-help-warn { color: var(--sd-warn); }
.sd-config-env-row { display: grid; grid-template-columns: minmax(74px, 0.36fr) minmax(0, 1fr) auto auto; gap: 4px; align-items: center; }
.sd-config-env-row + .sd-config-env-row { margin-top: 3px; }
.sd-config-env-toggle { min-width: 30px; padding: 0 4px; }
.sd-config-remove { appearance: none; border: 1px solid var(--sd-border); border-radius: 5px; background: transparent; color: var(--sd-muted); width: 24px; height: 24px; cursor: pointer; font: inherit; line-height: 1; }
.sd-config-remove:hover:not(:disabled) { color: var(--sd-error); background: var(--sd-surface-2); }
.sd-btn-danger { color: var(--sd-error); border-color: color-mix(in srgb, var(--sd-error) 40%, transparent); }
.sd-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--sd-error) 12%, transparent); }
@media (max-width: 640px) {
  .sd-shell { grid-template-columns: minmax(148px, 42%) minmax(0, 1fr); }
  .sd-resizer { display: none; }
  .sd-sidebar { padding: 6px 0 4px 5px; }
  .sd-detail { padding: 8px 6px 0 5px; }
  .sd-actions { width: auto; }
  .sd-detail-name { font-size: 13px; }
  .sd-log-head { align-items: flex-start; }
  .sd-log-controls { flex-wrap: wrap; }
  .sd-log-viewport { font-size: 12px; }
}
/* The conversation view is narrower than the DSH window (the workspace
   sidebar is outside it). Size against this panel, not the window, so a
   saved 560px tree cannot squeeze the console on a ~650px panel. */
@container sd-root (max-width: 760px) {
  .sd-shell { grid-template-columns: minmax(148px, 42%) minmax(0, 1fr); }
  .sd-resizer { display: none; }
  .sd-sidebar { padding: 6px 0 4px 5px; }
  .sd-detail { padding: 8px 6px 0 5px; }
  .sd-actions { width: auto; }
  .sd-detail-name { font-size: 13px; }
  .sd-log-head { align-items: flex-start; }
  .sd-log-controls { flex-wrap: wrap; }
  .sd-log-viewport { font-size: 12px; }
}
`

    class UiError extends Error {
      constructor(code, message, status = 0, details = undefined) {
        super(message || code)
        this.name = 'UiError'
        this.code = code
        this.status = status
        this.details = details
      }
    }

    async function request(body, signal) {
      let response
      try {
        response = await fetch(new URL(API_PATH, document.baseURI), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        })
      } catch (error) {
        if (error && error.name === 'AbortError') throw error
        throw new UiError('NETWORK', error && error.message)
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new UiError('BAD_RESPONSE', null, response.status)
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const detail = payload && payload.error
        throw new UiError(
          (detail && detail.code) || ('HTTP_' + response.status),
          detail && detail.message,
          response.status,
          detail && detail.details,
        )
      }
      return payload.data
    }

    function tr(t, key, params) {
      let value
      try {
        value = t(key)
      } catch {
        value = key
      }
      if (typeof value !== 'string') value = key
      if (params) {
        for (const [name, replacement] of Object.entries(params)) {
          value = value.split('{' + name + '}').join(String(replacement))
        }
      }
      return value
    }

    function errorText(t, error) {
      if (!error) return ''
      if (error.code === 'MISSING_TOOL' && error.details && Array.isArray(error.details.missingTools)) {
        return tr(t, 'missingTools', { tools: error.details.missingTools.join('、') })
      }
      if (error.code) {
        const key = 'error.' + error.code
        const translated = tr(t, key)
        if (translated !== key) return translated
      }
      return error.message || tr(t, 'errorFallback')
    }

    function clampWidth(width) {
      if (!Number.isFinite(width)) return DEFAULT_WIDTH
      return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)))
    }

    function activeState(state) {
      return ACTIVE_STATES.has(state && state.status)
    }

    function stateTone(state) {
      const status = state && state.status
      if (status === 'running') return 'success'
      if (status === 'starting' || status === 'stopping') return 'warn'
      if (status === 'exited') return (state.error || (state.exitCode !== 0 && state.exitCode !== null)) ? 'error' : 'idle'
      return 'idle'
    }

    function stateLabel(t, state) {
      const status = state && state.status
      if (!status || status === 'idle') return tr(t, 'statusIdle')
      if (status === 'starting') return state.phase === 'compile' ? tr(t, 'statusCompiling') : tr(t, 'statusStarting')
      if (status === 'running') return tr(t, 'statusRunning')
      if (status === 'stopping') return tr(t, 'statusStopping')
      if (status === 'stopped') return tr(t, 'statusStopped')
      if (status === 'exited') {
        if (typeof state.exitCode === 'number') return tr(t, 'statusExitedCode', { code: state.exitCode })
        return tr(t, 'statusExited')
      }
      return status
    }

    function groupServices(services) {
      const groups = []
      const byGroup = new Map()
      for (const service of services) {
        let group = byGroup.get(service.group)
        if (!group) {
          group = { key: service.group, label: service.groupLabel || service.group, services: [] }
          byGroup.set(service.group, group)
          groups.push(group)
        }
        group.services.push(service)
      }
      return groups
    }

    function readWidth() {
      try {
        const stored = window.localStorage.getItem(WIDTH_KEY)
        if (stored === null || stored === '') return DEFAULT_WIDTH
        return clampWidth(Number(stored))
      } catch {
        return DEFAULT_WIDTH
      }
    }

    function Svg({ children, ...attrs }) {
      return h('svg', Object.assign({
        width: 14,
        height: 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, attrs), children)
    }

    function PlayIcon() {
      return h(Svg, null, h('path', { d: 'M5 3.5l7 4.5-7 4.5z', fill: 'currentColor', stroke: 'none' }))
    }

    function StopIcon() {
      return h(Svg, null, h('rect', { x: 4, y: 4, width: 8, height: 8, rx: 1.3, fill: 'currentColor', stroke: 'none' }))
    }

    function RestartIcon() {
      return h(Svg, null, h('path', { d: 'M13 7.2A5.2 5.2 0 0 0 4.6 3.8L3 5.3M3 2.6v2.7h2.7M3 8.8a5.2 5.2 0 0 0 8.4 3.4l1.6-1.5M13 13.4v-2.7h-2.7' }))
    }

    function RefreshIcon() {
      return h(Svg, null, h('path', { d: 'M12.8 6.3A5.2 5.2 0 1 0 13 9.6M12.8 2.8v3.5H9.3' }))
    }

    function ChevronIcon({ open }) {
      return h(Svg, { width: 12, height: 12 }, h('path', { d: open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4' }))
    }

    function actionText(t, action, pendingAction) {
      if (pendingAction === action) {
        if (action === 'start') return tr(t, 'startingAction')
        if (action === 'stop') return tr(t, 'stoppingAction')
        if (action === 'restart') return tr(t, 'restartingAction')
      }
      if (action === 'start') return tr(t, 'run')
      if (action === 'stop') return tr(t, 'stop')
      return tr(t, 'restart')
    }

    const ANSI_COLORS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
    const ANSI_DEFAULT_STATE = Object.freeze({
      fg: null, fgBright: false, bg: null, bgBright: false,
      bold: false, dim: false, italic: false, underline: false, inverse: false, strike: false,
    })
    const ANSI_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g
    const ANSI_OTHER_ESCAPE = /\x1b(?:\[[0-?]*[ -\/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\)|[@-_])/g
    const PLAIN_STACK_LINE = /^\s*(?:(?:at\s+[\w$.<>/]+\()|(?:Caused by:|Suppressed:)|(?:\.\.\. \d+ more\b)|(?:(?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error|Throwable)\b))/
    const LOG_LEVEL_CLASS = { TRACE: 'trace', DEBUG: 'debug', INFO: 'info', WARN: 'warn', WARNING: 'warn', ERROR: 'error', FATAL: 'error' }

    function createAnsiState() {
      return { ...ANSI_DEFAULT_STATE }
    }

    function hasAnsiStyle(state) {
      return Boolean(state.fg || state.bg || state.bold || state.dim || state.italic
        || state.underline || state.inverse || state.strike)
    }

    function ansiStyleKey(state) {
      return [state.fg, state.fgBright ? 1 : 0, state.bg, state.bgBright ? 1 : 0,
        state.bold ? 1 : 0, state.dim ? 1 : 0, state.italic ? 1 : 0,
        state.underline ? 1 : 0, state.inverse ? 1 : 0, state.strike ? 1 : 0].join('|')
    }

    function ansiStyleObject(state) {
      if (!hasAnsiStyle(state)) return null
      const style = {}
      const fgColor = state.fg ? `var(--sd-ansi-${state.fgBright ? 'bright-' : ''}${state.fg})` : null
      const bgColor = state.bg ? `var(--sd-ansi-${state.bgBright ? 'bright-' : ''}${state.bg})` : null
      if (state.inverse) {
        style.color = bgColor || 'var(--sd-canvas)'
        style.backgroundColor = fgColor || 'var(--sd-text)'
      } else {
        if (fgColor) style.color = fgColor
        if (bgColor) {
          style.backgroundColor = `color-mix(in srgb, ${bgColor} ${state.bgBright ? '38%' : '24%'}, transparent)`
        }
      }
      if (state.bold) style.fontWeight = 650
      if (state.dim) style.opacity = 0.68
      if (state.italic) style.fontStyle = 'italic'
      const decoration = []
      if (state.underline) decoration.push('underline')
      if (state.strike) decoration.push('line-through')
      if (decoration.length) style.textDecoration = decoration.join(' ')
      return style
    }

    function applySgr(state, params) {
      const codes = params === '' ? [0] : params.split(';').map((part) => part === '' ? 0 : Number(part))
      for (let index = 0; index < codes.length; index += 1) {
        const code = codes[index]
        if (!Number.isInteger(code)) continue
        if (code === 38 || code === 48) {
          const mode = codes[index + 1]
          if (mode === 5) index += 2
          else if (mode === 2) index += 4
          continue
        }
        if (code === 0) Object.assign(state, ANSI_DEFAULT_STATE)
        else if (code === 1) state.bold = true
        else if (code === 2) state.dim = true
        else if (code === 3) state.italic = true
        else if (code === 4) state.underline = true
        else if (code === 7) state.inverse = true
        else if (code === 9) state.strike = true
        else if (code === 22) { state.bold = false; state.dim = false }
        else if (code === 23) state.italic = false
        else if (code === 24) state.underline = false
        else if (code === 27) state.inverse = false
        else if (code === 29) state.strike = false
        else if (code >= 30 && code <= 37) { state.fg = ANSI_COLORS[code - 30]; state.fgBright = false }
        else if (code === 39) { state.fg = null; state.fgBright = false }
        else if (code >= 40 && code <= 47) { state.bg = ANSI_COLORS[code - 40]; state.bgBright = false }
        else if (code === 49) { state.bg = null; state.bgBright = false }
        else if (code >= 90 && code <= 97) { state.fg = ANSI_COLORS[code - 90]; state.fgBright = true }
        else if (code >= 100 && code <= 107) { state.bg = ANSI_COLORS[code - 100]; state.bgBright = true }
      }
    }

    function sanitizeLogFragment(value) {
      return String(value)
        .replace(ANSI_OTHER_ESCAPE, '')
        .replace(/\t/g, '    ')
        .replace(ANSI_CONTROL_CHARS, '')
    }

    function parseAnsiSegments(value, initialState) {
      const text = typeof value === 'string' ? value : String(value ?? '')
      const state = { ...(initialState || ANSI_DEFAULT_STATE) }
      const segments = []
      const push = (raw, styleKey, style) => {
        const fragment = sanitizeLogFragment(raw)
        if (!fragment) return
        const previous = segments[segments.length - 1]
        if (previous && previous.styleKey === styleKey) previous.text += fragment
        else segments.push({ text: fragment, style, styleKey })
      }
      const pattern = /\x1b\[([0-9;]{0,64})m/g
      let lastIndex = 0
      let hadSgr = false
      let match
      while ((match = pattern.exec(text)) !== null) {
        push(text.slice(lastIndex, match.index), ansiStyleKey(state), ansiStyleObject(state))
        applySgr(state, match[1])
        hadSgr = true
        lastIndex = pattern.lastIndex
      }
      push(text.slice(lastIndex), ansiStyleKey(state), ansiStyleObject(state))
      return { segments, state, hadSgr }
    }

    function addPlainToken(tokens, start, end, className, priority) {
      if (end > start) tokens.push({ start, end, className, priority })
    }

    function plainLogParts(value) {
      const text = sanitizeLogFragment(value)
      if (PLAIN_STACK_LINE.test(text)) return [{ text, className: 'sd-log-stack' }]
      const tokens = []
      const timestamp = /^\s*\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?/.exec(text)
        || /^\s*\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?/.exec(text)
      if (timestamp) {
        const leading = timestamp[0].search(/\S/)
        addPlainToken(tokens, timestamp.index + leading, timestamp.index + timestamp[0].length, 'sd-log-time', 5)
      }
      for (const match of text.matchAll(/\[(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\]/g)) {
        addPlainToken(tokens, match.index, match.index + match[0].length,
          'sd-log-level sd-log-level-' + LOG_LEVEL_CLASS[match[1]], 4)
      }
      for (const match of text.matchAll(/\b(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\b/g)) {
        addPlainToken(tokens, match.index, match.index + match[0].length,
          'sd-log-level sd-log-level-' + LOG_LEVEL_CLASS[match[1]], 3)
      }
      for (const match of text.matchAll(/\[(?!TRACE\]|DEBUG\]|INFO\]|WARN\]|WARNING\]|ERROR\]|FATAL\])[^\]\n]{1,64}\]/g)) {
        addPlainToken(tokens, match.index, match.index + match[0].length, 'sd-log-thread', 2)
      }
      for (const match of text.matchAll(/\b(?:[A-Za-z_$][\w$]*\.){2,}[A-Za-z_$][\w$]*\b/g)) {
        addPlainToken(tokens, match.index, match.index + match[0].length, 'sd-log-logger', 1)
      }
      tokens.sort((a, b) => a.start - b.start || b.priority - a.priority)
      const chosen = []
      let cursor = 0
      for (const token of tokens) {
        if (token.end <= cursor) continue
        const start = Math.max(token.start, cursor)
        if (start >= token.end) continue
        chosen.push({ start, end: token.end, className: token.className })
        cursor = token.end
      }
      const parts = []
      let index = 0
      for (const token of chosen) {
        if (token.start > index) parts.push({ text: text.slice(index, token.start), className: '' })
        parts.push({ text: text.slice(token.start, token.end), className: token.className })
        index = token.end
      }
      if (index < text.length) parts.push({ text: text.slice(index), className: '' })
      return parts.length > 0 ? parts : [{ text, className: '' }]
    }

    function buildLogParts(entries) {
      const rows = []
      const states = { stdout: createAnsiState(), stderr: createAnsiState() }
      for (const entry of entries) {
        if (entry.stream !== 'stdout' && entry.stream !== 'stderr') {
          rows.push({ entry, parts: plainLogParts(entry.text) })
          continue
        }
        const inherited = hasAnsiStyle(states[entry.stream])
        const parsed = parseAnsiSegments(entry.text, states[entry.stream])
        states[entry.stream] = parsed.state
        const useAnsi = parsed.hadSgr || inherited
        const parts = useAnsi
          ? parsed.segments.map((segment) => ({ text: segment.text, className: 'sd-log-ansi', style: segment.style }))
          : plainLogParts(entry.text)
        rows.push({ entry, parts })
      }
      return rows
    }

    function useLocaleRevision(localeService) {
      const [, setRevision] = useState(0)
      useEffect(() => {
        if (!localeService || typeof localeService.subscribe !== 'function') return undefined
        return localeService.subscribe(() => setRevision((value) => value + 1))
      }, [localeService])
    }

    function ServiceDeckView(props) {
      const { sessionId, t, localeService } = props
      useLocaleRevision(localeService)
      const [catalog, setCatalog] = useState(null)
      const [catalogError, setCatalogError] = useState(null)
      const [scanning, setScanning] = useState(true)
      const [reloadToken, setReloadToken] = useState(0)
      const [states, setStates] = useState({})
      const [selectedId, setSelectedId] = useState(null)
      const [logs, setLogs] = useState([])
      const [logOwnerId, setLogOwnerId] = useState(null)
      const [logMeta, setLogMeta] = useState(DEFAULT_LOG_META)
      const [follow, setFollow] = useState(true)
      const [logResetToken, setLogResetToken] = useState(0)
      const [actionPending, setActionPending] = useState(null)
      const [actionError, setActionError] = useState(null)
      const [pollError, setPollError] = useState(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [width, setWidth] = useState(readWidth)
      const [dragging, setDragging] = useState(false)
      const [commandOpen, setCommandOpen] = useState(false)
      const [wrapLines, setWrapLines] = useState(true)
      const [configDialog, setConfigDialog] = useState(null)
      const [confirmDialog, setConfirmDialog] = useState(null)
      const rootRef = useRef(null)
      const treeRef = useRef(null)
      const logViewportRef = useRef(null)
      const resizeStartRef = useRef(null)
      const configRequestSeqRef = useRef(0)
      const pendingSelectRef = useRef(null)
      const configNameRef = useRef(null)
      const reactId = useId()
      const sidebarId = 'sd-sidebar-' + String(reactId || 'main').replace(/[^A-Za-z0-9_-]/g, '')
      const catalogReady = Boolean(catalog)

      useEffect(() => {
        let active = true
        const controller = new AbortController()
        setScanning(true)
        setCatalogError(null)
        request({ action: 'catalog', sessionId }, controller.signal)
          .then((data) => {
            if (!active) return
            setCatalog(data)
            setStates(data.states || {})
            setSelectedId((previous) => {
              const pending = pendingSelectRef.current
              if (pending) {
                pendingSelectRef.current = null
                if (data.services.some((service) => service.id === pending)) return pending
              }
              if (previous && data.services.some((service) => service.id === previous)) return previous
              return data.services[0] ? data.services[0].id : null
            })
            setActionError(null)
          })
          .catch((error) => {
            if (!active || (error && error.name === 'AbortError')) return
            setCatalogError(error)
          })
          .finally(() => {
            if (active) setScanning(false)
          })
        return () => {
          active = false
          controller.abort()
        }
      }, [sessionId, reloadToken])

      useEffect(() => {
        if (!catalogReady) return undefined
        let disposed = false
        let timer = null
        let after = 0
        let epoch = null
        const controller = new AbortController()
        const poll = async () => {
          try {
            const watch = selectedId
              ? { serviceId: selectedId, after, ...(epoch === null ? {} : { epoch }) }
              : undefined
            const data = await request({
              action: 'sync',
              sessionId,
              ...(watch ? { watch } : {}),
            }, controller.signal)
            if (disposed) return
            setPollError(null)
            if (data.states) setStates((previous) => ({ ...previous, ...data.states }))
            if (selectedId && data.watch) {
              const incoming = data.watch.logs
              const state = data.watch.state
              if (state) setStates((previous) => ({ ...previous, [selectedId]: state }))
              if (epoch === null || incoming.epoch !== epoch) {
                epoch = incoming.epoch
                after = incoming.cursor || 0
                setLogs(incoming.entries || [])
              } else {
                after = Math.max(after, incoming.cursor || 0)
                if (incoming.entries && incoming.entries.length > 0) {
                  const max = incoming.limit && incoming.limit.entries ? incoming.limit.entries : 2000
                  setLogs((previous) => [...previous, ...incoming.entries].slice(-max))
                }
              }
              setLogOwnerId(selectedId)
              setLogMeta({
                epoch: incoming.epoch,
                cursor: after,
                dropped: incoming.dropped,
                retained: incoming.retained,
                bytes: incoming.bytes,
                limit: incoming.limit,
              })
            }
          } catch (error) {
            if (disposed || (error && error.name === 'AbortError')) return
            setPollError({ serviceId: selectedId, error })
          } finally {
            if (!disposed) timer = setTimeout(poll, selectedId ? 350 : 800)
          }
        }
        poll()
        return () => {
          disposed = true
          controller.abort()
          if (timer) clearTimeout(timer)
        }
      }, [sessionId, selectedId, catalogReady, logResetToken])

      useEffect(() => {
        if (!follow || logOwnerId !== selectedId) return undefined
        const viewport = logViewportRef.current
        if (!viewport) return undefined
        const stick = () => { viewport.scrollTop = viewport.scrollHeight }
        stick()
        if (typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(stick)
        observer.observe(viewport)
        return () => observer.disconnect()
      }, [logs, follow, selectedId, logOwnerId])

      useEffect(() => {
        setLogs([])
        setLogOwnerId(null)
        setLogMeta(DEFAULT_LOG_META)
        setActionError(null)
        setPollError(null)
        setCommandOpen(false)
      }, [selectedId])

      useEffect(() => {
        const root = rootRef.current
        if (!root || typeof root.addEventListener !== 'function') return undefined
        const guard = (event) => {
          const target = event.target
          const scrollable = target && typeof target.closest === 'function'
            ? target.closest('.sd-tree, .sd-log-viewport')
            : null
          if (!scrollable) {
            event.preventDefault()
            event.stopPropagation()
          }
        }
        root.addEventListener('wheel', guard, { passive: false })
        return () => root.removeEventListener('wheel', guard)
      }, [])

      useEffect(() => {
        const elements = [treeRef.current, logViewportRef.current]
          .filter((element) => element && typeof element.addEventListener === 'function')
        const cleanup = elements.map((element) => {
          const guard = (event) => {
            const verticalMax = element.scrollHeight - element.clientHeight
            const horizontalMax = element.scrollWidth - element.clientWidth
            const atVerticalEdge = verticalMax <= 0
              ? event.deltaY !== 0
              : ((event.deltaY < 0 && element.scrollTop <= 0)
                || (event.deltaY > 0 && element.scrollTop >= verticalMax - 1))
            const atHorizontalEdge = horizontalMax <= 0
              ? event.deltaX !== 0
              : ((event.deltaX < 0 && element.scrollLeft <= 0)
                || (event.deltaX > 0 && element.scrollLeft >= horizontalMax - 1))
            if (atVerticalEdge || atHorizontalEdge) event.preventDefault()
            event.stopPropagation()
          }
          element.addEventListener('wheel', guard, { passive: false })
          return () => element.removeEventListener('wheel', guard)
        })
        return () => cleanup.forEach((dispose) => dispose())
      }, [catalogReady, selectedId])

      useEffect(() => {
        if (!dragging) return undefined
        const move = (event) => {
          const start = resizeStartRef.current
          if (!start) return
          setWidth(clampWidth(start.width + event.clientX - start.x))
        }
        const stop = () => {
          resizeStartRef.current = null
          setDragging(false)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', stop)
        window.addEventListener('pointercancel', stop)
        return () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', stop)
          window.removeEventListener('pointercancel', stop)
        }
      }, [dragging])

      useEffect(() => {
        try {
          window.localStorage.setItem(WIDTH_KEY, String(width))
        } catch {
          // A storage quota or privacy policy must not break the services view.
        }
      }, [width])

      useEffect(() => {
        if (!configDialog || configDialog.loading || !configDialog.fields) return
        const input = configNameRef.current
        if (input && typeof input.focus === 'function') input.focus()
      }, [configDialog?.token, configDialog?.loading])

      useEffect(() => {
        if (!configDialog && !confirmDialog) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (confirmDialog) {
            if (!confirmDialog.busy) setConfirmDialog(null)
          } else if (configDialog && !configDialog.saving) {
            setConfigDialog(null)
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [configDialog, confirmDialog])

      const services = catalog ? catalog.services : []
      const groups = groupServices(services)
      const selected = services.find((service) => service.id === selectedId) || null
      const selectedState = selected ? (states[selected.id] || { status: 'idle', phase: null }) : null
      const selectedActive = activeState(selectedState)
      const busy = Boolean(actionPending)
      const removed = Boolean(selected && selected.removed)
      const missing = selected && selected.missingTools && selected.missingTools.length > 0
      const runConfig = selected && selected.runConfig ? selected.runConfig : null
      const configUnavailable = Boolean(runConfig && (!runConfig.sourceAvailable || runConfig.invalid))
      const canCopyConfig = Boolean(runConfig && runConfig.canCopy && !busy && !scanning)
      const canEditConfig = Boolean(runConfig && runConfig.canEdit && !busy && !scanning)
      const selectedStatus = selectedState && selectedState.status ? selectedState.status : 'idle'
      const canStart = Boolean(selected) && !busy && !removed && !selectedActive && !missing && !configUnavailable
      const canStop = Boolean(selected) && !busy && selectedActive
      const canRestart = Boolean(selected) && !busy && !removed && !missing && !configUnavailable && (selectedStatus === 'running' || selectedStatus === 'starting' || selectedStatus === 'exited' || selectedStatus === 'stopped')
      const visibleLogs = logOwnerId === selectedId ? logs : EMPTY_LOGS
      const visibleLogMeta = logOwnerId === selectedId ? logMeta : DEFAULT_LOG_META
      const visibleLogRows = useMemo(() => buildLogParts(visibleLogs), [visibleLogs, logOwnerId, selectedId])
      const visibleActionError = actionError && actionError.serviceId === selectedId ? actionError.error : null
      const visiblePollError = pollError && pollError.serviceId === selectedId ? pollError.error : null
      const activeCount = services.filter((service) => activeState(states[service.id])).length
      const stats = catalog && catalog.stats ? catalog.stats : null
      const scanNotes = []
      if (stats) {
        if (stats.skippedProjects > 0) scanNotes.push(tr(t, 'skipped', { count: stats.skippedProjects }))
        if (stats.truncated) scanNotes.push(tr(t, 'truncated'))
        if (stats.skippedSymlinks > 0) scanNotes.push(tr(t, 'symlinksSkipped', { count: stats.skippedSymlinks }))
      }
      if (catalog && Array.isArray(catalog.warnings) && catalog.warnings.length > 0) {
        scanNotes.push(tr(t, 'parseWarnings', { count: catalog.warnings.length }))
      }

      function refresh() {
        setReloadToken((value) => value + 1)
      }

      function selectService(id) {
        if (id === selectedId) return
        setSelectedId(id)
        setLogs([])
        setLogOwnerId(null)
        setLogMeta(DEFAULT_LOG_META)
        setFollow(true)
        setCommandOpen(false)
        setActionError(null)
        setPollError(null)
      }

      function toggleGroup(key) {
        setCollapsed((previous) => {
          const next = new Set(previous)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }

      async function act(action) {
        if (!selectedId || busy) return
        const serviceId = selectedId
        setActionPending(action)
        setActionError(null)
        try {
          const data = await request({ action, sessionId, serviceId })
          if (data && data.states) setStates((previous) => ({ ...previous, ...data.states }))
          if (data && data.watch) {
            setLogs(data.watch.logs.entries || [])
            setLogOwnerId(serviceId)
            setLogMeta({
              epoch: data.watch.logs.epoch,
              cursor: data.watch.logs.cursor || 0,
              dropped: data.watch.logs.dropped,
              retained: data.watch.logs.retained,
              bytes: data.watch.logs.bytes,
              limit: data.watch.logs.limit,
            })
            setLogResetToken((value) => value + 1)
          }
        } catch (error) {
          setActionError({ serviceId, error })
        } finally {
          setActionPending(null)
        }
      }

      function closeConfigDialog() {
        if (configDialog && configDialog.saving) return
        setConfigDialog(null)
      }

      async function openConfigDialog(mode, serviceId) {
        const token = ++configRequestSeqRef.current
        setConfigDialog({
          token,
          mode,
          serviceId,
          loading: true,
          detail: null,
          error: null,
          fields: null,
          saving: false,
          saveError: null,
        })
        try {
          const detail = await request({ action: 'configGet', sessionId, serviceId })
          setConfigDialog((current) => {
            if (!current || current.token !== token) return current
            return {
              ...current,
              loading: false,
              detail,
              fields: {
                name: mode === 'copy' ? detail.suggestedCopyName : detail.name,
                profiles: detail.profiles || '',
                jvmOptions: detail.jvmOptions || '',
                programArgs: detail.programArgs || '',
                env: (detail.env || []).map((entry) => ({ key: entry.key, value: entry.value, reveal: false })),
              },
              error: null,
            }
          })
        } catch (error) {
          setConfigDialog((current) => {
            if (!current || current.token !== token) return current
            return { ...current, loading: false, error }
          })
        }
      }

      function updateConfigField(field, value) {
        setConfigDialog((current) => {
          if (!current || !current.fields) return current
          return { ...current, fields: { ...current.fields, [field]: value } }
        })
      }

      function updateConfigEnv(index, field, value) {
        setConfigDialog((current) => {
          if (!current || !current.fields) return current
          const env = current.fields.env.map((entry, entryIndex) => (
            entryIndex === index ? { ...entry, [field]: value } : entry
          ))
          return { ...current, fields: { ...current.fields, env } }
        })
      }

      function addConfigEnv() {
        setConfigDialog((current) => {
          if (!current || !current.fields) return current
          return { ...current, fields: { ...current.fields, env: [...current.fields.env, { key: '', value: '', reveal: false }] } }
        })
      }

      function removeConfigEnv(index) {
        setConfigDialog((current) => {
          if (!current || !current.fields) return current
          return { ...current, fields: { ...current.fields, env: current.fields.env.filter((_, entryIndex) => entryIndex !== index) } }
        })
      }

      async function saveConfigDialog() {
        const dialog = configDialog
        if (!dialog || dialog.loading || dialog.saving || !dialog.fields) return
        const token = dialog.token
        setConfigDialog((current) => current && current.token === token
          ? { ...current, saving: true, saveError: null }
          : current)
        const capabilities = (dialog.detail && dialog.detail.capabilities) || {}
        const payload = {
          name: dialog.fields.name,
          profiles: capabilities.profiles ? dialog.fields.profiles : '',
          jvmOptions: capabilities.jvmOptions ? dialog.fields.jvmOptions : '',
          programArgs: dialog.fields.programArgs,
          env: dialog.fields.env.map((entry) => ({ key: entry.key, value: entry.value })),
        }
        try {
          let result
          if (dialog.mode === 'copy') {
            result = await request({ action: 'configCreate', sessionId, sourceServiceId: dialog.serviceId, ...payload })
            if (result && result.serviceId) pendingSelectRef.current = result.serviceId
          } else {
            result = await request({ action: 'configSave', sessionId, serviceId: dialog.serviceId, ...payload })
          }
          setConfigDialog(null)
          refresh()
        } catch (error) {
          setConfigDialog((current) => {
            if (!current || current.token !== token) return current
            return { ...current, saving: false, saveError: error }
          })
        }
      }

      function openConfigConfirm(kind, serviceId, name) {
        setConfirmDialog({ kind, serviceId, name, busy: false, error: null })
      }

      function closeConfigConfirm() {
        if (confirmDialog && confirmDialog.busy) return
        setConfirmDialog(null)
      }

      async function confirmConfigDestructive() {
        const dialog = confirmDialog
        if (!dialog || dialog.busy) return
        setConfirmDialog((current) => current ? { ...current, busy: true, error: null } : current)
        try {
          if (dialog.kind === 'delete') {
            await request({ action: 'configDelete', sessionId, serviceId: dialog.serviceId })
          } else {
            await request({ action: 'configReset', sessionId, serviceId: dialog.serviceId })
          }
          setConfirmDialog(null)
          setConfigDialog(null)
          refresh()
        } catch (error) {
          setConfirmDialog((current) => current ? { ...current, busy: false, error } : current)
        }
      }

      function beginResize(event) {
        if (event.pointerType === 'mouse' && event.button !== 0) return
        event.preventDefault()
        resizeStartRef.current = { x: event.clientX, width }
        setDragging(true)
      }

      function handleResizeKey(event) {
        let next = width
        if (event.key === 'ArrowLeft') next = width - (event.shiftKey ? 32 : 16)
        else if (event.key === 'ArrowRight') next = width + (event.shiftKey ? 32 : 16)
        else if (event.key === 'Home') next = MIN_WIDTH
        else if (event.key === 'End') next = MAX_WIDTH
        else return
        event.preventDefault()
        setWidth(clampWidth(next))
      }

      function handleLogScroll(event) {
        if (!follow) return
        const element = event.currentTarget
        if (element.scrollHeight - element.scrollTop - element.clientHeight > 32) setFollow(false)
      }

      const sidebar = h('aside', { className: 'sd-sidebar', id: sidebarId, 'aria-busy': scanning },
        h('div', { className: 'sd-side-head' },
          h('div', { className: 'sd-side-title' },
            h('h2', { className: 'sd-heading' }, tr(t, 'heading')),
          ),
          h('button', {
            type: 'button',
            className: 'sd-icon-button',
            onClick: refresh,
            disabled: scanning,
            'aria-label': tr(t, 'refresh'),
            title: tr(t, 'refresh'),
          }, h('span', { className: scanning ? 'sd-spin' : '' }, h(RefreshIcon))),
        ),
        catalog ? h('div', { className: 'sd-workspace', title: catalog.workspace.path }, catalog.workspace.name) : null,
        scanning ? h('span', { className: 'sd-sr-only', role: 'status' }, tr(t, 'scanning')) : null,
        catalog ? h('div', { className: 'sd-summary' }, tr(t, 'summary', { count: services.length, running: activeCount })) : null,
        scanNotes.length > 0 ? h('ul', { className: 'sd-scan-notes' }, scanNotes.map((note, index) => h('li', { key: index }, note))) : null,
        catalogError && catalog ? h('div', { className: 'sd-inline-error', role: 'alert' }, errorText(t, catalogError)) : null,
        !catalog && catalogError ? h('div', { className: 'sd-side-message', role: 'alert' },
          h('strong', null, tr(t, 'errorFallback')),
          h('p', null, errorText(t, catalogError)),
          h('button', { type: 'button', className: 'sd-btn', onClick: refresh }, tr(t, 'retry')),
        ) : null,
        !catalog && !catalogError ? h('div', { className: 'sd-side-message' },
          h('span', { className: 'sd-spinner', 'aria-hidden': 'true' }),
          h('p', null, tr(t, 'loading')),
        ) : null,
        catalog && services.length === 0 ? h('div', { className: 'sd-side-message' },
          h('strong', null, tr(t, 'emptyTree')),
          h('p', null, tr(t, 'empty')),
          h('p', null, tr(t, 'emptyHint')),
        ) : null,
        catalog && services.length > 0 ? h('div', { className: 'sd-tree', ref: treeRef, role: 'navigation', 'aria-label': tr(t, 'treeLabel') },
          groups.map((group) => {
            const open = !collapsed.has(group.key)
            return h('section', { key: group.key, className: 'sd-group' },
              h('button', {
                type: 'button',
                className: 'sd-group-head',
                onClick: () => toggleGroup(group.key),
                'aria-expanded': open,
                'aria-label': tr(t, open ? 'hideGroup' : 'showGroup', { group: group.label }),
              },
              h(ChevronIcon, { open }),
              h('span', { className: 'sd-group-label' }, group.label),
              h('span', { className: 'sd-group-count' }, String(group.services.length)),
              ),
              open ? h('div', { className: 'sd-group-items' },
                group.services.map((service) => {
                  const state = states[service.id] || { status: 'idle' }
                  const tone = stateTone(state)
                  const isSelected = service.id === selectedId
                  const configInfo = service.runConfig
                  return h('div', { key: service.id, className: 'sd-service-row' },
                    h('button', {
                      type: 'button',
                      className: 'sd-service' + (isSelected ? ' sd-service-selected' : ''),
                      onClick: () => selectService(service.id),
                      'aria-current': isSelected ? 'true' : undefined,
                      'aria-label': `${service.name} · ${stateLabel(t, state)}`,
                      title: `${service.name} · ${stateLabel(t, state)}`,
                    },
                    h('span', { className: 'sd-service-dot sd-service-dot-' + tone, 'aria-hidden': 'true' }),
                    h('span', { className: 'sd-service-name' }, service.name),
                    h('span', { className: 'sd-service-path' }, service.relativePath),
                    ),
                    configInfo ? h('div', { className: 'sd-service-config-actions' },
                      h('button', {
                        type: 'button',
                        className: 'sd-service-config-button sd-service-config-copy',
                        'aria-label': `${tr(t, 'configCopy')} ${service.name}`,
                        title: tr(t, 'configCopy'),
                        disabled: !configInfo.canCopy || busy || scanning,
                        onClick: () => openConfigDialog('copy', service.id),
                      }, tr(t, 'configCopyShort')),
                      h('button', {
                        type: 'button',
                        className: 'sd-service-config-button sd-service-config-edit',
                        'aria-label': `${tr(t, 'configEdit')} ${service.name}`,
                        title: tr(t, 'configEdit'),
                        disabled: !configInfo.canEdit || busy || scanning,
                        onClick: () => openConfigDialog('edit', service.id),
                      }, tr(t, 'configEditShort')),
                    ) : null,
                  )
                }),
              ) : null,
            )
          }),
        ) : null,
      )

      const resizer = h('div', {
        className: 'sd-resizer',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': tr(t, 'resizeLabel'),
        'aria-controls': sidebarId,
        'aria-valuemin': MIN_WIDTH,
        'aria-valuemax': MAX_WIDTH,
        'aria-valuenow': width,
        tabIndex: 0,
        onPointerDown: beginResize,
        onKeyDown: handleResizeKey,
        onDoubleClick: () => setWidth(DEFAULT_WIDTH),
      })

      let detail
      if (!catalog) {
        detail = h('section', { className: 'sd-detail', 'aria-label': tr(t, 'heading') },
          h('div', { className: 'sd-none' },
            catalogError ? h('strong', null, tr(t, 'errorFallback')) : h('span', { className: 'sd-spinner', 'aria-hidden': 'true' }),
            h('span', null, catalogError ? tr(t, 'retry') : tr(t, 'loading')),
          ),
        )
      } else if (!selected) {
        detail = h('section', { className: 'sd-detail', 'aria-label': tr(t, 'heading') },
          h('div', { className: 'sd-none' },
            h('strong', null, services.length === 0 ? tr(t, 'emptyTree') : tr(t, 'noSelection')),
            h('span', null, services.length === 0 ? tr(t, 'emptyHint') : tr(t, 'noSelectionHint')),
          ),
        )
      } else {
        const tone = stateTone(selectedState)
        const logLimit = visibleLogMeta.limit || DEFAULT_LIMIT
        const kb = Math.max(1, Math.round((logLimit.bytes || DEFAULT_LIMIT.bytes) / 1024))
        const streamLabel = (stream) => tr(t, STREAM_LABEL_KEYS[stream] || 'logSystem')
        detail = h('section', { className: 'sd-detail', 'aria-label': selected.name },
          h('div', { className: 'sd-detail-head' },
            h('div', { className: 'sd-detail-title-wrap' },
              h('div', { className: 'sd-detail-kicker' },
                h('span', { className: 'sd-tech-badge' }, selected.technology || selected.groupLabel),
                runConfig ? h('span', { className: 'sd-config-badge' + (runConfig.kind === 'clone' ? ' sd-config-badge-clone' : '') },
                  tr(t, runConfig.kind === 'clone' ? 'configKindClone' : 'configKindDefault')) : null,
                runConfig && runConfig.kind === 'default' && runConfig.customized
                  ? h('span', { className: 'sd-config-badge' }, tr(t, 'configCustomized')) : null,
                removed ? h('span', { className: 'sd-removed-badge' }, tr(t, 'removedBadge')) : null,
                h('h3', { className: 'sd-detail-name' }, selected.name),
              ),
              h('div', { className: 'sd-detail-path', title: selected.relativePath }, selected.relativePath),
            ),
            h('div', { className: 'sd-actions' },
              h('button', {
                type: 'button', className: 'sd-btn sd-btn-primary', onClick: () => act('start'), disabled: !canStart,
              }, h(PlayIcon), actionText(t, 'start', actionPending)),
              h('button', {
                type: 'button', className: 'sd-btn', onClick: () => act('stop'), disabled: !canStop,
              }, h(StopIcon), actionText(t, 'stop', actionPending)),
              h('button', {
                type: 'button', className: 'sd-btn', onClick: () => act('restart'), disabled: !canRestart,
              }, h(RestartIcon), actionText(t, 'restart', actionPending)),
            ),
          ),
          h('div', { className: 'sd-state-line' },
            h('span', { className: 'sd-status sd-status-' + tone },
              h('span', { className: 'sd-dot', 'aria-hidden': 'true' }),
              stateLabel(t, selectedState),
            ),
            selectedState.pid ? h('span', { className: 'sd-inline-note' }, tr(t, 'pid', { pid: selectedState.pid })) : null,
            selectedState.status === 'starting' && selectedState.phase === 'compile'
              ? h('span', { className: 'sd-inline-note' }, tr(t, 'phaseCompile')) : null,
          ),
          selectedState.error ? h('div', { className: 'sd-alert', role: 'alert' }, selectedState.error) : null,
          removed ? h('div', { className: 'sd-alert sd-alert-warn', role: 'status' }, tr(t, 'removedNotice')) : null,
          runConfig && !runConfig.sourceAvailable ? h('div', { className: 'sd-alert sd-alert-warn', role: 'status' }, tr(t, 'configSourceMissing')) : null,
          runConfig && runConfig.invalid ? h('div', { className: 'sd-alert sd-alert-warn', role: 'alert' }, tr(t, 'configInvalid')) : null,
          missing ? h('div', { className: 'sd-alert sd-alert-warn', role: 'alert' },
            tr(t, 'missingTools', { tools: selected.missingTools.join('、') }),
          ) : null,
          visibleActionError ? h('div', { className: 'sd-alert', role: 'alert' }, errorText(t, visibleActionError)) : null,
          visiblePollError ? h('div', { className: 'sd-alert sd-alert-warn', role: 'status' }, errorText(t, visiblePollError)) : null,
          h('div', { className: 'sd-command' + (commandOpen ? ' is-open' : '') },
            h('div', { className: 'sd-command-row' },
              h('button', {
                type: 'button',
                className: 'sd-command-toggle',
                'aria-expanded': commandOpen,
                onClick: () => setCommandOpen((value) => !value),
                title: selected.command,
              },
                h(ChevronIcon, { open: commandOpen }),
                h('span', { className: 'sd-command-toggle-label' }, tr(t, 'command')),
              ),
              runConfig ? h('div', { className: 'sd-command-config-actions' },
                h('button', {
                  type: 'button',
                  className: 'sd-config-action sd-config-copy',
                  onClick: () => openConfigDialog('copy', selected.id),
                  disabled: !canCopyConfig,
                }, tr(t, 'configCopy')),
                h('button', {
                  type: 'button',
                  className: 'sd-config-action sd-config-edit',
                  onClick: () => openConfigDialog('edit', selected.id),
                  disabled: !canEditConfig,
                }, tr(t, 'configEdit')),
              ) : null,
            ),
            commandOpen ? h('div', { className: 'sd-command-body' },
              h('code', null, selected.command),
              selected.hints && selected.hints.length > 0 ? h('ul', { className: 'sd-hint-list', 'aria-label': tr(t, 'hints') },
                selected.hints.map((hint) => h('li', { key: hint }, hintKeys[hint] ? tr(t, hintKeys[hint]) : hint)),
              ) : null,
            ) : null,
          ),
          h('div', { className: 'sd-log-head' },
            h('div', { className: 'sd-log-title' },
              h('strong', null, tr(t, 'logTitle')),
              h('span', { className: 'sd-log-stats' }, tr(t, 'logRetained', { kept: visibleLogMeta.retained || 0, max: logLimit.entries || DEFAULT_LIMIT.entries })),
            ),
            h('div', { className: 'sd-log-controls' },
              h('button', {
                type: 'button',
                className: 'sd-toggle' + (follow ? ' is-on' : ''),
                'aria-pressed': follow,
                'aria-label': follow ? tr(t, 'pauseFollow') : tr(t, 'resumeFollow'),
                title: follow ? tr(t, 'pauseFollow') : tr(t, 'resumeFollow'),
                onClick: () => setFollow((value) => !value),
              }, h('span', { className: 'sd-follow-mark', 'aria-hidden': 'true' }), follow ? tr(t, 'follow') : tr(t, 'resumeFollow')),
              h('button', {
                type: 'button',
                className: 'sd-toggle' + (wrapLines ? ' is-on' : ''),
                'aria-pressed': wrapLines,
                'aria-label': tr(t, 'wrap'),
                title: tr(t, 'wrap'),
                onClick: () => setWrapLines((value) => !value),
              }, tr(t, 'wrap')),
              h('button', {
                type: 'button',
                className: 'sd-btn sd-btn-quiet',
                onClick: () => act('clear'),
                disabled: busy,
              }, tr(t, 'clear')),
            ),
          ),
          h('div', {
            className: 'sd-log-viewport' + (wrapLines ? '' : ' sd-log-nowrap'),
            ref: logViewportRef,
            role: 'region',
            'aria-label': tr(t, 'logTitle'),
            tabIndex: 0,
            onScroll: handleLogScroll,
          },
          visibleLogs.length === 0
            ? h('div', { className: 'sd-log-empty' }, tr(t, 'logEmpty'))
            : visibleLogRows.map(({ entry, parts }) => h('div', {
              key: entry.seq,
              className: 'sd-log-line sd-log-' + entry.stream + (entry.stream === 'stdout' ? ' sd-log-stdout' : ''),
            },
            entry.stream !== 'stdout' ? h('span', {
              className: 'sd-log-stream',
              'aria-label': streamLabel(entry.stream),
              title: streamLabel(entry.stream),
            }, STREAM_SHORT[entry.stream] || 'SYS') : null,
            h('span', { className: 'sd-log-text' },
              parts.length === 0
                ? '\u00A0'
                : parts.map((part, index) => h('span', {
                  key: index,
                  className: part.className || undefined,
                  style: part.style || undefined,
                }, part.text === '' ? '\u00A0' : part.text)),
              entry.truncated && !String(entry.text || '').endsWith(' …')
                ? h('span', { className: 'sd-log-truncated' }, ' …')
                : null,
            ))),
          ),
          h('div', { className: 'sd-log-foot' },
            tr(t, 'logLimit', { entries: logLimit.entries || DEFAULT_LIMIT.entries, kb }),
            visibleLogMeta.dropped > 0 ? ' · ' + tr(t, 'logDropped', { count: visibleLogMeta.dropped }) : '',
          ),
        )
      }

      function renderConfigOverlay() {
        const overlays = []
        if (configDialog) {
          const dialog = configDialog
          const config = dialog.detail
          const fields = dialog.fields
          const capabilities = config && config.capabilities ? config.capabilities : {}
          const saving = Boolean(dialog.saving)
          const copyMode = dialog.mode === 'copy'
          const title = tr(t, copyMode ? 'configCopyTitle' : 'configEditTitle')
          const body = []
          if (dialog.loading) {
            body.push(h('div', { key: 'loading', className: 'sd-modal-loading' },
              h('span', { className: 'sd-spinner', 'aria-hidden': 'true' }),
              h('span', null, tr(t, 'configLoading')),
            ))
          } else if (dialog.error) {
            body.push(h('p', { key: 'error', className: 'sd-modal-error', role: 'alert' }, errorText(t, dialog.error)))
          } else if (fields) {
            body.push(h('p', { key: 'note', className: 'sd-modal-note' },
              tr(t, copyMode ? 'configCopyNote' : 'configEditNote', { name: config.sourceName }),
            ))
            if (config.invalid) {
              body.push(h('p', { key: 'invalid', className: 'sd-modal-note sd-modal-note-warn', role: 'alert' }, tr(t, 'configInvalid')))
            }
            if (!copyMode && config.active) {
              body.push(h('p', { key: 'next-start', className: 'sd-modal-note sd-modal-note-warn' }, tr(t, 'configNextStartNote')))
            }
            body.push(h('label', { key: 'name', className: 'sd-config-field' },
              h('span', { className: 'sd-config-label' }, tr(t, 'configName')),
              h('input', {
                ref: configNameRef,
                className: 'sd-config-input sd-config-name',
                type: 'text',
                value: fields.name,
                placeholder: tr(t, 'configNamePlaceholder'),
                maxLength: 80,
                autoComplete: 'off',
                spellCheck: false,
                disabled: saving,
                onChange: (event) => updateConfigField('name', event.target.value),
              }),
            ))
            body.push(h('dl', { key: 'target', className: 'sd-config-readonly' },
              h('dt', null, tr(t, 'configMainClass')),
              h('dd', null, config.mainClass || '—'),
              h('dt', null, tr(t, 'configModule')),
              h('dd', null, config.module || '—'),
            ))
            body.push(h('label', { key: 'profiles', className: 'sd-config-field' },
              h('span', { className: 'sd-config-label' }, tr(t, 'configProfiles')),
              h('input', {
                className: 'sd-config-input sd-config-profiles',
                type: 'text',
                value: fields.profiles,
                placeholder: 'dev,local',
                autoComplete: 'off',
                spellCheck: false,
                disabled: saving || !capabilities.profiles,
                onChange: (event) => updateConfigField('profiles', event.target.value),
              }),
              h('p', { className: 'sd-config-help' }, tr(t, 'configProfilesHint')),
              !capabilities.profiles && config.capabilityNotes && config.capabilityNotes.profiles
                ? h('p', { className: 'sd-config-help sd-config-help-warn' }, tr(t, config.capabilityNotes.profiles)) : null,
            ))
            body.push(h('label', { key: 'jvm', className: 'sd-config-field' },
              h('span', { className: 'sd-config-label' }, tr(t, 'configJvmOptions')),
              h('textarea', {
                className: 'sd-config-textarea sd-config-jvm',
                rows: 3,
                value: fields.jvmOptions,
                placeholder: '-Xms256m\n-Dapp.locale=zh_CN\n-Dapp.greeting="你好 世界"',
                spellCheck: false,
                disabled: saving || !capabilities.jvmOptions,
                onChange: (event) => updateConfigField('jvmOptions', event.target.value),
              }),
              h('p', { className: 'sd-config-help' }, tr(t, 'configJvmHint')),
              !capabilities.jvmOptions && config.capabilityNotes && config.capabilityNotes.jvmOptions
                ? h('p', { className: 'sd-config-help sd-config-help-warn' }, tr(t, config.capabilityNotes.jvmOptions)) : null,
            ))
            body.push(h('label', { key: 'args', className: 'sd-config-field' },
              h('span', { className: 'sd-config-label' }, tr(t, 'configProgramArgs')),
              h('textarea', {
                className: 'sd-config-textarea sd-config-args',
                rows: 3,
                value: fields.programArgs,
                placeholder: '--server.port=8081\n--app.message="你好 世界"',
                spellCheck: false,
                disabled: saving,
                onChange: (event) => updateConfigField('programArgs', event.target.value),
              }),
              h('p', { className: 'sd-config-help' }, tr(t, 'configProgramHint')),
            ))
            body.push(h('div', { key: 'env', className: 'sd-config-field', role: 'group', 'aria-label': tr(t, 'configEnv') },
              h('span', { className: 'sd-config-label' }, tr(t, 'configEnv')),
              h('p', { className: 'sd-config-help' }, tr(t, 'configEnvHint')),
              fields.env.map((entry, index) => h('div', { key: index, className: 'sd-config-env-row' },
                h('input', {
                  className: 'sd-config-input sd-config-env-key',
                  type: 'text',
                  value: entry.key,
                  placeholder: tr(t, 'configEnvKeyPlaceholder'),
                  'aria-label': `${tr(t, 'configEnvKey')} ${index + 1}`,
                  autoComplete: 'off',
                  spellCheck: false,
                  disabled: saving,
                  onChange: (event) => updateConfigEnv(index, 'key', event.target.value),
                }),
                h('input', {
                  className: 'sd-config-input sd-config-env-value',
                  type: entry.reveal ? 'text' : 'password',
                  value: entry.value,
                  placeholder: tr(t, 'configEnvValuePlaceholder'),
                  'aria-label': `${tr(t, 'configEnvValue')} ${index + 1}`,
                  autoComplete: 'off',
                  spellCheck: false,
                  disabled: saving,
                  onChange: (event) => updateConfigEnv(index, 'value', event.target.value),
                }),
                h('button', {
                  type: 'button',
                  className: 'sd-config-action sd-config-env-toggle',
                  onClick: () => updateConfigEnv(index, 'reveal', !entry.reveal),
                  disabled: saving,
                  'aria-pressed': entry.reveal ? 'true' : 'false',
                  'aria-label': tr(t, entry.reveal ? 'configEnvHide' : 'configEnvShow'),
                  title: tr(t, entry.reveal ? 'configEnvHide' : 'configEnvShow'),
                }, tr(t, entry.reveal ? 'configEnvHide' : 'configEnvShow')),
                h('button', {
                  type: 'button',
                  className: 'sd-config-remove',
                  onClick: () => removeConfigEnv(index),
                  disabled: saving,
                  'aria-label': tr(t, 'configRemoveEnv'),
                  title: tr(t, 'configRemoveEnv'),
                }, '−'),
              )),
              h('button', {
                type: 'button',
                className: 'sd-config-action sd-config-add-env',
                onClick: addConfigEnv,
                disabled: saving,
              }, tr(t, 'configAddEnv')),
            ))
            body.push(h('p', { key: 'local', className: 'sd-modal-note' }, tr(t, 'configSavedLocally')))
            if (dialog.saveError) {
              body.push(h('p', { key: 'save-error', className: 'sd-modal-error', role: 'alert' }, errorText(t, dialog.saveError)))
            }
          }
          const leftActions = []
          if (!copyMode && config && config.kind === 'default' && config.resetAvailable) {
            leftActions.push(h('button', {
              key: 'reset',
              type: 'button',
              className: 'sd-btn sd-config-reset',
              onClick: () => openConfigConfirm('reset', dialog.serviceId, config.name),
              disabled: saving,
              title: tr(t, 'configReset'),
            }, tr(t, 'configReset')))
          } else if (!copyMode && config && config.kind === 'clone') {
            leftActions.push(h('button', {
              key: 'delete',
              type: 'button',
              className: 'sd-btn sd-btn-danger sd-config-delete',
              onClick: () => openConfigConfirm('delete', dialog.serviceId, config.name),
              disabled: saving || config.active,
              title: config.active ? tr(t, 'configActiveDelete') : tr(t, 'configDelete'),
            }, tr(t, 'configDelete')))
          }
          overlays.push(h('div', {
            key: 'config-modal',
            className: 'sd-modal-backdrop',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) closeConfigDialog()
            },
          }, h('div', {
            className: 'sd-modal sd-config-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': title,
          },
          h('div', { className: 'sd-modal-head' },
            h('div', { className: 'sd-modal-heading' },
              h('h3', { className: 'sd-modal-title' }, title),
              config ? h('div', { className: 'sd-modal-subtitle' }, tr(t, 'configSource', { name: config.sourceName })) : null,
            ),
            h('button', {
              type: 'button',
              className: 'sd-modal-close',
              onClick: closeConfigDialog,
              disabled: saving,
              'aria-label': tr(t, 'configClose'),
              title: tr(t, 'configClose'),
            }, '×'),
          ),
          h('div', { className: 'sd-modal-body' }, body),
          h('div', { className: 'sd-modal-foot' },
            leftActions,
            h('div', { className: 'sd-modal-foot-right' },
              h('button', { type: 'button', className: 'sd-btn sd-config-cancel', onClick: closeConfigDialog, disabled: saving }, tr(t, 'configCancel')),
              fields && !dialog.error ? h('button', {
                type: 'button',
                className: 'sd-btn sd-btn-primary sd-config-save',
                onClick: saveConfigDialog,
                disabled: saving,
              }, saving ? tr(t, 'configSaving') : tr(t, 'configSave')) : null,
            ),
          ))))
        }
        if (confirmDialog) {
          const dialog = confirmDialog
          const isDelete = dialog.kind === 'delete'
          const title = tr(t, isDelete ? 'configDeleteConfirmTitle' : 'configResetConfirmTitle')
          const body = tr(t, isDelete ? 'configDeleteConfirmBody' : 'configResetConfirmBody', { name: dialog.name })
          overlays.push(h('div', {
            key: 'confirm-modal',
            className: 'sd-modal-backdrop sd-confirm-backdrop',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) closeConfigConfirm()
            },
          }, h('div', {
            className: 'sd-modal sd-modal-confirm',
            role: 'alertdialog',
            'aria-modal': 'true',
            'aria-label': title,
          },
          h('div', { className: 'sd-modal-head' },
            h('div', { className: 'sd-modal-heading' }, h('h3', { className: 'sd-modal-title' }, title)),
            h('button', {
              type: 'button',
              className: 'sd-modal-close',
              onClick: closeConfigConfirm,
              disabled: dialog.busy,
              'aria-label': tr(t, 'configClose'),
              title: tr(t, 'configClose'),
            }, '×'),
          ),
          h('div', { className: 'sd-modal-body' },
            h('p', { className: 'sd-modal-note' }, body),
            dialog.error ? h('p', { className: 'sd-modal-error', role: 'alert' }, errorText(t, dialog.error)) : null,
          ),
          h('div', { className: 'sd-modal-foot' },
            h('div', { className: 'sd-modal-foot-right' },
              h('button', { type: 'button', className: 'sd-btn sd-confirm-cancel', onClick: closeConfigConfirm, disabled: dialog.busy }, tr(t, 'configCancel')),
              h('button', {
                type: 'button',
                className: 'sd-btn sd-confirm-accept ' + (isDelete ? 'sd-btn-danger' : 'sd-btn-primary'),
                onClick: confirmConfigDestructive,
                disabled: dialog.busy,
              }, dialog.busy
                ? tr(t, isDelete ? 'configDeleting' : 'configResetting')
                : tr(t, isDelete ? 'configDeleteConfirm' : 'configResetConfirm')),
            ),
          ))))
        }
        return overlays
      }

      return h('div', {
        className: 'sd-root',
        ref: rootRef,
        'data-conversation-composer-overlay': '',
        'data-conversation-overscroll': 'none',
        'data-conversation-scroll-anchor': 'none',
      },
        h('style', null, CSS),
        h('div', {
          className: 'sd-shell' + (dragging ? ' sd-resizing' : ''),
          style: { '--sd-left-width': width + 'px' },
        }, sidebar, resizer, detail),
        renderConfigOverlay(),
      )
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'service-deck: dictionaries')
      const t = ctx.locale.bind(NS)
      function ServicesSlot(props) {
        return h(ServiceDeckView, Object.assign({}, props, { key: props.sessionId, t, localeService: ctx.locale }))
      }
      ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: VIEW_ID,
        order: VIEW_ORDER,
        locale: NS,
        label: () => t('viewLabel'),
      }, ServicesSlot))
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      meta: () => ({ stylesheets: {} }),
      __test: Object.freeze({
        NS,
        VIEW_ID,
        VIEW_ORDER,
        API_PATH,
        ServiceDeckView,
        clampWidth,
        stateTone,
        stateLabel,
        groupServices,
        activeState,
        errorText,
        hintKeys,
        dictionaries: { zh, en },
        createAnsiState,
        parseAnsiSegments,
        buildLogParts,
        plainLogParts,
        sanitizeLogFragment,
      }),
    }
  },
})
