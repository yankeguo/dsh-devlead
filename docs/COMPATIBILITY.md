# DSH 兼容性

本项目只支持 DeepSeek Harness 的 **0.3.0-rc.x** 线，验证基线为当前安装版
**`0.3.0-rc.2`**。当前插件发布候选为 **0.5.0-rc.1**（prerelease，npm dist-tag `next`；稳定版
`latest` 保持 `0.4.3`）。`0.2.2-rc.*` 及其更早版本不再支持，也不再保留针对这些版本的运行时分支、
类型兜底或提示文案。本文记录当前兼容范围、0.3 API 迁移结论与验证门禁；历史发布说明与
e2e 证据保留在 `docs/releases/`、`docs/e2e-evidence/`，其中的旧范围不代表当前契约。

## 范围

| 项 | 当前要求 |
| --- | --- |
| DSH | `^0.3.0-rc.2`（插件与 bundle 的 6 个可发布包都声明 `engines.dsh: ^0.3.0-rc.2`；当前验证基线 `0.3.0-rc.2`） |
| DSH peers | 所有 `@deepseek-ai/dsh-*` peer 与 `engines.dsh` 使用同一范围 `^0.3.0-rc.2` |
| 编译依赖 | 根 `devDependencies` 固定 `@deepseek-ai/dsh-*@0.3.0-rc.2`、`@deepseek-ai/cordis@~4.2.0`、`@deepseek-ai/schemastery@~3.20.0`、`zod@4.6.6` |
| Node.js | `^24.22.3 \|\| >=26.13.1`（与 DSH `0.3.0-rc.2` 对齐） |
| 客户端运行时 | React `^19.3.1`；`@types/react@~19.3.1`；测试用 `react-test-renderer@19.3.1` |
| UI 平台 | DSH 桌面端或 `dsh web`；DevLead UI 只渲染在 Web 平台 |
| 默认组合 | `dsh-base` + `dsh-web-app`；无需额外 experimental bundle 即可运行 |
| Agent Teams（可选） | 默认 Web 组合已包含 `agent-team`；自定义 Host 未组合该服务时，显式 `agent_teams: true` 返回 `DEVLEAD_TEAM_UNAVAILABLE` |
| Worktree 隔离（可选） | 需要 profile 组合 DSH 的 experimental worktree/forge 服务；默认关闭并如实上报 `unavailable` |

`engines.dsh` 是 DSH loader 的唯一准入判定；peer 范围供 profile 的 pnpm 检查使用。不要精确锁
单个 DSH 版本，也不要恢复旧范围。根 `package.json` 为 private，只声明 `engines.node`。

## 0.3 契约与迁移结论

### Session 与记录 API

- Session 的创建/恢复统一走 `ctx.sessionData`（`@deepseek-ai/dsh-session-data`）与
  `ctx.sessions.prepare(data, { mode })`，随后 `enter`/`announce`；旧的
  `SessionStore.create`/`fork` 已移除。
- 实验性 plugin record API（`appendPluginRecord` / `pluginRecordOf`）已从
  `@deepseek-ai/dsh-session` 迁到 **`@deepseek-ai/dsh-session-store`**，仍是 experimental、
  调用方受限的扩展点。`record-api.ts` 的能力探测与显式降级保留，但不是旧 DSH 版本兼容层。
- `agent/inbox/spliced` 等事件声明仍按 DSH 0.3 的 `SessionEventMap` 类型合并；`Session.snapshotEvents()`
  仅作为受控的只读/测试兼容入口保留（见 `docs/DESIGN.md`），新代码优先使用 projection 或
  `readEvents`。

### Projection 与缓存

- `ProjectionDefinition.stateSchema` 使用 **zod 4.6.6** 的类型，与 DSH 0.3 的
  `@deepseek-ai/dsh-session-projection` 对齐。projection 通过
  `ctx.sessionProjections.register(...)` 注册，句柄使用 `stateOf`/`readerFor`/`dispose`。
- 冷启动/全局占用的零 I/O 预筛统一调用
  `ctx.sessionProjections.getProjectionsFromCache(header, ['devLead'])`，由 `sessionData`
  提供持久化状态缓存；不再读取旧的 `sessionProjectionCache.cachedSnapshot`。
- `sessionProjectionCache` 只作为可选的即时 checkpoint 写入能力探测
  （`write(session)`）。查询失败、缓存缺失或状态不可解码都按 `unknown` 交给精确日志 fold，
  不把“未知”误判为不活跃。

### 模型目录与 Agent Teams

- `devlead_list_models` 通过 Host 的 **`ctx.modelController.catalog()`** 读取部署级模型目录；
  不再调用已移除的 `sessionController.modelCatalog()`。创建时选择模型仍只写子 Agent 的
  `Agent.model.select`，不修改 profile 默认模型。
- `agent_teams: true` 在默认 0.3 Web 组合可用；检测逻辑只按当前 Host 是否组合
  `agentTeams` 服务判定。错误文案与工具引导不再声明或分支某个旧 DSH 版本；Host 未组合该
  服务时仍以 `DEVLEAD_TEAM_UNAVAILABLE` fail-fast。

### 工具与可见性

- DSH 0.3 移除了 `defineTool(..., { when })` 与 `ctx.tools.resolve()`/`ResolvedToolSet`。
  DevLead 工具改为注册到 **`AgentToolRegistry`**（`@deepseek-ai/dsh-tools/pipeline`），通过
  `ctx.tools.include(...)` 加入插件作用域，并按 Agent 用 `set(agent, names)` 精确授予：
  enabled lead 获得 17 个主工具，受关注的子 Session 只获得 `devlead_report`。
- 授予以 `agent/created`/`agent/disposed` 与 DevLead 的 `devLead`/`devLeadMode`/`devLeadWatch`
  projection 变化为触发；projection 变化在微任务中合并同步，确保 DevLead 服务的
  `session/event` 监听器先更新 hub watch 索引后再计算每 Agent 的工具集。
- `devlead:policy`、`devlead:board-policy`、`devlead:report-policy` 等系统提示章节仍由
  `systemPrompt.section` 按 Agent 状态提供。E2E probe 使用 `ToolStep.capture(ctx.tools, agent)`
  的 `declarations` 观察步骤可见工具，并把 `toolStep` 传给 `systemPrompt.assemble` /
  `ctx.tools.execute`。

### 浏览器与模块表

- 客户端从 **React 19.3.1** 的共享运行时取 `react`/`react/jsx-runtime`；`SessionStatusSnapshot`
  与 `useSessionStatus` 的类型来自 **`@deepseek-ai/dsh-client-ui-session-status/client`**。
- `dsh.client.inject` 列出 `@deepseek-ai/dsh-client-ui-session-status`；客户端 Cordis
  `inject` 增加 `uiSession` 与 `uiSession.sessionStatus`，因此状态插件卸载/重载时本 UI 会同步
  重载。对 `ui-slots`、`ui-primitives`、`ui-dockkit` 的值导入统一使用 0.3 推荐的 `/client`
  入口。
- `scripts/client-externals.mjs` 对齐 DSH 0.3.0-rc.2 的浏览器共享模块基线：外壳静态模块
  `@deepseek-ai/cordis`、`zod`、`@deepseek-ai/dsh-client-store`；`ui-react` 提供的
  `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@tanstack/react-virtual`；
  以及 immediate row 的 `ui-slots`/`ui-primitives`/`ui-dockkit` `/client` 入口。
- 看板/Host 行为与持久格式不变：`statePath`（默认 `.dsh/devlead`）仍是 workspace-relative
  目录；`board.json`、notes `index.json` 与既有 DevLead record 无需迁移。`boardPath`、
  `workspaceModels` 等旧插件配置/工具契约仍不进本兼容面。

## 能力矩阵

| 能力 | DSH 0.3.0-rc.2 | DevLead 行为 |
| --- | --- | --- |
| Host Services / Session / Agent APIs | 默认组合提供 | 核心模式、通知、看板与命令正常运行 |
| `agent-team` | 默认 Web 组合提供 | `agent_teams: true/false/省略` 分别应用、记录与保持默认 |
| experimental worktree / forge | 默认不组合 | `devlead_create_session` 报 `unavailable` 并仍创建共享 checkout 的 Session；显式隔离需要 Host 组合实验服务 |
| Session projection cache | 取决于 Host 的 Session data provider | 有则用 `getProjectionsFromCache` 预筛与可选 eager `write`；无则按 `unknown` 精确回退 |
| `modelController` | `settings-controller` 提供 | `devlead_list_models` 可读；缺失时返回 `DEVLEAD_SESSION_UNAVAILABLE` 并可回退创建不指定模型 |
| Agent preset roster | 默认提供 | `devlead_list_agent_presets` 读取并对无效项降级 |
| DSH 0.2.x | **不支持** | loader 按 `engines.dsh: ^0.3.0-rc.2` 跳过；源码不保留旧版本分支 |

## 升级门禁

1. 核对安装版 DSH 版本（`dsh --version` / `Runtime.getVersion`）；当前基线为 `0.3.0-rc.2`。
2. 升级 DSH 时同步更新根 `devDependencies` 的精确版本、6 个包的 `engines.dsh` 与
   `@deepseek-ai/dsh-*` peers（保持 `^0.3.0-rc.2` 或按新目标更新为同一条范围），以及
   `cordis`/`schemastery`/React/zod/Node engines；不要重新引入旧版本兼容分支。
3. 核对 DSH 0.3 API 面：`@deepseek-ai/dsh-tools/pipeline` 的 `AgentToolRegistry`/`ToolStep`、
   `@deepseek-ai/dsh-session-store` 的 plugin record 导出、
   `sessionProjections.getProjectionsFromCache`、`modelController.catalog`、`ui-react`/
   `ui-session-status` 客户端入口与 `scripts/client-externals.mjs` 基线。
4. 运行门禁并留档：
   - `pnpm typecheck`
   - `pnpm test`（当前基线 1904 tests）
   - `pnpm build`
   - `pnpm check:packages`
   - `pnpm e2e`（真实 DSH `0.3.0-rc.2`，patch/installed 两种加载流；完整 244/244，
     `--no-worktree` 220/220，3 条无凭据模型选择检查按 SKIP 如实报告）
5. 行为/兼容性变化同步更新 `README.md`、`README.zh.md`、本文件与 `docs/DESIGN.md`；
   `docs/releases/` 与 `docs/e2e-evidence/` 只追加新记录，不改写历史事实。

当前基线验证（2026-12-14，安装版 DSH `0.3.0-rc.2`，插件候选 `0.5.0-rc.1`）：`pnpm verify` 通过；
`pnpm check:packages` 通过；真实 E2E `--flow patch` 与 `--flow installed` 完整 5 阶段各
**244/244** 通过（各 241 PASS + 3 条无凭据模型选择 SKIP），`pnpm e2e --no-worktree`
**220/220** 通过。E2E 入口现在显式要求
`semver.satisfies(version, '^0.3.0-rc.2', { includePrerelease: true })`，旧的逐 rc 兼容
recipe 与版本自适应断言已删除。
