export default function handler(req, res) {
  res.setHeader("Allow", "GET");
  return res.status(410).json({
    error: "Endpoint antigo desativado. Use a área administrativa em /admin.html."
  });
}
