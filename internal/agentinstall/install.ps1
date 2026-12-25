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
    return @{ Base = $base; Exe = (Join-Path $base 'nodelux-agent.exe'); New = (Join-Path $base 'nodelux-agent.new.exe')
        Config = (Join-Path $base 'agent.json'); Log = (Join-Path $base 'agent.log') }
}

function Stop-NodeluxAgent {
    foreach ($t in @($script:NodeluxTask)) {
        try { Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue } catch { }
    }
    Get-Process -Name 'nodelux-agent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

# 系统级探针以 SYSTEM 运行：程序目录只许 SYSTEM 和管理员读写，普通用户放不进文件，也读不到通信密钥。
# $Installed：已经装过，正在用的程序要留着，这次没装成还要靠它继续跑
function Protect-NodeluxDir($Dirs, [bool]$Installed) {
    # 普通用户能提前在这里放一个指向别处的链接：那样改权限、清文件动的就是别的目录
    if ((Get-Item -Force $Dirs.Base).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$($Dirs.Base) 是指向别处的链接，先删掉它再安装" }
    & icacls.exe $Dirs.Base /setowner '*S-1-5-32-544' /T /C /Q | Out-Null
    # 整份权限换成新的：目录要是别人提前建好的，里面可能单独写了给他自己的权限，只去掉继承的不够
    $only = @('S-1-5-18', 'S-1-5-32-544')
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
    foreach ($s in $only) {
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier $s),
            'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
    }
    Set-Acl -LiteralPath $Dirs.Base -AclObject $acl
    $left = (Get-Acl -LiteralPath $Dirs.Base).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -notin $only }
    if ($left) { throw "设置目录权限失败：$($Dirs.Base)" }
    $keep = @('agent.json', 'agent.log')
    if ($Installed) { $keep += @('nodelux-agent.exe', 'nodelux-agent.exe.old') }
    Get-ChildItem -Force $Dirs.Base | Where-Object { $_.Name -notin $keep } | Remove-Item -Recurse -Force
    foreach ($n in $keep) {
        $f = Join-Path $Dirs.Base $n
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
    if (-not $system -and (Test-Path (Get-NodeluxDirs $true).Base)) {
        throw "这台机器已经装了系统级探针。重装：以管理员身份打开 PowerShell，先运行 `$env:NODELUX_INSTALL_SCOPE = 'System'，再运行安装命令；想改成装在当前用户下，先用管理员身份卸载"
    }
    $d = Get-NodeluxDirs $system
    $had = $null -ne (Get-ScheduledTask -TaskName $script:NodeluxTask -ErrorAction SilentlyContinue)
    $stopped = $false
    New-Item -ItemType Directory -Force -Path $d.Base | Out-Null
    try {
        if ($system) { Protect-NodeluxDir $d $had }

        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        if ($env:NODELUX_AGENT_FILE) {
            if (-not (Test-Path $env:NODELUX_AGENT_FILE)) { throw "找不到探针文件：$($env:NODELUX_AGENT_FILE)" }
            Write-NodeluxInfo "使用本机探针文件：$($env:NODELUX_AGENT_FILE)"
            Copy-Item -Force $env:NODELUX_AGENT_FILE $d.New
        } else {
            Write-NodeluxInfo '下载探针 windows-amd64 ...'
            try {
                Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/nodelux/agent/nodelux-agent-windows-amd64.exe" -OutFile $d.New
            } catch {
                throw "下载失败：$($_.Exception.Message)（可手动下载探针后设 `$env:NODELUX_AGENT_FILE 再装）"
            }
        }
        # 先试运行：文件不对就停在这里，不影响正在跑的旧探针
        $ver = $null
        try { $ver = & $d.New version } catch { }
        if (-not $ver) { throw '探针程序运行不了：文件不完整，或被杀毒软件拦下了' }

        Write-NodeluxInfo '向面板注册 ...'
        $stopped = $true
        Stop-NodeluxAgent   # 旧探针还连着时去注册，面板可能把这台当成另一台机器
        $regArgs = @('register', '--panel', $ServerUrl, '--key', $RegistrationKey, '--config', $d.Config, '--listen', "$listen")
        & $d.New @regArgs
        if ($LASTEXITCODE -ne 0) { throw "注册失败（退出码 $LASTEXITCODE）" }
        Move-Item -Force $d.New $d.Exe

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
    } catch {
        # 没装成：清掉下载的文件；第一次装就失败的，空目录也删掉（留着会被当成已经装过）；停掉的旧探针重新拉起来
        $err = $_
        Remove-Item -Force $d.New -ErrorAction SilentlyContinue
        if (-not (Get-ChildItem -Force $d.Base)) { Remove-Item -Force $d.Base -ErrorAction SilentlyContinue }
        if ($had -and $stopped) {
            try { Start-ScheduledTask -TaskName $script:NodeluxTask -ErrorAction Stop; Write-NodeluxWarn '这次没有装成，已把原来的探针重新启动' }
            catch { Write-NodeluxWarn '这次没有装成，原来的探针也没能启动，请再运行一次安装命令' }
        }
        throw $err
    }

    if ($system) { Write-NodeluxInfo '安装完成：探针开机即运行（计划任务「Nodelux Agent」，SYSTEM 账户）' }
    else { Write-NodeluxInfo '安装完成：探针随当前用户登录运行（计划任务「Nodelux Agent」）' }
    if ($listen -gt 0) {
        Write-NodeluxWarn "被动模式：探针监听 $listen 端口，面板会来连接。请在 Windows 防火墙放行该端口（建议只放行面板的 IP）"
    }
    Write-NodeluxInfo "程序和配置在 $($d.Base)，日志 $($d.Log)"
}

# 探针装在哪个目录，从计划任务里认：别的用户装在他自己名下的，程序在他的用户目录里，不在当前用户这边
function Get-NodeluxTaskDir {
    $task = Get-ScheduledTask -TaskName $script:NodeluxTask -ErrorAction SilentlyContinue
    if (-not $task) { return $null }
    foreach ($a in @($task.Actions)) {
        if ("$($a.Arguments)" -match "& '((?:[^']|'')+)' run --config ") {
            $exe = $Matches[1].Replace("''", "'")
            $base = Split-Path -Parent $exe
            if ((Split-Path -Leaf $exe) -eq 'nodelux-agent.exe' -and (Split-Path -Leaf $base) -eq 'Nodelux') { return $base }
        }
    }
    return $null
}

function Uninstall-NodeluxAgent {
    if ((Test-Path (Get-NodeluxDirs $true).Base) -and -not (Test-NodeluxAdmin)) {
        throw '这台机器装的是系统级探针，要以管理员身份打开 PowerShell，再运行卸载命令'
    }
    $mine = @((Get-NodeluxDirs $false).Base, (Get-NodeluxDirs $true).Base)
    $other = Get-NodeluxTaskDir   # 要在删计划任务之前看
    if ($other -and ($mine -contains $other)) { $other = $null }
    Stop-NodeluxAgent
    Unregister-ScheduledTask -TaskName $script:NodeluxTask -Confirm:$false -ErrorAction SilentlyContinue
    $left = @()
    if (Get-ScheduledTask -TaskName $script:NodeluxTask -ErrorAction SilentlyContinue) { $left += "计划任务「$($script:NodeluxTask)」" }
    foreach ($base in $mine) {
        for ($i = 0; $i -lt 5 -and (Test-Path $base); $i++) { # 刚停掉的探针可能还占着文件，多试几次
            if ($i -gt 0) { Start-Sleep -Seconds 1 }
            try { Remove-Item -Recurse -Force $base } catch { }
        }
        if (Test-Path $base) { $left += "目录 $base" }
    }
    if ($other -and (Test-Path -LiteralPath $other)) {
        # 别人的用户目录：那个用户可以把它换成指向别处的链接。是链接的不碰；不是链接的也只删探针自己的那几个文件，不整个目录往下删
        if ((Get-Item -LiteralPath $other -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $left += "目录 $other（它是指向别处的链接，里面的文件没有动，请确认后手动删除）"
        } else {
            $files = @('nodelux-agent.exe', 'nodelux-agent.exe.old', 'nodelux-agent.new.exe', 'agent.json', 'agent.log') | ForEach-Object { Join-Path $other $_ }
            for ($i = 0; $i -lt 5 -and ($files | Where-Object { Test-Path -LiteralPath $_ }); $i++) {
                if ($i -gt 0) { Start-Sleep -Seconds 1 }
                foreach ($f in $files) { try { Remove-Item -LiteralPath $f -Force -ErrorAction Stop } catch { } }
            }
            try { [IO.Directory]::Delete($other, $false) } catch { }
            if ($files | Where-Object { Test-Path -LiteralPath $_ }) { $left += "目录 $other" }
            elseif (Test-Path -LiteralPath $other) { Write-NodeluxWarn "探针的程序和配置已删掉；$other 里还有别的文件，没有动，不需要的话请手动删除" }
        }
    }
    if ($left) { throw "没有卸载干净，还留着：$($left -join '、')。先关掉正在用这些文件的程序（或重启电脑），再以管理员身份打开 PowerShell，运行一次卸载命令" }
    Write-NodeluxInfo '已卸载（节点和历史数据还在面板上）'
}
