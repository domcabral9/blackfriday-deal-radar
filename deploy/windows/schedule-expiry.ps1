# Marca a data de encerramento da campanha. Ultimo passo obrigatorio de toda
# reativacao (docs/REACTIVATION.md). Rodar num PowerShell como administrador:
#
#   powershell -ExecutionPolicy Bypass -File D:\Projects\00x0blackfriday\deploy\windows\schedule-expiry.ps1 -EndDate 2027-12-05
#
# Registra duas tarefas, sem senha guardada (rodam so com voce logado; se o PC
# estiver desligado na hora, rodam no proximo logon):
#   DealRadar - Aviso de encerramento   2 dias antes, 12:00: aviso pelo bot
#   DealRadar - Encerrar campanha       no dia, 23:30: deactivate.ps1
# Rodar de novo com outra data substitui as duas (para estender ou encurtar).

param(
    [Parameter(Mandatory)] [string]$EndDate,
    [int]$MaxDays = 60
)

$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Abra o PowerShell como administrador e rode de novo.' -ForegroundColor Red
    exit 1
}

try { $end = [datetime]::ParseExact($EndDate, 'yyyy-MM-dd', $null).AddHours(23).AddMinutes(30) }
catch { Write-Host "Data invalida: use AAAA-MM-DD (ex.: 2027-12-05)" -ForegroundColor Red; exit 1 }
if ($end -le (Get-Date)) { Write-Host 'A data de encerramento ja passou.' -ForegroundColor Red; exit 1 }
if ($end -gt (Get-Date).AddDays($MaxDays)) {
    Write-Host "Campanha de mais de $MaxDays dias: o radar nao deve virar servico permanente." -ForegroundColor Red
    Write-Host 'Se for mesmo o caso, rode com -MaxDays maior.'
    exit 1
}

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $Here 'deactivate.ps1'
$user = "$env:USERDOMAIN\$env:USERNAME"
# conhost --headless: sem janela piscando (ver docs/DEVELOPMENT.md)
function New-Action([string]$ExtraArgs) {
    New-ScheduledTaskAction -Execute 'conhost.exe' `
        -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" $ExtraArgs"
}
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$principalTask = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest

$notice = $end.Date.AddDays(-2).AddHours(12)
if ($notice -gt (Get-Date)) {
    Register-ScheduledTask -TaskName 'DealRadar - Aviso de encerramento' -Force `
        -Action (New-Action "-Notice -EndDate $($end.ToString('dd/MM'))") `
        -Trigger (New-ScheduledTaskTrigger -Once -At $notice) -Settings $settings -Principal $principalTask | Out-Null
    Write-Host "Aviso pelo bot: $($notice.ToString('dd/MM/yyyy HH:mm'))"
} else {
    Unregister-ScheduledTask -TaskName 'DealRadar - Aviso de encerramento' -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Aviso pelo bot: campanha curta demais, sem aviso previo'
}
Register-ScheduledTask -TaskName 'DealRadar - Encerrar campanha' -Force `
    -Action (New-Action '') `
    -Trigger (New-ScheduledTaskTrigger -Once -At $end) -Settings $settings -Principal $principalTask | Out-Null
Write-Host "Encerramento automatico: $($end.ToString('dd/MM/yyyy HH:mm'))" -ForegroundColor Green
