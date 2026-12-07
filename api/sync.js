
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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

  const dbHeaders = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json"
  };

  async function db(path, options = {}) {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/${path}`,
      {
        ...options,
        headers: {
          ...dbHeaders,
          ...options.headers
        },
        cache: "no-store"
      }
    );

    const text = await response.text();

    if (!response.ok) {
      throw new Error(`Supabase ${response.status}: ${text}`);
    }

    return text ? JSON.parse(text) : null;
  }

  async function riot(url) {
    await sleep(250);

    const response = await fetch(url, {
      headers: {
        "X-Riot-Token": riotKey
      },
      cache: "no-store"
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Riot API ${response.status}: ${detail}`);
    }

    return response.json();
  }

  try {
    const players = await db(
      "players?select=id,game_name,tag_line"
    );

    const versions = await fetch(
      "https://ddragon.leagueoflegends.com/api/versions.json"
    ).then(r => {
      if (!r.ok) throw new Error("Não foi possível consultar Data Dragon");
      return r.json();
    });

    const version = versions[0];

    const championData = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/champion.json`
    ).then(r => {
      if (!r.ok) throw new Error("Não foi possível carregar os campeões");
      return r.json();
    });

    const championById = {};

    for (const champion of Object.values(championData.data)) {
      championById[Number(champion.key)] = champion.name;
    }

    const results = [];

    for (const player of players) {
      const riotId = `${player.game_name}#${player.tag_line}`;

      try {
        // 1. Busca o PUUID atualizado usando o Riot ID
        const account = await riot(
          `https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(player.game_name)}/${encodeURIComponent(player.tag_line)}`
        );

        if (!account.puuid) {
          throw new Error("A Riot não retornou um PUUID para essa conta");
        }

        const puuid = account.puuid;

        // 2. Atualiza o PUUID no Supabase
        await db(
          `players?id=eq.${player.id}`,
          {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({ puuid })
          }
        );

        // 3. Consulta o elo Solo/Duo
        const leagueEntries = await riot(
          `https://br1.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`
        );

        const solo = leagueEntries.find(
          entry => entry.queueType === "RANKED_SOLO_5x5"
        );

        if (solo) {
          await db(
            `players?id=eq.${player.id}`,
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

        // 4. Busca as últimas 20 partidas Solo/Duo
        const matchIds = await riot(
          `https://americas.api.riotgames.com/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?start=0&count=20&queue=420`
        );

        const counts = {};

        for (const matchId of matchIds) {
          const match = await riot(
            `https://americas.api.riotgames.com/lol/match/v5/matches/${encodeURIComponent(matchId)}`
          );

          const participant = match.info.participants.find(
            p => p.puuid === puuid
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

          counts[championId].games++;

          if (participant.win) {
            counts[championId].wins++;
          }
        }

        // 5. Seleciona os três campeões mais utilizados
        const topThree = Object.values(counts)
          .sort((a, b) =>
            b.games - a.games || a.champion_id - b.champion_id
          )
          .slice(0, 3);

        // 6. Substitui os campeões antigos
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
          player: riotId,
          success: true,
          ranked_matches_found: matchIds.length,
          top_champions: topThree.map(c => ({
            name: c.champion_name,
            games: c.games
          })),
          rank: solo
            ? `${solo.tier} ${solo.rank} - ${solo.leaguePoints} LP`
            : "Sem elo Solo/Duo"
        });

      } catch (error) {
        results.push({
          player: riotId,
          success: false,
          error: error.message
        });
      }
    }

    const successful = results.filter(r => r.success).length;

    return res.status(200).json({
      success: successful === results.length,
      updated: successful,
      total: results.length,
      results
    });

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
