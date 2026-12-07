
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  try {
    const response = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at&order=created_at.asc`,
      {
        headers: {
          apikey: process.env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}`
        }
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({
        error: "Erro ao consultar jogadores",
        details: await response.text()
      });
    }

    return res.status(200).json(await response.json());
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
