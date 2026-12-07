
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Método não permitido"
    });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return res.status(500).json({
      error: "Variáveis do Supabase não configuradas"
    });
  }

  try {
    const response = await fetch(
      `${url}/rest/v1/players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at&order=created_at.asc`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        },
        cache: "no-store"
      }
    );

    const result = await response.text();

    if (!response.ok) {
      return res.status(response.status).json({
        error: "Erro ao consultar Supabase",
        details: result
      });
    }

    return res.status(200).json(JSON.parse(result));

  } catch (error) {
    return res.status(500).json({
      error: error.message
    });
  }
}
