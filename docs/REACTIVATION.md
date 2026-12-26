# Reativação e desativação

O radar fica arquivado entre campanhas: nada rodando, nada agendado e nenhuma credencial válida fora
do cofre. Cada campanha começa com credenciais novas e termina numa data marcada, com desligamento
automático. Este roteiro leva cerca de 45 minutos e complementa o
[`DEVELOPMENT.md`](./DEVELOPMENT.md), que detalha a instalação do zero.

## Estado arquivado

| Item | Onde fica entre campanhas |
|---|---|
| Código, workflows e testes | este repositório (tag `v1.0-blackfriday-2026`) |
| `api_id`, `api_hash` e demais valores do `.env` | cofre pessoal |
| Histórico de preços, arremates e corpus de posts de 2026 | `D:\Backups\deal-radar\deal-radar-2026.7z` (AES-256, senha no cofre) |
| Bot `@domcabral_radar_bot` | continua existindo, com token revogado |
| VM `n8n` | serve outro projeto; sem stack do radar e sem autostart |
| Regra de timeout de disco e NTP da VM | mantidos, porque protegem a VM inteira |

O histórico arquivado serve para consulta e comparação entre anos. Ele não volta para o n8n: o
registro de preços descarta entradas com mais de 45 dias, então dados de um ano antes seriam podados
no primeiro alerta.

## Reativar

### 1. Uma semana antes

1. **Defina a janela da campanha**, por exemplo de 01/11 a 05/12. A data final é obrigatória no
   passo 6 e tem limite de 60 dias.
2. **Atualize as dependências.** Verifique a versão estável do n8n e troque a tag em
   `deploy/docker-compose.yml` (`deal-radar/n8n:<versao>`). Atualize `telethon` e `httpx` em
   `listener/requirements.txt` e a imagem base em `listener/Dockerfile`.
3. **Rode os testes**, incluindo os posts reais do ano anterior. Extraia o `.7z` com a interface do
   7-Zip numa pasta temporária e rode:
   ```bash
   node n8n/tests/run.mjs
   node n8n/tests/run.mjs <pasta>/listener-data/messages.jsonl
   ```
   Apague a pasta temporária ao terminar.
4. **Revise o catálogo** em `n8n/code/catalog.js`: produtos, tetos e modelos do ano.

### 2. Credenciais novas

1. **Token do bot**: @BotFather > `/revoke` > `@domcabral_radar_bot` gera um token que nunca foi
   usado. Guarde no cofre e não cole em chat nem em print.
2. **Chaves do n8n**: duas novas, com `openssl rand -hex 32`. Nenhuma chave da campanha anterior é
   reaproveitada.
3. **`api_id` e `api_hash`**: os do cofre continuam válidos enquanto o app existir em
   my.telegram.org. Se tiver sido apagado, crie outro.

### 3. Stack na VM

1. Ligue a VM e copie a stack, sem `.env` local:
   ```bash
   ssh n8n-poc 'mkdir -p ~/deal-radar'
   scp -r listener deploy n8n-poc:deal-radar/
   ```
2. Crie `~/deal-radar/deploy/.env` na VM (permissão 600) a partir do `.env.example`, com os valores
   do cofre e as credenciais novas.
3. Siga os passos 3 a 8 de [*Colocando no ar do zero*](./DEVELOPMENT.md#colocando-no-ar-do-zero):
   tag da imagem, conta de dono no n8n, login do Telegram, credencial do bot, deploy do workflow e
   listener.

### 4. Pré-voo

1. O bot manda "🟢 Radar online".
2. `/status` e `/produtos` respondem com o catálogo do ano.
3. Um post de teste num dos canais vira alerta (ou use `/historico` depois do primeiro alerta real).

### 5. Ligar junto com o Windows (opcional)

Para o radar seguir rodando com o PC na tela de login, rode como administrador
`deploy/windows/install-autostart.ps1` e registre o logoff conforme
[*Ligar e desligar junto com o Windows*](./DEVELOPMENT.md#ligar-e-desligar-junto-com-o-windows).
Essas peças guardam a senha do Windows e saem no fim da campanha.

### 6. Data de encerramento (obrigatório)

Como administrador:

```powershell
powershell -ExecutionPolicy Bypass -File D:\Projects\00x0blackfriday\deploy\windows\schedule-expiry.ps1 -EndDate 2027-12-05
```

Isso registra duas tarefas, que rodam só com você logado e sem senha guardada:

| Tarefa | Quando | O que faz |
|---|---|---|
| *DealRadar - Aviso de encerramento* | 2 dias antes, 12:00 | aviso pelo bot |
| *DealRadar - Encerrar campanha* | no dia, 23:30 | `deactivate.ps1` |

Com o PC desligado na hora marcada, a tarefa roda no próximo logon. Para estender ou encurtar, rode
de novo com outra data.

## Desativar

### Automático, na data marcada

O [`deactivate.ps1`](../deploy/windows/deactivate.ps1) faz, nesta ordem:

1. avisa pelo bot o que vai acontecer e o que fica para você;
2. na VM ([`deactivate-vm.sh`](../deploy/vm/deactivate-vm.sh)): exporta static data e corpus,
   encerra a sessão da conta no servidor do Telegram (`radar.logout`), remove containers, volumes,
   imagens do radar e `~/deal-radar` com o `.env`;
3. traz o export para `D:\Backups\deal-radar\<data>-criptografar` e apaga a cópia da VM;
4. remove serviço de autostart, tarefas e logoff da GPO (`uninstall-autostart.ps1`);
5. desliga a VM e o `autostart-enabled`;
6. apaga as próprias tarefas de encerramento.

O log fica em `%LOCALAPPDATA%\deal-radar\deactivate.log`. Para antecipar o fim, rode o mesmo script
como administrador. Com `-KeepVmRunning`, a VM fica no ar para o outro projeto.

### Manual, logo depois

1. **@BotFather > `/revoke`** no `@domcabral_radar_bot`. O token do n8n e do `.env` deixa de valer.
2. **Criptografe o export** com a interface do 7-Zip: selecione o conteúdo da pasta
   `<data>-criptografar`, *7-Zip > Adicionar ao arquivo*, formato 7z, AES-256, *Criptografar nomes
   de arquivos* marcado, senha colada do cofre. Teste a abertura e apague a pasta. O prompt de senha
   do 7-Zip no console já falhou com senha colada; a interface gráfica confirma a senha duas vezes.
3. **Confira em Telegram > Configurações > Dispositivos** que a sessão do radar sumiu.
4. **Arquive o repositório** de novo no GitHub, se ele foi desarquivado para a campanha.

## Conferência final

Nada do radar deve aparecer nestes comandos:

```powershell
Get-ScheduledTask -TaskName 'DealRadar*'
Get-CimInstance Win32_Service | Where-Object Name -like 'VBoxAutostartSvc*'
ssh n8n-poc "docker ps -a --filter name=deal-radar; docker volume ls --filter name=deal-radar; ls ~/deal-radar"
```
