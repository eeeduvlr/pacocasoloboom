export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Método não permitido" });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(500).json({ error: "Variáveis do Supabase não configuradas" });
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    const [pr, cr] = await Promise.all([
      fetch(`${url}/rest/v1/players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at,avatar_url,lane,account_type&order=created_at.asc`, { headers, cache: "no-store" }),
      fetch(`${url}/rest/v1/player_champions?select=player_id,champion_id,champion_name,games&order=games.desc`, { headers, cache: "no-store" })
    ]);
    const pt = await pr.text(), ct = await cr.text();
    if (!pr.ok) return res.status(pr.status).json({ error: "Erro ao consultar jogadores", details: pt });
    if (!cr.ok) return res.status(cr.status).json({ error: "Erro ao consultar campeões", details: ct });
    const players = pt ? JSON.parse(pt) : [], champs = ct ? JSON.parse(ct) : [];
    const byPlayer = {};
    for (const c of champs) {
      if (!byPlayer[c.player_id]) byPlayer[c.player_id] = [];
      if (byPlayer[c.player_id].length < 3) byPlayer[c.player_id].push({
        champion_id: c.champion_id, champion_name: c.champion_name, games: c.games
      });
    }
    return res.status(200).json(players.map(p => ({ ...p, champions: byPlayer[p.id] || [] })));
  } catch (e) { return res.status(500).json({ error: e.message }); }
}