# WithHuman pilot workstation setup for Windows.
#
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...           (server from pilot.env)
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server https://<server>:8080 -Key whk_... [-Agent claude,codex] [-Team dev]
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall [-RemoveWazuh] (hooks, key, variables and CA out)
#
# The install also appears in Settings > Apps as "WithHuman 파일럿": removing it there runs
# -Uninstall -RemoveWazuh from a copy kept in %LOCALAPPDATA%\WithHuman\pilot.
#
# 1. checks the key against the server, 2. trusts the server's CA (ca.pem beside this script),
# 3. connects each agent's hooks to the server, 4. installs the Wazuh agent pointed at it.
# Run it as the employee in a normal window: steps 2 and 4 ask for administrator rights once.
#
# Options: -NoCa (CA from public or corporate PKI), -NoWazuh, -WazuhManager HOST,
# -WazuhPassword PW (when the server was installed with --wazuh-enroll-password).
param(
    [string]$Server = "",
    [string]$Key = "",
    [string]$Agent = "",
    [string]$Team = "",
    [string]$WazuhManager = "",
    [string]$WazuhPassword = "",
    [switch]$NoCa,
    [switch]$NoWazuh,
    [switch]$Uninstall,
    [switch]$RemoveWazuh,
    [switch]$FromSettings
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$WazuhVersion = "4.14.11"
$Configure = Join-Path $Here "client\configure.py"
$Helper = Join-Path $Here "pilot_helper.py"

function Pause-FromSettings {
    # Run from Settings > Apps the window closes as soon as the script ends: keep it to be read.
    if ($FromSettings) { Read-Host "Enter를 누르면 창이 닫힙니다" | Out-Null }
}
function Die($Message) { Write-Host "오류: $Message" -ForegroundColor Red; Pause-FromSettings; exit 1 }

$UninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WithHumanPilot"
$Kept = Join-Path $env:LOCALAPPDATA "WithHuman\pilot"

# Runs the given lines as administrator, all behind one UAC prompt; their exit code.
function Invoke-Admin([string[]]$Lines) {
    $script = Join-Path $env:TEMP "withhuman-pilot-admin-$PID.ps1"
    Set-Content -Path $script -Value ($Lines -join "`r`n") -Encoding UTF8
    try {
        $run = Start-Process powershell.exe -Verb RunAs -Wait -PassThru `
            -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
        return $run.ExitCode
    } catch {
        return -1
    } finally {
        Remove-Item -Force -ErrorAction SilentlyContinue $script
    }
}
function Step($Message) { Write-Host ""; Write-Host "== $Message" -ForegroundColor Cyan }

# pilot.env (written by make-bundle.sh): plain NAME=value lines, never run.
$Bundled = @{}
$EnvFile = Join-Path $Here "pilot.env"
if (Test-Path $EnvFile) {
    foreach ($line in Get-Content $EnvFile) {
        if ($line -match '^\s*([A-Z_]+)=(.*)$') { $Bundled[$Matches[1]] = $Matches[2].Trim() }
    }
}
if (-not $Server) { $Server = $Bundled["WITHHUMAN_SERVER"] }
if (-not $Agent) { $Agent = $Bundled["WITHHUMAN_AGENT"] }
if (-not $Agent) { $Agent = "claude" }
if (-not $Team) { $Team = $Bundled["WITHHUMAN_TEAM"] }
if (-not $WazuhManager) { $WazuhManager = $Bundled["WAZUH_MANAGER"] }
if (-not $WazuhPassword) { $WazuhPassword = $Bundled["WAZUH_REGISTRATION_PASSWORD"] }

# Python 3.8+: the py launcher first, then python (skipping the Microsoft Store stub).
$Py = $null
# Windows PowerShell 5.1 turns a native command's stderr into a terminating error under "Stop"
# when it is redirected: a py launcher with no Python 3, or the Store's python.exe, would end the
# script here instead of letting the next candidate be tried.
$ErrorActionPreference = "Continue"
foreach ($candidate in @(@("py", "-3"), @("python"), @("python3"))) {
    if (-not (Get-Command $candidate[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($candidate | Select-Object -Skip 1)
    & $candidate[0] @rest -c "import sys; sys.exit(sys.version_info < (3, 8))" 2>$null
    if ($LASTEXITCODE -eq 0) { $Py = $candidate; break }
}
$ErrorActionPreference = "Stop"
if (-not $Py) { Die "Python 3.8 이상이 없습니다 (python.org에서 설치 후 다시 실행)" }
function Invoke-Py {
    $rest = @($Py | Select-Object -Skip 1)
    & $Py[0] @rest @args
    if ($LASTEXITCODE -ne 0) { Die "단계 실패 (종료 코드 $LASTEXITCODE)" }
}
if (-not (Test-Path $Configure)) { Die "$Configure 이(가) 없습니다. 묶음을 통째로 풀었는지 확인하세요" }

if ($Uninstall) {
    Step "훅 해제"
    Invoke-Py $Configure --reset
    Step "환경변수 해제"
    Invoke-Py $Helper claude-env clear
    Invoke-Py $Helper env-clear
    foreach ($name in @("key", "engine-mode.json")) {
        Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $HOME ".config\withhuman\$name")
    }

    # The CA this script trusted at install (the copy in ~\.withhuman is how it is found), and
    # the Wazuh agent with -RemoveWazuh: both need administrator rights, behind one prompt.
    $Admin = @('$ErrorActionPreference = "Continue"', '$failed = 0')
    $OurCa = Join-Path $HOME ".withhuman\ca.pem"
    $Thumb = $null
    if (Test-Path $OurCa) {
        $Thumb = (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 $OurCa).Thumbprint
        if (Get-ChildItem Cert:\LocalMachine\Root | Where-Object Thumbprint -eq $Thumb) {
            $Admin += "certutil -delstore Root $Thumb | Out-Null"
            $Admin += 'if ($LASTEXITCODE -ne 0) { $failed = 11 }'
        }
    }
    if ($RemoveWazuh) {
        $wazuh = Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -like "Wazuh Agent*" } | Select-Object -First 1
        if ($wazuh) {
            $Admin += "`$p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList '/x $($wazuh.PSChildName) /qn'"
            $Admin += 'if ($p.ExitCode -ne 0) { $failed = 12 }'
        }
    }
    if ($Admin.Count -gt 2) {
        $Admin += 'exit $failed'
        Step "CA 인증서$(if ($RemoveWazuh) { ' · Wazuh 에이전트' }) 제거 (UAC 창에서 승인)"
        switch (Invoke-Admin $Admin) {
            0 { Write-Host "완료" }
            -1 { Write-Host "관리자 권한이 거절되어 CA 인증서$(if ($RemoveWazuh) { '·Wazuh' })는 남았습니다" -ForegroundColor Yellow }
            11 { Write-Host "CA 인증서 제거 실패" -ForegroundColor Yellow }
            12 { Write-Host "Wazuh 에이전트 제거 실패" -ForegroundColor Yellow }
            default { Write-Host "관리자 권한 단계 실패" -ForegroundColor Yellow }
        }
    }
    if (-not ($Thumb -and (Get-ChildItem Cert:\LocalMachine\Root | Where-Object Thumbprint -eq $Thumb))) {
        Remove-Item -Force -ErrorAction SilentlyContinue $OurCa
    }

    Remove-Item -Force -ErrorAction SilentlyContinue $UninstallKey
    if ((Test-Path $Kept) -and ((Resolve-Path $Here).Path -ne (Resolve-Path $Kept).Path)) {
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Kept
    } elseif (Test-Path $Kept) {
        # Running from the kept copy itself: it goes once this script has ended.
        Set-Location $env:TEMP
        Start-Process cmd.exe -WindowStyle Hidden -ArgumentList "/c timeout /t 3 >nul & rmdir /s /q `"$Kept`""
    }
    Write-Host ""
    Write-Host "완료. 열려 있는 터미널·IDE를 모두 닫았다 다시 여세요."
    if (-not $RemoveWazuh) { Write-Host "Wazuh 에이전트는 남겨 두었습니다. 함께 지우려면 -Uninstall -RemoveWazuh" }
    Pause-FromSettings
    exit 0
}

if (-not $Server) { Die "-Server https://<서버>:8080 이 필요합니다" }
if (-not $Key) { Die "-Key whk_... 가 필요합니다 (보안담당자에게 받은 키)" }
if (-not $Server.StartsWith("https://")) { Die "서버 주소는 https:// 로 시작해야 합니다: $Server" }
$Server = $Server.TrimEnd("/")

$Ca = ""
if (Test-Path (Join-Path $Here "ca.pem")) {
    $CaDir = Join-Path $HOME ".withhuman"
    New-Item -ItemType Directory -Force -Path $CaDir | Out-Null
    $Ca = Join-Path $CaDir "ca.pem"
    Copy-Item -Force (Join-Path $Here "ca.pem") $Ca
}
$CaArgs = @(); if ($Ca) { $CaArgs = @("--ca", $Ca) }

Step "1/4 서버·키 확인"
$rest = @($Py | Select-Object -Skip 1)
$User = & $Py[0] @rest $Helper check --server $Server --key $Key @CaArgs
if ($LASTEXITCODE -ne 0) { exit 1 }
Write-Host "인증됨: $User"
$EngineMode = & $Py[0] @rest $Helper mode --server $Server --key $Key @CaArgs
Write-Host "엔진 모드: $EngineMode (서버가 꺼지면 훅은 호출을 막지 않고 통과시킵니다)"

# Steps 2 and 4 need administrator rights: gathered into one script, one UAC prompt.
$Admin = New-Object System.Collections.Generic.List[string]
$Admin.Add('$ErrorActionPreference = "Stop"')

Step "2/4 CA 인증서 등록"
if (-not $Ca) { Write-Host "ca.pem이 없어 건너뜁니다 (공인·사내 PKI 인증서 서버)" }
elseif ($NoCa) { Write-Host "-NoCa: 건너뜁니다" }
else {
    $Admin.Add("certutil -addstore -f Root '$($Ca -replace "'", "''")' | Out-Null")
    $Admin.Add('if ($LASTEXITCODE -ne 0) { exit 11 }')
    Write-Host "관리자 권한 단계에서 등록합니다: $Ca"
}

Step "3/4 에이전트 훅 연결 ($Agent)"
$TeamArgs = @(); if ($Team) { $TeamArgs = @("--team", $Team) }
$Skipped = @()
foreach ($name in ($Agent -split ",")) {
    $name = $name.Trim()
    if (-not $name) { continue }
    Write-Host "-- $name"
    # SSL_CERT_FILE only for configure.py's own registration call, this process only.
    $previous = $env:SSL_CERT_FILE
    if ($Ca) { $env:SSL_CERT_FILE = $Ca }
    try {
        # Claude's hook lets calls through while the engine cannot be reached, so a downed server
        # never stops the user's work; the other agents' bridges follow the engine's mode (step 1).
        $Unreachable = @()
        if ($name -eq "claude") { $Unreachable = @("--on-unreachable", "allow") }
        # Hermes is set up per profile (HERMES_HOME) and OpenClaw per state folder: no --scope.
        $Scope = if ($name -in @("hermes", "openclaw")) { @() } else { @("--scope", "user") }
        # One agent that cannot be set up (not installed on this PC) does not stop the others.
        $rest = @($Py | Select-Object -Skip 1)
        & $Py[0] @rest $Configure --agent $name @Scope --server $Server --key $Key @TeamArgs @Unreachable
        $failed = $LASTEXITCODE -ne 0
    } finally {
        $env:SSL_CERT_FILE = $previous
    }
    if ($failed) {
        Write-Host "경고: $name 연결 실패, 건너뜀" -ForegroundColor Yellow
        $Skipped += $name
        continue
    }
    if ($name -eq "claude") {
        Invoke-Py $Helper claude-env set --key $Key @CaArgs
        Write-Host "~\.claude\settings.json: WITHHUMAN_KEY 설정$(if ($Ca) { ', NODE_EXTRA_CA_CERTS' })"
    }
}

Step "4/4 Wazuh 에이전트 ($WazuhVersion)"
$Msi = ""
if ($NoWazuh) { Write-Host "-NoWazuh: 건너뜁니다" }
elseif (Get-Service WazuhSvc -ErrorAction SilentlyContinue) { Write-Host "이미 설치되어 있어 건너뜁니다" }
else {
    if (-not $WazuhManager) { $WazuhManager = ([Uri]$Server).Host }
    $Msi = Join-Path $env:TEMP "wazuh-agent-$WazuhVersion-1.msi"
    Write-Host "내려받는 중..."
    Invoke-WebRequest -UseBasicParsing -OutFile $Msi "https://packages.wazuh.com/4.x/windows/wazuh-agent-$WazuhVersion-1.msi"
    $props = "WAZUH_MANAGER=`"$WazuhManager`""
    if ($WazuhPassword) { $props += " WAZUH_REGISTRATION_PASSWORD=`"$WazuhPassword`"" }
    $msiArgs = "/i `"$Msi`" /q $props" -replace "'", "''"
    $Admin.Add("`$p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList '$msiArgs'")
    $Admin.Add('if ($p.ExitCode -ne 0) { exit 12 }')
    $Admin.Add('Start-Service WazuhSvc')
    Write-Host "관리자 권한 단계에서 설치합니다: 매니저 $WazuhManager"
}

if ($Admin.Count -gt 1) {
    Step "관리자 권한 단계 (UAC 창에서 승인)"
    $code = Invoke-Admin $Admin
    if ($Msi) { Remove-Item -Force -ErrorAction SilentlyContinue $Msi }
    switch ($code) {
        0 { Write-Host "완료" }
        -1 { Die "관리자 권한이 거절되었습니다. CA 등록·Wazuh 설치는 하지 않았습니다" }
        11 { Die "CA 인증서 등록 실패" }
        12 { Die "Wazuh 에이전트 설치 실패 (msiexec)" }
        default { Die "관리자 권한 단계 실패 (종료 코드 $code)" }
    }
}

# Settings > Apps > "WithHuman 파일럿" > Uninstall: a copy of this folder (the bundle may be
# deleted after the install) runs -Uninstall -RemoveWazuh. HKCU, so no administrator rights.
if ((Resolve-Path $Here).Path -ne $Kept) {
    if (Test-Path $Kept) { Remove-Item -Recurse -Force $Kept }
    New-Item -ItemType Directory -Force -Path $Kept | Out-Null
    Copy-Item -Recurse -Force (Join-Path $Here "*") $Kept
}
New-Item -Force -Path $UninstallKey | Out-Null
$entry = @{
    DisplayName = "WithHuman 파일럿"
    DisplayVersion = "1.0.2"
    Publisher = "WithHuman"
    InstallLocation = $Kept
    UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Kept\install.ps1`" -Uninstall -RemoveWazuh -FromSettings"
}
foreach ($name in $entry.Keys) { Set-ItemProperty -Path $UninstallKey -Name $name -Value $entry[$name] }
Set-ItemProperty -Path $UninstallKey -Name NoModify -Value 1 -Type DWord
Set-ItemProperty -Path $UninstallKey -Name NoRepair -Value 1 -Type DWord
Write-Host "설정 > 앱 > 설치된 앱에 'WithHuman 파일럿' 등록 (제거하면 훅·키·인증서·Wazuh 모두 삭제)"

Write-Host ""
Write-Host "완료 ($User). 열려 있는 터미널·IDE를 모두 닫았다 다시 연 뒤 에이전트를 쓰세요." -ForegroundColor Green
if ($Skipped.Count) { Write-Host "연결하지 못한 에이전트: $($Skipped -join ', ')" -ForegroundColor Yellow }
Write-Host "해제: powershell -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" -Uninstall"
