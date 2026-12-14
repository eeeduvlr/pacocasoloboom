export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Método não permitido" });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(500).json({ error: "Variáveis do Supabase não configuradas" });
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    const [pr, cr] = await Promise.all([
      fetch(`${url}/rest/v1/players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at,avatar_url,lane,account_type,target_tier,target_division&order=created_at.asc`, { headers, cache: "no-store" }),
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
    const tiers=["IRON","BRONZE","SILVER","GOLD","PLATINUM","EMERALD","DIAMOND","MASTER","GRANDMASTER","CHALLENGER"];
    const divisions=["IV","III","II","I"];
    function score(tier,division,lp){
      const ti=tiers.indexOf(tier);
      if(ti<0)return null;
      if(ti<=6){const di=divisions.indexOf(division);if(di<0)return null;return (ti*4+di)*100+Number(lp||0);}
      return 2800+(ti-7)*100+Number(lp||0);
    }
    return res.status(200).json(players.map(p => {
      let goal_remaining=null,goal_reached=false;
      if(p.target_tier){
        const target=score(p.target_tier,p.target_division,0),current=score(p.tier,p.division,p.lp);
        if(target!==null&&current!==null){goal_remaining=Math.max(0,target-current);goal_reached=current>=target;}
      }
      return {...p,goal_remaining,goal_reached,champions:byPlayer[p.id]||[]};
    }));
  } catch (e) { return res.status(500).json({ error: e.message }); }
}