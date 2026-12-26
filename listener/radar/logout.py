"""Encerra a sessao da conta pessoal no servidor do Telegram.

Uso (na VM, com o listener parado):
    docker compose run --rm --no-deps listener python -m radar.logout

Equivale a encerrar a sessao em Configuracoes > Dispositivos: a chave de
autorizacao deixa de valer, mesmo que alguem tenha copiado o arquivo de sessao.
Chamado pelo deploy/vm/deactivate-vm.sh no fim de cada campanha.
"""

import asyncio
import os

from telethon import TelegramClient

from . import config


async def main() -> None:
    if not os.path.exists(config.SESSION_PATH + ".session"):
        print("sem arquivo de sessao: nada a encerrar")
        return
    client = TelegramClient(config.SESSION_PATH, config.API_ID, config.API_HASH)
    await client.connect()
    if await client.is_user_authorized():
        await client.log_out()
        print("sessao da conta encerrada no Telegram")
    else:
        print("sessao ja estava invalida")
    await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
