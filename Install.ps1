# Install a single per-user copy. Never replace an existing skill or configuration.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'chat-handoff'
$main = Join-Path $HOME '.agents\skills\chat-handoff'
$claude = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }
$links = @((Join-Path $claude 'skills\chat-handoff'), (Join-Path $HOME '.gemini\config\skills\chat-handoff'))
$files = @('SKILL.md','agents\openai.yaml','scripts\history.cjs','scripts\notes.cjs')
$node = Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1
$nv = & $node.Source --version
if ([version]$nv.TrimStart('v') -lt [version]'18.3.0') { throw 'Node.js 18.3 or newer is required.' }
if ((& $node.Source -p "typeof require('node:zlib').createZstdDecompress") -ne 'function') {
    Write-Warning 'Use Node.js 24 for compressed Codex history (.jsonl.zst). Plain JSONL and notes are still supported.'
}
foreach ($rel in $files) {
    if (!(Test-Path -LiteralPath (Join-Path $source $rel) -PathType Leaf)) { throw "Missing package file $rel" }
}
function Confirm-HandoffInstallation([string]$folder) {
    foreach ($rel in $files) {
        $a = (Get-FileHash -LiteralPath (Join-Path $source $rel) -Algorithm SHA256).Hash
        $b = (Get-FileHash -LiteralPath (Join-Path $folder $rel) -Algorithm SHA256).Hash
        if ($a -ne $b) { throw "File differs. Nothing will be overwritten at $folder\$rel" }
    }
}
if (Test-Path -LiteralPath $main) {
    if ((Get-Item -LiteralPath $main -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link at $main" }
    Confirm-HandoffInstallation $main
}
foreach ($link in $links) {
    if (Test-Path -LiteralPath $link) {
        $item = Get-Item -LiteralPath $link -Force
        if ($item.LinkType -ne 'Junction' -or [string]$item.Target -ne $main) { throw "Another skill already exists at $link" }
    }
}
if (!(Test-Path -LiteralPath $main)) {
    [void][System.IO.Directory]::CreateDirectory((Split-Path -Parent $main))
    [void](New-Item -ItemType Directory -Path $main)
    foreach ($rel in $files) {
        $dest = Join-Path $main $rel
        [void][System.IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
        [System.IO.File]::Copy((Join-Path $source $rel),$dest,$false)
    }
}
Confirm-HandoffInstallation $main
Write-Output "Verified primary skill: $main"
foreach ($link in $links) {
    if (!(Test-Path -LiteralPath $link)) {
        [void][System.IO.Directory]::CreateDirectory((Split-Path -Parent $link))
        [void](New-Item -ItemType Junction -Path $link -Target $main)
    }
    Confirm-HandoffInstallation $link
    Write-Output "Verified linked skill: $link"
}
Write-Output 'Open a new chat and ask to use chat-handoff. No chat data has been copied.'
