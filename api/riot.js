
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  const { gameName, tagLine } = req.query;

  if (!gameName || !tagLine) {
    return res.status(400).json({
      error: "Informe gameName e tagLine"
    });
  }

  const RIOT_KEY = process.env.RIOT_API_KEY;
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!RIOT_KEY || !SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({
      error: "Variáveis de ambiente não configuradas"
    });
  }

  const riotHeaders = {
    "X-Riot-Token": RIOT_KEY
  };

  const supabaseHeaders = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json"
  };

  try {
    // Busca a conta pelo Riot ID
    const accountUrl =
      `https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;

    const accountResponse = await fetch(accountUrl, {
      headers: riotHeaders
    });

    if (!accountResponse.ok) {
      return res.status(accountResponse.status).json({
        error: "Não foi possível encontrar a conta na Riot API"
      });
    }

    const account = await accountResponse.json();

    // Busca o elo na fila Solo/Duo
    const leagueResponse = await fetch(
      `https://br1.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(account.puuid)}`,
      { headers: riotHeaders }
    );

    if (!leagueResponse.ok) {
      return res.status(leagueResponse.status).json({
        error: "Erro ao consultar o elo"
      });
    }

    const leagues = await leagueResponse.json();
    const ranked = leagues.find(
      entry => entry.queueType === "RANKED_SOLO_5x5"
    );

    const playerData = {
      game_name: account.gameName,
      tag_line: account.tagLine,
      puuid: account.puuid,
      tier: ranked?.tier || "UNRANKED",
      division: ranked?.rank || null,
      lp: ranked?.leaguePoints || 0,
      wins: ranked?.wins || 0,
      losses: ranked?.losses || 0,
      updated_at: new Date().toISOString()
    };

    // Salva ou atualiza o jogador
    const saveResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/players?on_conflict=game_name,tag_line`,
      {
        method: "POST",
        headers: {
          ...supabaseHeaders,
          Prefer: "resolution=merge-duplicates,return=representation"
        },
        body: JSON.stringify(playerData)
      }
    );

   if (!saveResponse.ok) {
  const details = await saveResponse.text();

  return res.status(500).json({
    error: "Erro ao salvar jogador no Supabase",
    status: saveResponse.status,
    details: details
  });
}

    const savedPlayers = await saveResponse.json();
    const player = savedPlayers[0];

    // Registra o histórico quando já existe elo
    if (ranked) {
      await fetch(`${SUPABASE_URL}/rest/v1/rank_history`, {
        method: "POST",
        headers: supabaseHeaders,
        body: JSON.stringify({
          player_id: player.id,
          tier: ranked.tier,
          division: ranked.rank,
          lp: ranked.leaguePoints,
          wins: ranked.wins,
          losses: ranked.losses
        })
      });
    }

    return res.status(200).json({
      success: true,
      player: playerData
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
