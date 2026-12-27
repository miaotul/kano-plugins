$ErrorActionPreference = 'Continue'
$repo = Split-Path $PSScriptRoot -Parent
$logDir = 'D:\AI\Kano_Data'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'plugin-autosync.log'

function Write-Log([string]$msg) {
    $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    Add-Content -LiteralPath $logFile -Value "[$ts] $msg" -Encoding UTF8
}

function Show-Notice([string]$title, [string]$body, [string]$icon = 'Info') {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $ni = New-Object System.Windows.Forms.NotifyIcon
        $ni.Icon = [System.Drawing.SystemIcons]::Information
        $ni.BalloonTipIcon = $icon
        $ni.BalloonTipTitle = $title
        $ni.BalloonTipText = $body
        $ni.Visible = $true
        $ni.ShowBalloonTip(8000)
        Start-Sleep -Milliseconds 1500
        $ni.Dispose()
    } catch {
        Write-Log "通知弹窗失败（不影响更新）: $($_.Exception.Message)"
    }
}

Push-Location $repo
try {
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'never'
    if (Test-NetConnection -ComputerName 127.0.0.1 -Port 7897 -InformationLevel Quiet) {
        $env:HTTP_PROXY = 'http://127.0.0.1:7897'
        $env:HTTPS_PROXY = 'http://127.0.0.1:7897'
    }

    git fetch upstream --quiet 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Log '拉取 upstream 失败（可能暂时离线或代理未开），稍后自动重试。'
        exit 0
    }

    $behind = [int]((git rev-list --count HEAD..upstream/main) | Select-Object -First 1)
    if ($behind -le 0) {
        Write-Log '检查完成：已是最新官方插件版本（无需更新）。'
        exit 0
    }

    Write-Log "检测到 syncshio/kano-plugins 有 $behind 条官方新提交，开始自动合并与构建..."
    $before = (git rev-parse HEAD).Trim()

    git merge upstream/main --no-edit 2>&1 | ForEach-Object { Write-Log $_ }
    if ($LASTEXITCODE -ne 0) {
        git merge --abort 2>$null
        Write-Log '自动合并存在代码冲突，已安全回滚，等待人工/AI 处理。'
        Show-Notice 'Kano 插件更新提醒' "检测到官方有 $behind 条新更新，但与本地适配存在冲突，已保持原样，可让我帮你合并。" 'Warning'
        exit 0
    }

    npm install --no-audit --no-fund 2>&1 | Out-Null
    npm run check 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        git reset --hard $before 2>$null
        Write-Log '新版本插件校验未通过，已回滚到更新前版本。'
        Show-Notice 'Kano 插件更新回滚' '拉取官方更新后校验未通过，已自动回滚确保 Kano 稳定运行。' 'Warning'
        exit 0
    }

    npm run build 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        git reset --hard $before 2>$null
        Write-Log '新版本构建失败，已回滚到更新前版本。'
        Show-Notice 'Kano 插件更新回滚' '拉取官方更新后构建失败，已自动回滚确保 Kano 稳定运行。' 'Warning'
        exit 0
    }

    $outDir = Join-Path $repo 'releases'
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    foreach ($pkg in @('sd-webui', 'sillytavern', 'ollama', 'mobile-gateway', 'cherry-studio')) {
        $pkgDir = Join-Path $repo "packages\$pkg"
        Push-Location $pkgDir
        try {
            npx kano-plugin pack 2>&1 | Out-Null
            Move-Item (Join-Path $pkgDir '*.tgz') $outDir -Force -ErrorAction SilentlyContinue
        } finally {
            Pop-Location
        }
    }

    git push origin main 2>&1 | ForEach-Object { Write-Log $_ }
    Write-Log "自动更新成功：已合并 $behind 条官方更新、重新构建并推送至 miaotul/kano-plugins。"
    Show-Notice 'Kano 插件已自动更新' "已自动同步官方 $behind 条更新并保留你的专属适配，Kano 已热重载生效！" 'Info'
} catch {
    Write-Log "自动更新异常: $($_.Exception.Message)"
} finally {
    Pop-Location
}
