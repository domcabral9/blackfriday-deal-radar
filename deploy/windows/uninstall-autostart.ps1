# Desfaz o install-autostart.ps1 e o script de logoff da GPO local.
# Rodar num PowerShell aberto como administrador:
#
#   powershell -ExecutionPolicy Bypass -File D:\Projects\00x0blackfriday\deploy\windows\uninstall-autostart.ps1
#
# Remove os tres itens que mantem a VM do Deal Radar ligada sozinha:
# 1. o servico de autostart do VirtualBox (guarda a senha do Windows);
# 2. as tarefas "DealRadar - Watchdog VM" (guarda a senha) e "DealRadar - Ligar VM";
# 3. a entrada do stop-vm.ps1 nos scripts de logoff da GPO local.
# A flag autostart-enabled da propria VM e desligada pelo deactivate, com a VM parada.

$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Abra o PowerShell como administrador e rode de novo.' -ForegroundColor Red
    exit 1
}

$VBoxDir = 'C:\Program Files\Oracle\VirtualBox'
$User = $env:USERNAME

Write-Host "`n[1/3] Servico de autostart do VirtualBox" -ForegroundColor Cyan
$svc = Get-CimInstance Win32_Service | Where-Object { $_.Name -like 'VBoxAutostartSvc*' }
if ($svc) {
    & "$VBoxDir\VBoxAutostartSvc.exe" uninstall --user $User
    foreach ($s in $svc) {
        if (Get-CimInstance Win32_Service -Filter "Name='$($s.Name)'") { sc.exe delete $s.Name | Out-Null }
        Write-Host "  servico $($s.Name): removido"
    }
} else {
    Write-Host '  nenhum servico encontrado'
}

Write-Host "`n[2/3] Tarefas agendadas" -ForegroundColor Cyan
foreach ($name in 'DealRadar - Watchdog VM', 'DealRadar - Ligar VM') {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
        Write-Host "  tarefa ${name}: removida"
    } else {
        Write-Host "  tarefa ${name}: nao existe"
    }
}

Write-Host "`n[3/3] Script de logoff da GPO local" -ForegroundColor Cyan
$ini = 'C:\Windows\System32\GroupPolicy\User\Scripts\psscripts.ini'
if (Test-Path $ini) {
    $lines = [IO.File]::ReadAllLines($ini)
    $out = New-Object System.Collections.Generic.List[string]
    $section = ''; $entries = @(); $removed = 0
    function Flush-Logoff {
        $i = 0
        foreach ($e in $script:entries) {
            $script:out.Add("${i}CmdLine=$($e.Cmd)"); $script:out.Add("${i}Parameters=$($e.Par)"); $i++
        }
        $script:entries = @()
    }
    foreach ($l in $lines) {
        if ($l -match '^\s*\[(.+)\]\s*$') {
            if ($section -eq 'Logoff') { Flush-Logoff }
            $section = $Matches[1]
            if ($section -eq 'Logoff') { $logoffHeader = $out.Count }
            $out.Add($l); continue
        }
        if ($section -eq 'Logoff' -and $l -match '^(\d+)CmdLine=(.*)$') {
            if ($Matches[2] -like '*00x0blackfriday*stop-vm.ps1') { $skip = $true; $removed++ }
            else { $skip = $false; $entries += [pscustomobject]@{ Cmd = $Matches[2]; Par = '' } }
            continue
        }
        if ($section -eq 'Logoff' -and $l -match '^(\d+)Parameters=(.*)$') {
            if (-not $skip -and $entries.Count) { $entries[-1].Par = $Matches[2] }
            continue
        }
        $out.Add($l)
    }
    if ($section -eq 'Logoff') { Flush-Logoff }
    # Secao [Logoff] vazia sai inteira
    $text = ($out -join "`r`n") -replace '\[Logoff\](\r?\n)*(?=\[|\z)', ''
    if ($removed) {
        # O arquivo e oculto, e o .NET recusa sobrescrever arquivo oculto
        $attrs = [IO.File]::GetAttributes($ini)
        [IO.File]::SetAttributes($ini, [IO.FileAttributes]::Normal)
        try { [IO.File]::WriteAllText($ini, $text, [Text.Encoding]::Unicode) }
        finally { [IO.File]::SetAttributes($ini, $attrs) }
        gpupdate /target:user /force | Out-Null
        Write-Host "  stop-vm.ps1 removido do logoff ($removed entrada); GPO atualizada"
    } else {
        Write-Host '  nenhuma entrada do stop-vm.ps1 encontrada'
    }
}

Write-Host "`nConferencia:" -ForegroundColor Cyan
$left = @()
if (Get-CimInstance Win32_Service | Where-Object { $_.Name -like 'VBoxAutostartSvc*' }) { $left += 'servico' }
if (Get-ScheduledTask -TaskName 'DealRadar*' -ErrorAction SilentlyContinue) { $left += 'tarefas' }
if ((Test-Path $ini) -and ([IO.File]::ReadAllText($ini) -like '*stop-vm.ps1*')) { $left += 'logoff' }
if ($left) { Write-Host ("  ainda presente: " + ($left -join ', ')) -ForegroundColor Red; exit 1 }
Write-Host '  nada do Deal Radar sobe ou desliga sozinho no Windows' -ForegroundColor Green
