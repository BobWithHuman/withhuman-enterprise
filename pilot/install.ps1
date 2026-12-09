# WithHuman pilot workstation setup for Windows.
#
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key whk_...           (server from pilot.env)
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Server https://<server>:8080 -Key whk_... [-Agent claude,codex] [-Team dev]
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall             (hooks, key and variables out)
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
    [switch]$Uninstall
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$WazuhVersion = "4.14.11"
$Configure = Join-Path $Here "client\configure.py"
$Helper = Join-Path $Here "pilot_helper.py"

function Die($Message) { Write-Host "오류: $Message" -ForegroundColor Red; exit 1 }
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
foreach ($candidate in @(@("py", "-3"), @("python"))) {
    if (-not (Get-Command $candidate[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($candidate | Select-Object -Skip 1)
    & $candidate[0] @rest -c "import sys; sys.exit(sys.version_info < (3, 8))" 2>$null
    if ($LASTEXITCODE -eq 0) { $Py = $candidate; break }
}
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
    Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $HOME ".config\withhuman\key")
    Write-Host ""
    Write-Host "완료. 열려 있는 터미널·IDE를 모두 닫았다 다시 여세요."
    Write-Host "Wazuh 에이전트는 회사 자산이라 남겨 둡니다. 지우려면 설정 > 앱에서 Wazuh Agent 제거."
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
        Invoke-Py $Configure --agent $name --scope user --server $Server --key $Key @TeamArgs @Unreachable
    } finally {
        $env:SSL_CERT_FILE = $previous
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
    $AdminScript = Join-Path $env:TEMP "withhuman-pilot-admin.ps1"
    Set-Content -Path $AdminScript -Value ($Admin -join "`r`n") -Encoding UTF8
    try {
        $run = Start-Process powershell.exe -Verb RunAs -Wait -PassThru `
            -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$AdminScript`""
    } catch {
        Die "관리자 권한이 거절되었습니다. CA 등록·Wazuh 설치는 하지 않았습니다"
    } finally {
        Remove-Item -Force -ErrorAction SilentlyContinue $AdminScript
        if ($Msi) { Remove-Item -Force -ErrorAction SilentlyContinue $Msi }
    }
    switch ($run.ExitCode) {
        0 { Write-Host "완료" }
        11 { Die "CA 인증서 등록 실패" }
        12 { Die "Wazuh 에이전트 설치 실패 (msiexec)" }
        default { Die "관리자 권한 단계 실패 (종료 코드 $($run.ExitCode))" }
    }
}

Write-Host ""
Write-Host "완료 ($User). 열려 있는 터미널·IDE를 모두 닫았다 다시 연 뒤 에이전트를 쓰세요." -ForegroundColor Green
Write-Host "해제: powershell -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`" -Uninstall"
