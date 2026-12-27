$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
Push-Location $repo
try {
    if (Test-NetConnection -ComputerName 127.0.0.1 -Port 7897 -InformationLevel Quiet) {
        $env:HTTP_PROXY = 'http://127.0.0.1:7897'
        $env:HTTPS_PROXY = 'http://127.0.0.1:7897'
        Write-Host '[sync] 使用本地代理 http://127.0.0.1:7897'
    }
    Write-Host '[1/5] 拉取 syncshio/kano-plugins 官方最新提交...'
    git fetch upstream
    Write-Host '[2/5] 合并官方 main 到当前分支...'
    git merge upstream/main --no-edit
    Write-Host '[3/5] 同步依赖并构建全部插件...'
    npm install
    npm run check
    npm run build
    Write-Host '[4/5] 重新打包专属插件 .tgz...'
    $outDir = Join-Path $repo 'releases'
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    foreach ($pkg in @('sd-webui', 'civitai-red', 'sillytavern', 'ollama', 'mobile-gateway', 'cherry-studio')) {
        $pkgDir = Join-Path $repo "packages\$pkg"
        Push-Location $pkgDir
        try {
            npx kano-plugin pack
            Move-Item (Join-Path $pkgDir '*.tgz') $outDir -Force
        } finally {
            Pop-Location
        }
    }
    Write-Host '[5/5] 推送到你的 GitHub Fork (origin)...'
    git push origin main
    Write-Host '[完成] 已同步官方更新并重新构建！如在 Kano 里已链接本地目录，插件会自动热重载。'
} finally {
    Pop-Location
}
