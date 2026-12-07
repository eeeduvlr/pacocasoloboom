
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  const secret = process.env.CRON_SECRET;
  const riotKey = process.env.RIOT_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!secret || !riotKey || !supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      error: "Variáveis de ambiente não configuradas"
    });
  }

  if (req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Não autorizado" });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json"
  };

  const db = async (path, options = {}) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: { ...headers, ...options.headers }
    });

    const text = await response.text();

    if (!response.ok) {
      throw new Error(`Supabase: ${text}`);
    }

    return text ? JSON.parse(text) : null;
  };

  const riot = async (url) => {
    await sleep(250);

    const response = await fetch(url, {
      headers: { "X-Riot-Token": riotKey },
      cache: "no-store"
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Riot API ${response.status}: ${detail}`);
    }

    return response.json();
  };

  try {
    const players = await db(
      "players?select=id,game_name,tag_line,puuid"
    );

    const versions = await fetch(
      "https://ddragon.leagueoflegends.com/api/versions.json"
    ).then(r => r.json());

    const version = versions[0];

    const championData = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/champion.json`
    ).then(r => r.json());

    const championById = {};

    for (const champion of Object.values(championData.data)) {
      championById[Number(champion.key)] = champion.name;
    }

    const results = [];

    for (const player of players) {
      try {
        if (!player.puuid) {
          throw new Error("Jogador sem PUUID cadastrado");
        }

        // Atualiza o elo e o histórico da conta
        const leagueEntries = await riot(
          `https://br1.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(player.puuid)}`
        );

        const solo = leagueEntries.find(
          entry => entry.queueType === "RANKED_SOLO_5x5"
        );

        if (solo) {
          await db(
            "players?id=eq." + player.id,
            {
              method: "PATCH",
              headers: { Prefer: "return=minimal" },
              body: JSON.stringify({
                tier: solo.tier,
                division: solo.rank,
                lp: solo.leaguePoints,
                wins: solo.wins,
                losses: solo.losses,
                updated_at: new Date().toISOString()
              })
            }
          );

          await db("rank_history", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({
              player_id: player.id,
              tier: solo.tier,
              division: solo.rank,
              lp: solo.leaguePoints,
              wins: solo.wins,
              losses: solo.losses
            })
          });
        }

        // Busca as últimas 20 partidas ranqueadas Solo/Duo
        const matchIds = await riot(
          `https://americas.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(player.puuid)}/ids?start=0&count=20&queue=420`
        );

        const counts = {};

        for (const matchId of matchIds) {
          const match = await riot(
            `https://americas.api.riotgames.com/lol/match/v5/matches/${matchId}`
          );

          const participant = match.info.participants.find(
            p => p.puuid === player.puuid
          );

          if (!participant) continue;

          const championId = participant.championId;

          if (!counts[championId]) {
            counts[championId] = {
              champion_id: championId,
              champion_name:
                championById[championId] || participant.championName,
              games: 0,
              wins: 0
            };
          }

          counts[championId].games += 1;

          if (participant.win) {
            counts[championId].wins += 1;
          }
        }

        const topThree = Object.values(counts)
          .sort((a, b) => b.games - a.games)
          .slice(0, 3);

        // Substitui os campeões antigos pelos dados atualizados
        await db(
          `player_champions?player_id=eq.${player.id}`,
          { method: "DELETE" }
        );

        if (topThree.length > 0) {
          await db("player_champions", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify(
              topThree.map(champion => ({
                ...champion,
                player_id: player.id,
                updated_at: new Date().toISOString()
              }))
            )
          });
        }

        results.push({
          player: `${player.game_name}#${player.tag_line}`,
          matches_checked: matchIds.length,
          top_champions: topThree.map(c => c.champion_name),
          success: true
        });

      } catch (error) {
        results.push({
          player: `${player.game_name}#${player.tag_line}`,
          success: false,
          error: error.message
        });
      }
    }

    return res.status(200).json({
      success: true,
      updated: results.length,
      results
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
