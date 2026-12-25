# Nodelux 探针安装脚本 - Windows（作者：草丛）
# 用法（和后台生成的命令一致）：
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm '<面板>/nodelux/install-nodelux-agent.ps1' | iex; Install-NodeluxAgent -RegistrationKey '<安装授权>' -ServerUrl '<面板地址>' -Mode 'active-report'"
#   卸载：powershell -NoProfile -ExecutionPolicy Bypass -Command "irm '<面板>/nodelux/install-nodelux-agent.ps1' | iex; Uninstall-NodeluxAgent"
# 默认装在当前用户下、登录后运行；开机未登录也要运行：以管理员打开 PowerShell，先 $env:NODELUX_INSTALL_SCOPE = 'System'
# 只支持 x86_64。

$ErrorActionPreference = 'Stop'
$script:NodeluxTask = 'Nodelux Agent'

function Write-NodeluxInfo([string]$Message) { Write-Host "[nodelux] $Message" -ForegroundColor Green }
function Write-NodeluxWarn([string]$Message) { Write-Host "[nodelux] $Message" -ForegroundColor Yellow }

function Test-NodeluxAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    return (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-NodeluxDirs([bool]$System) {
    if ($System) { $base = Join-Path $env:ProgramData 'Nodelux' } else { $base = Join-Path $env:LOCALAPPDATA 'Nodelux' }
    return @{ Base = $base; Exe = (Join-Path $base 'nodelux-agent.exe'); Config = (Join-Path $base 'agent.json'); Log = (Join-Path $base 'agent.log') }
}

function Stop-NodeluxAgent {
    foreach ($t in @($script:NodeluxTask)) {
        try { Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue } catch { }
    }
    Get-Process -Name 'nodelux-agent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

# 系统级探针以 SYSTEM 运行：程序目录只许 SYSTEM 和管理员读写，普通用户放不进文件，也读不到通信密钥
function Protect-NodeluxDir($Dirs) {
    Stop-NodeluxAgent
    & icacls.exe $Dirs.Base /setowner '*S-1-5-32-544' /T /C /Q | Out-Null
    & icacls.exe $Dirs.Base /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "设置目录权限失败：$($Dirs.Base)" }
    Get-ChildItem -Force $Dirs.Base | Where-Object { $_.Name -notin @('agent.json', 'agent.log') } | Remove-Item -Recurse -Force
    foreach ($f in @($Dirs.Config, $Dirs.Log)) {
        if (Test-Path $f) { & icacls.exe $f /reset /Q | Out-Null }
    }
}

function Install-NodeluxAgent {
    param(
        [Parameter(Mandatory = $true)][string]$RegistrationKey,
        [Parameter(Mandatory = $true)][string]$ServerUrl,
        [ValidateSet('active-report', 'active', 'passive')][string]$Mode = 'passive',
        [ValidateRange(1, 65535)][int]$Port = 9999
    )
    if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
        throw '暂只支持 64 位 x86 的 Windows（x86_64）'
    }
    $system = ($env:NODELUX_INSTALL_SCOPE -eq 'System')
    if ($system -and -not (Test-NodeluxAdmin)) {
        throw '系统级安装要以管理员身份打开 PowerShell（或去掉 NODELUX_INSTALL_SCOPE 装在当前用户下）'
    }
    $ServerUrl = $ServerUrl.Trim().TrimEnd('/')
    if ($ServerUrl -notmatch '^https?://') { throw "面板地址要以 http:// 或 https:// 开头：$ServerUrl" }
    $listen = 0
    if ($Mode -eq 'passive') { $listen = $Port }
    $d = Get-NodeluxDirs $system
    New-Item -ItemType Directory -Force -Path $d.Base | Out-Null
    if ($system) { Protect-NodeluxDir $d }

    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $tmp = "$($d.Exe).download"
    if ($env:NODELUX_AGENT_FILE) {
        if (-not (Test-Path $env:NODELUX_AGENT_FILE)) { throw "找不到探针文件：$($env:NODELUX_AGENT_FILE)" }
        Write-NodeluxInfo "使用本机探针文件：$($env:NODELUX_AGENT_FILE)"
        Copy-Item -Force $env:NODELUX_AGENT_FILE $tmp
    } else {
        Write-NodeluxInfo '下载探针 windows-amd64 ...'
        try {
            Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/nodelux/agent/nodelux-agent-windows-amd64.exe" -OutFile $tmp
        } catch {
            throw "下载失败：$($_.Exception.Message)（可手动下载探针后设 `$env:NODELUX_AGENT_FILE 再装）"
        }
    }
    Stop-NodeluxAgent
    Move-Item -Force $tmp $d.Exe

    Write-NodeluxInfo '向面板注册 ...'
    $regArgs = @('register', '--panel', $ServerUrl, '--key', $RegistrationKey, '--config', $d.Config, '--listen', "$listen")
    & $d.Exe @regArgs
    if ($LASTEXITCODE -ne 0) { throw "注册失败（退出码 $LASTEXITCODE）" }

    # 计划任务：当前用户登录后运行 / 系统级开机运行（SYSTEM）；隐藏窗口。探针退出（升级、出错）5 秒后重新拉起
    $q = { param($s) "'" + $s.Replace("'", "''") + "'" }
    $cmd = "`$env:NODELUX_SUPERVISED='1'; while (`$true) { & $(& $q $d.Exe) run --config $(& $q $d.Config) *>> $(& $q $d.Log); Start-Sleep 5 }"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$cmd`""
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    if ($system) {
        $trigger = New-ScheduledTaskTrigger -AtStartup
        $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    } else {
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    }
    Unregister-ScheduledTask -TaskName $script:NodeluxTask -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName $script:NodeluxTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
        -Description 'Nodelux 探针（Nodelux Agent）' | Out-Null
    Start-ScheduledTask -TaskName $script:NodeluxTask

    if ($system) { Write-NodeluxInfo '安装完成：探针开机即运行（计划任务「Nodelux Agent」，SYSTEM 账户）' }
    else { Write-NodeluxInfo '安装完成：探针随当前用户登录运行（计划任务「Nodelux Agent」）' }
    if ($listen -gt 0) {
        Write-NodeluxWarn "被动模式：探针监听 $listen 端口，面板会来连接。请在 Windows 防火墙放行该端口（建议只放行面板的 IP）"
    }
    Write-NodeluxInfo "程序和配置在 $($d.Base)，日志 $($d.Log)"
}

function Uninstall-NodeluxAgent {
    Stop-NodeluxAgent
    Unregister-ScheduledTask -TaskName $script:NodeluxTask -Confirm:$false -ErrorAction SilentlyContinue
    foreach ($system in @($false, $true)) {
        $d = Get-NodeluxDirs $system
        if (Test-Path $d.Base) {
            try { Remove-Item -Recurse -Force $d.Base } catch { Write-NodeluxWarn "删不掉 $($d.Base)（系统级安装要以管理员身份卸载）" }
        }
    }
    Write-NodeluxInfo '已卸载（节点和历史数据还在面板上）'
}
