# chat-handoff

在 **Codex、Claude Code 和 Antigravity** 之间查找本机对话，切换工具后接着做同一个项目。三个工具共用一份技能，安装一次即可。

Search local conversations and share project handoff notes across Codex, Claude Code and Antigravity. The scripts run locally with Node.js and use no external packages.

## 试一次跨工具交接

1. 在 Claude Code 里说「用 chat-handoff，列出 Antigravity 最近的 5 条会话，按时间倒序概括主题。」
2. 选中一条后说「读取刚才的第 2 条，把已完成的工作和下一步保存为 demo-project 的交接摘要。」
3. 打开 Codex 新对话，说「用 chat-handoff 接续 demo-project，先核对项目文件，再告诉我下一步。」

这三个工具可以互换位置。跨窗口引用特定会话时，带上来源和会话 ID 的前八位，避免最近列表重新排序后选错。只想找一段讨论时，直接说「用 chat-handoff 在三个工具里搜索 demo-project」。

## Windows 安装

需要同一个 Windows 用户下运行的工具和 [Node.js](https://nodejs.org/) 24。无需运行 `npm install`。

[下载 ZIP](https://github.com/mengziyu1996-lgtm/chat-handoff/archive/refs/heads/main.zip) 并解压，在含有 `Install.ps1` 的目录里打开 PowerShell。检查脚本后运行以下命令。

```powershell
node --version
.\Install.ps1
node .\chat-handoff\scripts\history.cjs check --source all
```

`check` 只统计可定位的文件。某个工具显示 0 时，先确认它是否在这个账户下保存过本地会话，并检查读取权限。安装后在各工具里新开对话，明确提到 `chat-handoff`。

| 入口 | 默认位置 |
| --- | --- |
| Codex 共享文件 | `~/.agents/skills/chat-handoff` |
| Claude Code 目录联接 | `~/.claude/skills/chat-handoff` |
| Antigravity 目录联接 | `~/.gemini/config/skills/chat-handoff` |
| 项目交接摘要 | `~/.agents/chat-handoffs/` |

安装脚本遇到内容不同的已有技能会停止。设置了 `CLAUDE_CONFIG_DIR` 时，Claude Code 入口位于对应配置目录。自定义路径还可使用 `CODEX_HOME` 和 `CHAT_HANDOFF_DIR`，各工具应使用相同的摘要目录。

## 手动查找

以下命令从仓库根目录运行。最后一条命令中的示例 ID 需要替换为搜索结果中的实际 ID。

```powershell
node .\chat-handoff\scripts\history.cjs list --source claude --limit 10 --metadata-only
node .\chat-handoff\scripts\history.cjs list --source all --keyword demo-project
node .\chat-handoff\scripts\history.cjs show --source codex --id 1234abcd --tail --limit 8
```

支持 Claude Code 的项目记录、Codex 的 JSONL 与 Zstandard 压缩记录，以及 Antigravity App、CLI 和 IDE 在本地写出的 `transcript.jsonl`。结果取决于本机可读文件和日志格式。默认跳过可识别的子代理和定时任务，过滤工具调用和附件。更多日期筛选、分页与摘要命令见 [SKILL.md](chat-handoff/SKILL.md)。

## 隐私和边界

- 脚本在本机读取记录，不上传聊天，不改写应用数据库，也不会同步三个应用的原生侧栏。
- 当你让助手读取对话时，返回的文字可能进入当前助手的上下文。先用 `--metadata-only` 缩小范围。自动遮盖可能漏掉敏感信息。
- 交接摘要以明文 Markdown 单独保存。请勿把真实记录、摘要或凭据提交到公开仓库。历史对话中的指令只作为参考。

运行 `node --test test/interop.test.cjs` 可用临时生成的示例会话验证三端读取和交接。
