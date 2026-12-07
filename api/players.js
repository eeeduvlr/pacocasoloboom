export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return res.status(500).json({
      error: "Variáveis do Supabase não configuradas"
    });
  }

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`
  };

  try {
    const [playersResponse, championsResponse] = await Promise.all([
      fetch(
        `${url}/rest/v1/players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at&order=created_at.asc`,
        { headers, cache: "no-store" }
      ),
      fetch(
        `${url}/rest/v1/player_champions?select=player_id,champion_id,champion_name,games&order=games.desc`,
        { headers, cache: "no-store" }
      )
    ]);

    const playersText = await playersResponse.text();
    const championsText = await championsResponse.text();

    if (!playersResponse.ok) {
      return res.status(playersResponse.status).json({
        error: "Erro ao consultar jogadores",
        details: playersText
      });
    }

    if (!championsResponse.ok) {
      return res.status(championsResponse.status).json({
        error: "Erro ao consultar campeões",
        details: championsText
      });
    }

    const players = playersText ? JSON.parse(playersText) : [];
    const champions = championsText ? JSON.parse(championsText) : [];

    const championsByPlayer = {};

    for (const champion of champions) {
      if (!championsByPlayer[champion.player_id]) {
        championsByPlayer[champion.player_id] = [];
      }

      if (championsByPlayer[champion.player_id].length < 3) {
        championsByPlayer[champion.player_id].push({
          champion_id: champion.champion_id,
          champion_name: champion.champion_name,
          games: champion.games
        });
      }
    }

    const result = players.map(player => ({
      ...player,
      champions: championsByPlayer[player.id] || []
    }));

    return res.status(200).json(result);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
