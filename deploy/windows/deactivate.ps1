# Desativa o Deal Radar no fim de uma campanha. Roda sozinho na data marcada pelo
# schedule-expiry.ps1, ou na mao, num PowerShell como administrador:
#
#   powershell -ExecutionPolicy Bypass -File D:\Projects\00x0blackfriday\deploy\windows\deactivate.ps1
#
# Ordem: avisa pelo bot, exporta os dados, encerra a sessao do Telegram, remove a
# stack da VM, traz o export para D:\Backups\deal-radar, remove autostart, tarefas
# e logoff, desliga a VM e, por ultimo, apaga as proprias tarefas de encerramento.
# Fica para voce: /revoke no @BotFather e criptografar o export (docs/REACTIVATION.md).
#
#   -Notice          so manda o aviso de "faltam 2 dias" e sai
#   -KeepVmRunning   nao desliga a VM (o outro projeto continua no ar); sem o servico
#                    de autostart, a flag autostart-enabled da VM nao tem efeito

param(
    [switch]$Notice,
    [switch]$KeepVmRunning,
    [string]$EndDate = '',
    [string]$VmName = 'n8n',
    [string]$SshHost = 'n8n-poc',
    [string]$BackupRoot = 'D:\Backups\deal-radar'
)

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = Split-Path -Parent (Split-Path -Parent $Here)
$VBox = 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe'
$LogDir = Join-Path $env:LOCALAPPDATA 'deal-radar'
$Log = Join-Path $LogDir 'deactivate.log'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-Log([string]$Message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message"
    $line | Out-File -FilePath $Log -Append -Encoding utf8
    Write-Host $line
}
function Get-VmState {
    ((& $VBox showvminfo $VmName --machinereadable 2>&1) | Select-String '^VMState="(.+)"').Matches.Groups[1].Value
}
function Send-Bot([string]$Text) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'send-bot.ps1') -Text $Text -SshHost $SshHost 2>&1 |
        ForEach-Object { Write-Log "$_" }
}

# Mensagens com entidades HTML numericas: este arquivo fica em ASCII, como os outros
# .ps1, porque o PowerShell 5.1 le script sem BOM como ANSI.
if ($Notice) {
    Send-Bot ("&#x23F0; <b>Deal Radar: a campanha termina em 2 dias</b> ($EndDate)`n" +
        "No dia, &#xE0;s 23:30, o radar se desliga sozinho e encerra a sess&#xE3;o do Telegram.`n" +
        "Para estender, rode <code>schedule-expiry.ps1</code> com a nova data.")
    exit 0
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Abra o PowerShell como administrador e rode de novo.' -ForegroundColor Red
    exit 1
}

$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
Write-Log "=== desativacao $stamp"

# 1. VM no ar para limpar o lado dela
$startedHere = $false
if ((Get-VmState) -ne 'running') {
    Write-Log 'vm: ligando para a limpeza'
    & $VBox startvm $VmName --type headless 2>&1 | ForEach-Object { Write-Log "vm: $_" }
    $startedHere = $true
}
$sshOk = $false
for ($i = 0; $i -lt 36; $i++) {
    ssh -o BatchMode=yes -o ConnectTimeout=5 $SshHost 'true' 2>$null
    if ($LASTEXITCODE -eq 0) { $sshOk = $true; break }
    Start-Sleep -Seconds 5
}

if ($sshOk) {
    $dest = Join-Path $BackupRoot "$stamp-criptografar"
    # 2. Aviso antes de tudo: o token some junto com o .env no passo seguinte
    Send-Bot ("&#x1F534; <b>Deal Radar: encerrando a campanha</b>`n" +
        "Exportando os dados, encerrando a sess&#xE3;o do Telegram e removendo a stack.`n`n" +
        "<b>Falta voc&#xEA;:</b>`n" +
        "1. @BotFather &gt; /revoke neste bot`n" +
        "2. Criptografar <code>$dest</code> com o 7-Zip e apagar a pasta`n" +
        "Passo a passo em docs/REACTIVATION.md.")

    # 3. Lado VM: export, logout no Telegram, stack removida
    scp -q (Join-Path $Repo 'deploy\vm\deactivate-vm.sh') "${SshHost}:/tmp/deactivate-vm.sh"
    ssh $SshHost "bash /tmp/deactivate-vm.sh $stamp; rm -f /tmp/deactivate-vm.sh" 2>&1 | ForEach-Object { Write-Log "vm: $_" }

    # 4. Export para o Windows; so apaga na VM se a copia chegou inteira
    $remote = ssh $SshHost "test -d ~/deal-radar-state/$stamp && find ~/deal-radar-state/$stamp -type f | wc -l" 2>$null
    if ($remote -and [int]$remote -gt 0) {
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        scp -q -r "${SshHost}:deal-radar-state/$stamp/." "$dest\"
        $local = (Get-ChildItem $dest -Recurse -File).Count
        if ($local -eq [int]$remote) {
            ssh $SshHost "rm -rf ~/deal-radar-state/$stamp; rmdir ~/deal-radar-state 2>/dev/null; true"
            Write-Log "export: $local arquivos em $dest (falta criptografar)"
        } else {
            Write-Log "export: copia incompleta ($local de $remote); mantido tambem em ~/deal-radar-state/$stamp na VM"
        }
    } else {
        Write-Log 'export: nada exportado (stack ja estava removida?)'
    }
} else {
    Write-Log 'vm: SSH nao respondeu em 3 minutos; lado VM NAO limpo, rode de novo depois'
}

# 5. Windows: servico de autostart, tarefas Ligar/Watchdog e logoff da GPO
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'uninstall-autostart.ps1') 2>&1 |
    ForEach-Object { if ("$_".Trim()) { Write-Log "windows: $("$_".Trim())" } }

# 6. VM desligada e sem autostart
if (-not $KeepVmRunning -or $startedHere) {
    & $VBox controlvm $VmName acpipowerbutton 2>&1 | Out-Null
    for ($i = 0; $i -lt 24 -and (Get-VmState) -ne 'poweroff'; $i++) { Start-Sleep -Seconds 5 }
    Write-Log "vm: estado $(Get-VmState)"
}
if ((Get-VmState) -eq 'poweroff') {
    & $VBox modifyvm $VmName --autostart-enabled off 2>&1 | Out-Null
    Write-Log 'vm: autostart-enabled off'
}

# 7. Por ultimo, as tarefas de encerramento (inclusive a que esta rodando agora)
Write-Log '=== desativacao concluida; faltam /revoke no BotFather e criptografar o export'
foreach ($name in 'DealRadar - Aviso de encerramento', 'DealRadar - Encerrar campanha') {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
}
