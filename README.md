# PAÇOCASOLOBOOM — versão 0.1

Prévia inicial do tracker em HTML/CSS/JS puro.

## Como abrir
1. Extraia o ZIP.
2. Abra `index.html` no navegador.
3. Adicione os quatro Riot IDs no formato `Nome#TAG`.

## Importante
Esta versão é somente uma prévia funcional da interface. Os participantes são salvos no `localStorage` do navegador e os dados de elo ainda não vêm da Riot. Não é um painel compartilhado entre dispositivos.

## Próxima etapa: integração real
A integração deve ser feita no servidor, nunca expondo a Riot API key no navegador.
Fluxo previsto:
- Account-V1: Riot ID -> PUUID (rota regional AMERICAS).
- League-V4: PUUID -> entradas ranqueadas (rota de plataforma BR1).
- Filtrar `RANKED_SOLO_5x5`.
- Persistir snapshots no banco (ex.: Supabase) e atualizar o leaderboard.
- Agendar sincronização respeitando limites de taxa da Riot.

Será necessário criar uma chave no https://developer.riotgames.com/ e guardá-la como variável de ambiente no backend. Chaves de desenvolvimento expiram e não devem ser publicadas.

## Configuração do desafio
Nome: PAÇOCASOLOBOOM
Plataforma: BR1
Fila: RANKED_SOLO_5x5
Participantes: 4
Duração: sem prazo definido
