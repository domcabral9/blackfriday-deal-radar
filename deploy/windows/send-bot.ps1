# Manda uma mensagem pelo bot do radar, com token e chat_id lidos do .env da VM.
# O token passa so pela saida do ssh e pela memoria deste processo: nao vai para
# linha de comando, log ou arquivo. Usado pelos avisos de encerramento da campanha.
#
#   powershell -File deploy\windows\send-bot.ps1 -Text "mensagem em HTML"

param(
    [Parameter(Mandatory)] [string]$Text,
    [string]$SshHost = 'n8n-poc'
)

$envFile = ssh -o BatchMode=yes -o ConnectTimeout=10 $SshHost "grep -E '^(TELEGRAM_BOT_TOKEN|TELEGRAM_CHAT_ID)=' ~/deal-radar/deploy/.env" 2>$null
if ($LASTEXITCODE -ne 0 -or -not $envFile) { Write-Warning 'bot: .env da VM indisponivel'; exit 1 }
$vars = @{}
foreach ($line in $envFile) { $k, $v = $line -split '=', 2; $vars[$k] = $v.Trim() }
if (-not $vars.TELEGRAM_BOT_TOKEN -or -not $vars.TELEGRAM_CHAT_ID) { Write-Warning 'bot: token ou chat_id vazio'; exit 1 }

$body = @{ chat_id = $vars.TELEGRAM_CHAT_ID; text = $Text; parse_mode = 'HTML' } | ConvertTo-Json -Compress
try {
    Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$($vars.TELEGRAM_BOT_TOKEN)/sendMessage" `
        -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
    Write-Host 'bot: mensagem enviada'
} catch {
    Write-Warning "bot: envio falhou ($($_.Exception.Response.StatusCode))"
    exit 1
}
