/* global window, document, fetch, AbortController */
// DSH loads this prebuilt browser entry from the package's ./client export.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-service-deck',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useId, useRef, useState } = React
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
.sd-root { height: 100%; width: 100%; min-height: 0; overflow: hidden; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-size: 13px; line-height: 1.45; }
.sd-root * { box-sizing: border-box; }
.sd-shell { display: grid; grid-template-columns: minmax(180px, var(--sd-left-width, 292px)) 7px minmax(0, 1fr); height: 100%; min-height: 0; color: var(--dsw-alias-label-primary); }
.sd-sidebar { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 10px 2px 0 10px; }
.sd-side-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 3px 0 4px; }
.sd-side-title { min-width: 0; }
.sd-heading { margin: 0; font-size: 16px; line-height: 1.25; font-weight: 650; letter-spacing: 0.01em; }
.sd-subtitle { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-icon-button { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); width: 30px; height: 30px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; cursor: pointer; }
.sd-icon-button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.sd-icon-button:disabled { opacity: 0.55; cursor: default; }
.sd-root button:focus-visible, .sd-root [tabindex]:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.sd-workspace { margin: 8px 3px 0 4px; padding-bottom: 8px; border-bottom: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-summary { padding: 8px 4px 4px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.sd-scan-notes { margin: 0 4px 6px; padding: 0; list-style: none; color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.45; }
.sd-scan-notes li { margin: 1px 0; }
.sd-tree { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 1px 12px 0; }
.sd-group { margin-top: 6px; }
.sd-group-head { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); width: 100%; display: flex; align-items: center; gap: 5px; text-align: left; padding: 5px 4px 4px 2px; border-radius: 6px; cursor: pointer; font: inherit; font-size: 11px; font-weight: 600; }
.sd-group-head:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sd-group-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-group-count { flex: none; font-weight: 500; opacity: 0.7; }
.sd-group-items { display: flex; flex-direction: column; gap: 2px; }
.sd-service { appearance: none; width: 100%; display: block; text-align: left; border: 1px solid transparent; border-radius: 8px; background: transparent; color: inherit; padding: 7px 8px 7px 9px; cursor: pointer; font: inherit; }
.sd-service:hover { background: var(--dsw-alias-bg-layer-2); }
.sd-service.sd-service-selected { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 34%, transparent); }
.sd-service-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; }
.sd-service-path { margin-top: 1px; color: var(--dsw-alias-label-secondary); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-service-state { margin-top: 4px; }
.sd-status { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.sd-status-success { color: var(--dsw-alias-state-success-primary); }
.sd-status-warn { color: var(--dsw-alias-state-warn-primary); }
.sd-status-error { color: var(--dsw-alias-state-error-primary); }
.sd-status-idle { color: var(--dsw-alias-label-secondary); }
.sd-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex: none; background: currentColor; }
.sd-resizer { width: 7px; cursor: col-resize; touch-action: none; position: relative; outline-offset: -3px; }
.sd-resizer::before { content: ''; position: absolute; top: 10px; bottom: 10px; left: 3px; width: 1px; background: var(--dsw-alias-border-l1); }
.sd-resizer:hover::before, .sd-resizer:focus-visible::before, .sd-resizing .sd-resizer::before { width: 2px; left: 2px; background: var(--dsw-alias-brand-primary); }
.sd-resizing .sd-sidebar, .sd-resizing .sd-detail { user-select: none; }
.sd-detail { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 10px 12px 12px 5px; overflow: hidden; }
.sd-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.sd-detail-title-wrap { min-width: 0; flex: 1 1 180px; }
.sd-detail-kicker { display: flex; align-items: center; gap: 7px; min-width: 0; flex-wrap: wrap; }
.sd-tech-badge { display: inline-flex; align-items: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 999px; padding: 1px 7px; font-size: 10px; font-weight: 650; color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.sd-removed-badge { display: inline-flex; align-items: center; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent); border-radius: 999px; padding: 0 7px; font-size: 10px; font-weight: 650; color: var(--dsw-alias-state-warn-primary); }
.sd-detail-name { margin: 0; min-width: 0; font-size: 15px; line-height: 1.35; font-weight: 650; overflow-wrap: anywhere; }
.sd-detail-path { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; overflow-wrap: anywhere; }
.sd-actions { display: flex; align-items: center; gap: 5px; flex: 0 1 auto; flex-wrap: wrap; }
.sd-btn { appearance: none; font: inherit; font-size: 11.5px; font-weight: 550; min-height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; line-height: 1; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 7px; cursor: pointer; }
.sd-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.sd-btn:disabled { opacity: 0.45; cursor: default; }
.sd-btn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.sd-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); filter: brightness(1.05); }
.sd-btn-quiet { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.sd-btn-quiet:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.sd-toggle { appearance: none; display: inline-flex; align-items: center; gap: 5px; min-height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer; }
.sd-toggle:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.sd-toggle.is-on { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); color: var(--dsw-alias-brand-primary); }
.sd-follow-mark { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.45; }
.sd-toggle.is-on .sd-follow-mark { opacity: 1; }
.sd-command { margin: 9px 0 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); overflow: hidden; flex: none; }
.sd-command-label { margin: 0 0 4px; color: var(--dsw-alias-label-secondary); font-size: 10.5px; font-weight: 600; }
.sd-command code { display: block; max-height: 86px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; color: var(--dsw-alias-label-primary); }
.sd-command-hint { margin: 5px 0 0; color: var(--dsw-alias-label-secondary); font-size: 10.5px; }
.sd-hint-list { display: flex; flex-wrap: wrap; gap: 4px 6px; margin: 6px 0 0; padding: 0; list-style: none; }
.sd-hint-list li { border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; padding: 2px 6px; color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.4; }
.sd-alert { margin: 8px 0 0; padding: 7px 9px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); border-radius: 8px; color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); font-size: 11.5px; overflow-wrap: anywhere; }
.sd-alert-warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 42%, transparent); color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); }
.sd-state-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 7px; min-height: 20px; padding: 0 1px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sd-state-line .sd-status { font-size: 11px; }
.sd-inline-note { font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.sd-detail-spacer { flex: 1 1 auto; min-height: 8px; }
.sd-log-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 0 1px 5px; flex: none; }
.sd-log-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 7px; min-width: 0; }
.sd-log-title strong { font-size: 12px; font-weight: 620; }
.sd-log-stats { color: var(--dsw-alias-label-secondary); font-size: 10.5px; }
.sd-log-controls { display: flex; align-items: center; gap: 3px; margin-left: auto; }
.sd-log-viewport { flex: 1 1 190px; min-height: 130px; overflow: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.55; tab-size: 2; }
.sd-log-line { display: grid; grid-template-columns: 31px minmax(0, 1fr); column-gap: 8px; padding: 1px 9px; align-items: start; }
.sd-log-line:first-child { padding-top: 7px; }
.sd-log-line:last-child { padding-bottom: 7px; }
.sd-log-stream { color: var(--dsw-alias-label-secondary); opacity: 0.72; user-select: none; font-size: 9.5px; letter-spacing: 0.02em; padding-top: 2px; }
.sd-log-text { color: var(--dsw-alias-label-primary); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.sd-log-stderr .sd-log-stream, .sd-log-stderr .sd-log-text { color: var(--dsw-alias-state-error-primary); }
.sd-log-system .sd-log-stream, .sd-log-system .sd-log-text { color: var(--dsw-alias-label-secondary); }
.sd-log-empty { display: flex; align-items: center; justify-content: center; min-height: 130px; padding: 18px; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 11.5px; text-align: center; }
.sd-log-foot { margin-top: 5px; color: var(--dsw-alias-label-secondary); font-size: 10px; padding: 0 1px; flex: none; }
.sd-none { flex: 1 1 auto; min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 22px; text-align: center; color: var(--dsw-alias-label-secondary); }
.sd-none strong { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 600; margin-bottom: 4px; }
.sd-side-message { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px 16px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.65; }
.sd-side-message strong { color: var(--dsw-alias-label-primary); font-size: 13px; margin-bottom: 5px; }
.sd-side-message p { margin: 0 0 8px; max-width: 250px; }
.sd-inline-error { margin: 6px 3px 0; padding: 6px 8px; border-radius: 7px; color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); font-size: 11px; overflow-wrap: anywhere; }
.sd-spinner { width: 15px; height: 15px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: sd-rotate 0.9s linear infinite; margin-bottom: 8px; }
.sd-spin { animation: sd-rotate 0.9s linear infinite; }
.sd-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@keyframes sd-rotate { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sd-spinner, .sd-spin { animation: none; } }
@media (max-width: 640px) { .sd-shell { grid-template-columns: minmax(148px, 42%) 0 minmax(0, 1fr); } .sd-resizer { display: none; } .sd-sidebar { padding-left: 7px; } .sd-detail { padding-right: 8px; padding-left: 6px; } .sd-actions { width: 100%; } }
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
      const logViewportRef = useRef(null)
      const resizeStartRef = useRef(null)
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
        if (!follow || logOwnerId !== selectedId) return
        const viewport = logViewportRef.current
        if (viewport) viewport.scrollTop = viewport.scrollHeight
      }, [logs, follow, selectedId, logOwnerId])

      useEffect(() => {
        setLogs([])
        setLogOwnerId(null)
        setLogMeta(DEFAULT_LOG_META)
        setActionError(null)
        setPollError(null)
      }, [selectedId])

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

      const services = catalog ? catalog.services : []
      const groups = groupServices(services)
      const selected = services.find((service) => service.id === selectedId) || null
      const selectedState = selected ? (states[selected.id] || { status: 'idle', phase: null }) : null
      const selectedActive = activeState(selectedState)
      const busy = Boolean(actionPending)
      const removed = Boolean(selected && selected.removed)
      const missing = selected && selected.missingTools && selected.missingTools.length > 0
      const selectedStatus = selectedState && selectedState.status ? selectedState.status : 'idle'
      const canStart = Boolean(selected) && !busy && !removed && !selectedActive && !missing
      const canStop = Boolean(selected) && !busy && selectedActive
      const canRestart = Boolean(selected) && !busy && !removed && !missing && (selectedStatus === 'running' || selectedStatus === 'starting' || selectedStatus === 'exited' || selectedStatus === 'stopped')
      const visibleLogs = logOwnerId === selectedId ? logs : []
      const visibleLogMeta = logOwnerId === selectedId ? logMeta : DEFAULT_LOG_META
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
            h('p', { className: 'sd-subtitle' }, tr(t, 'subtitle')),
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
        catalog && services.length > 0 ? h('div', { className: 'sd-tree', role: 'navigation', 'aria-label': tr(t, 'treeLabel') },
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
                  return h('button', {
                    key: service.id,
                    type: 'button',
                    className: 'sd-service' + (isSelected ? ' sd-service-selected' : ''),
                    onClick: () => selectService(service.id),
                    'aria-current': isSelected ? 'true' : undefined,
                    'aria-label': service.name,
                  },
                  h('div', { className: 'sd-service-name', title: service.name }, service.name),
                  h('div', { className: 'sd-service-path', title: service.relativePath }, service.relativePath),
                  h('div', { className: 'sd-service-state' },
                    h('span', { className: 'sd-status sd-status-' + tone },
                      h('span', { className: 'sd-dot', 'aria-hidden': 'true' }),
                      stateLabel(t, state),
                    ),
                  ),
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
          missing ? h('div', { className: 'sd-alert sd-alert-warn', role: 'alert' },
            tr(t, 'missingTools', { tools: selected.missingTools.join('、') }),
          ) : null,
          visibleActionError ? h('div', { className: 'sd-alert', role: 'alert' }, errorText(t, visibleActionError)) : null,
          visiblePollError ? h('div', { className: 'sd-alert sd-alert-warn', role: 'status' }, errorText(t, visiblePollError)) : null,
          h('div', { className: 'sd-command' },
            h('p', { className: 'sd-command-label' }, tr(t, 'command')),
            h('code', null, selected.command),
            h('p', { className: 'sd-command-hint' }, tr(t, 'commandHint')),
          ),
          selected.hints && selected.hints.length > 0 ? h('ul', { className: 'sd-hint-list', 'aria-label': tr(t, 'hints') },
            selected.hints.map((hint) => h('li', { key: hint }, hintKeys[hint] ? tr(t, hintKeys[hint]) : hint)),
          ) : null,
          h('div', { className: 'sd-detail-spacer' }),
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
                onClick: () => setFollow((value) => !value),
              }, h('span', { className: 'sd-follow-mark', 'aria-hidden': 'true' }), tr(t, 'follow')),
              h('button', {
                type: 'button',
                className: 'sd-btn sd-btn-quiet',
                onClick: () => act('clear'),
                disabled: busy,
              }, tr(t, 'clear')),
            ),
          ),
          h('div', {
            className: 'sd-log-viewport',
            ref: logViewportRef,
            role: 'region',
            'aria-label': tr(t, 'logTitle'),
            tabIndex: 0,
            onScroll: handleLogScroll,
          },
          visibleLogs.length === 0
            ? h('div', { className: 'sd-log-empty' }, tr(t, 'logEmpty'))
            : visibleLogs.map((entry) => h('div', { key: entry.seq, className: 'sd-log-line sd-log-' + entry.stream },
              h('span', { className: 'sd-log-stream', 'aria-label': streamLabel(entry.stream), title: streamLabel(entry.stream) }, STREAM_SHORT[entry.stream] || 'SYS'),
              h('span', { className: 'sd-log-text' }, (entry.text === '' ? '\u00A0' : entry.text) + (entry.truncated ? ' …' : '')),
            )),
          ),
          h('div', { className: 'sd-log-foot' },
            tr(t, 'logLimit', { entries: logLimit.entries || DEFAULT_LIMIT.entries, kb }),
            visibleLogMeta.dropped > 0 ? ' · ' + tr(t, 'logDropped', { count: visibleLogMeta.dropped }) : '',
          ),
        )
      }

      return h('div', { className: 'sd-root' },
        h('style', null, CSS),
        h('div', {
          className: 'sd-shell' + (dragging ? ' sd-resizing' : ''),
          style: { '--sd-left-width': width + 'px' },
        }, sidebar, resizer, detail),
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
      }),
    }
  },
})
